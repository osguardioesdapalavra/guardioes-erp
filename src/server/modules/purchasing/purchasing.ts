/**
 * Compras: fornecedores, notas de compra (manual ou XML de NF-e), frete à parte (CT-e) e lançamento no estoque.
 *
 * Regras (docs/DOMAIN_RULES.md, seção Compras):
 * - Nota nasce em rascunho (editável). "Lançar" dá entrada no estoque e recalcula o custo médio, tudo junto.
 * - Custo final de cada linha = valor da linha + frete + seguro + outras despesas (IPI, ST…) − desconto,
 *   rateados por valor quando a nota não traz por item. As partes fecham no centavo com o total.
 * - Custo unitário = custo final ÷ quantidade em unidade de estoque (ex.: 1 rolo × 1.000 g), com 6 casas.
 * - Linha "despesa" (peça de reposição, serviço) não entra no estoque; fica registrada para o financeiro.
 * - A mesma NF-e não entra duas vezes (chave única); o mesmo CT-e não soma frete duas vezes na mesma nota.
 * - Nota lançada é imutável. Cancelar exige permissão de aprovação e o material ainda em estoque.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  items, purchaseFreightDocs, purchaseItems, purchases, supplierItemCodes, suppliers, units, users,
 finEntries,
} from "@/server/db/schema";
import { allocateProportional, microToString, parseScaled, toScaledString, unitCostOf } from "@/server/lib/cost";
import { isValidCnpj, isValidCpf, normalizeCnpj } from "@/server/lib/documentos";
import { DomainError, fromPg } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { applyBalance, costIn, costOut, insertMovement } from "@/server/modules/inventory/inventory";
import { addDays, todayIn } from "@/server/lib/dates";
import { accountsTx as financeAccountsTx } from "@/server/modules/finance/finance";
import { createCardPurchaseTx } from "@/server/modules/finance/cards";
import { bestMatch, shortName, type Candidate } from "./match";
import { DocError, gramsPerUnitFromText, parseFiscalXml, type CteDoc, type NfeDoc } from "./nfe";

const REF = "compra";
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const moneyField = z.union([z.string(), z.number()]).nullish().transform((v, ctx): Cents => {
  if (v === null || v === undefined || String(v).trim() === "") return 0n;
  try { const c = parseMoney(v); if (c < 0n) throw new Error(); return c; }
  catch { ctx.addIssue({ code: "custom", message: "Valor inválido (ex.: 129,87)." }); return z.NEVER; }
});
const docField = z.string().trim().nullish().transform((v) => (v ? normalizeCnpj(v) : null))
  .refine((v) => v === null || (v.length === 11 ? isValidCpf(v) : v.length === 14 && isValidCnpj(v)), "CPF ou CNPJ inválido.");

// ---------------------------------------------------------------- fornecedores

/** Linha da nota: entra no estoque, é despesa (serviço, peça) ou é equipamento (impressora, secador: patrimônio, não estoque). */
export type Treatment = "estoque" | "despesa" | "equipamento";
type NonStock = false | "despesa" | "equipamento";
/** Nota inteira fora do estoque? Só equipamento → "equipamento"; senão → "despesa". */
function nonStockOf(ts: string[]): NonStock {
  if (!ts.length || ts.some((t) => t === "estoque")) return false;
  return ts.every((t) => t === "equipamento") ? "equipamento" : "despesa";
}

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do fornecedor.").max(160),
  doc: docField,
  email: z.string().trim().toLowerCase().nullish().transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  phone: z.string().trim().nullish().transform((v) => (v ? v.replace(/\D/g, "") : null))
    .refine((v) => v === null || /^\d{10,13}$/.test(v), "Telefone com DDD."),
  notes: optText(500),
});

export async function listSuppliers(actor: Actor) {
  return runAs(actor, "purchasing.read", async (tx) => tx.select({
    s: suppliers,
    purchases: sql<number>`(select count(*)::int from erp.purchases p where p.supplier_id = suppliers.id and p.status = 'lancada')`,
    spent: sql<string>`(select coalesce(sum(p.total), 0)::text from erp.purchases p where p.supplier_id = suppliers.id and p.status = 'lancada')`,
  }).from(suppliers).where(isNull(suppliers.archivedAt)).orderBy(asc(suppliers.name)));
}

export async function createSupplier(actor: Actor, input: z.input<typeof supplierSchema>) {
  const d = parseOrThrow(supplierSchema, input);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    let s;
    try { [s] = await tx.transaction((sp) => sp.insert(suppliers).values({ orgId: ctx.orgId, ...d }).returning()); }
    catch (e) { fromPg(e, "Já existe fornecedor com esse CPF/CNPJ."); }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "supplier.created", entityType: "supplier", entityId: s.id, data: { name: d.name }, ip: actor.ip });
    return s;
  });
}

export async function updateSupplier(actor: Actor, supplierId: string, input: z.input<typeof supplierSchema>) {
  const d = parseOrThrow(supplierSchema, input);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    let s;
    try { [s] = await tx.transaction((sp) => sp.update(suppliers).set(d).where(eq(suppliers.id, supplierId)).returning()); }
    catch (e) { fromPg(e, "Já existe fornecedor com esse CPF/CNPJ."); }
    if (!s) throw new DomainError("not_found", "Fornecedor não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "supplier.updated", entityType: "supplier", entityId: s.id, data: { name: d.name }, ip: actor.ip });
    return s;
  });
}

async function supplierByDoc(tx: Tx, orgId: string, doc: string | null, name: string) {
  if (doc) {
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.doc, doc)).limit(1);
    if (s) return s;
  }
  const [s] = await tx.insert(suppliers).values({ orgId, name, doc }).returning();
  return s;
}

// ---------------------------------------------------------------- cálculo da nota

type LineIn = {
  treatment: Treatment; itemId: string | null; supplierCode: string | null; description: string; ncm: string | null;
  purchaseUnit: string | null; qty: string; factor: string; unitPrice: string; lineTotal: Cents;
  own?: { freight: Cents; insurance: Cents; discount: Cents; other: Cents };   // valores que a NF-e já traz por item
};
type Header = { freight: Cents; insurance: Cents; other: Cents; discount: Cents };

/** Rateia frete, seguro, outras e desconto, e calcula custo final e unitário de cada linha. */
export function computeLines(h: Header, lines: LineIn[]) {
  const weights = lines.map((l) => l.lineTotal);
  const share = (key: keyof Header, ownKey: "freight" | "insurance" | "other" | "discount") => {
    const own = lines.map((l) => l.own?.[ownKey] ?? 0n);
    const sum = own.reduce((a, b) => a + b, 0n);
    return lines.every((l) => l.own) && sum === h[key] ? own : allocateProportional(h[key], weights);
  };
  const fr = share("freight", "freight"), ins = share("insurance", "insurance"), oth = share("other", "other"), dis = share("discount", "discount");
  return lines.map((l, i) => {
    const landed = l.lineTotal + fr[i] + ins[i] + oth[i] - dis[i];
    if (landed < 0n) throw new DomainError("validation", `Linha ${i + 1}: desconto maior que o valor.`);
    const stockMilli = (parseScaled(l.qty, 4) * parseScaled(l.factor, 6) + 5_000_000n) / 10_000_000n;   // milésimos, meio para cima
    if (stockMilli <= 0n) throw new DomainError("validation", `Linha ${i + 1}: quantidade em estoque precisa ser positiva.`);
    return {
      ...l, lineNo: i + 1, freightShare: fr[i], insuranceShare: ins[i], otherShare: oth[i], discountShare: dis[i],
      landedTotal: landed, stockQty: toScaledString(stockMilli, 3), landedUnitCost: microToString(unitCostOf(landed, stockMilli)),
    };
  });
}

const qtyField = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { const n = parseScaled(String(v), 4); if (n <= 0n) throw new Error(); return toScaledString(n, 4); }
  catch { ctx.addIssue({ code: "custom", message: "Quantidade inválida." }); return z.NEVER; }
});
const factorField = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || String(v).trim() === "") return "1.000000";
  try { const n = parseScaled(String(v), 6); if (n <= 0n) throw new Error(); return toScaledString(n, 6); }
  catch { ctx.addIssue({ code: "custom", message: "Fator inválido (ex.: 1000 g por rolo)." }); return z.NEVER; }
});
const priceField = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { const n = parseScaled(String(v), 6); if (n < 0n) throw new Error(); return toScaledString(n, 6); }
  catch { ctx.addIssue({ code: "custom", message: "Preço inválido." }); return z.NEVER; }
});

export const purchaseSchema = z.object({
  supplierId: z.uuid("Escolha o fornecedor."),
  unitId: z.uuid("Escolha a unidade que recebe."),
  number: optText(20), series: optText(5),
  issuedOn: z.string().trim().nullish().transform((v) => (v ? v : null)).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  freight: moneyField, insurance: moneyField, otherCosts: moneyField, discount: moneyField,
  notes: optText(1000),
  lines: z.array(z.object({
    treatment: z.enum(["estoque", "despesa", "equipamento"]).default("estoque"),
    itemId: z.uuid().nullish().transform((v) => v ?? null),
    supplierCode: optText(60),
    description: z.string().trim().min(1, "Descreva o item.").max(200),
    purchaseUnit: optText(10),
    qty: qtyField, factor: factorField, unitPrice: priceField,
    lineTotal: moneyField.optional(),   // vazio = quantidade × preço
  })).min(1, "Inclua pelo menos um item.").max(200),
});
export type PurchaseInput = z.input<typeof purchaseSchema>;

function linesFromInput(d: z.output<typeof purchaseSchema>): LineIn[] {
  return d.lines.map((l) => {
    // qtd (4 casas) × preço (6 casas) = 10 casas → centavos (2 casas), arredondando meio para cima
    const auto = (parseScaled(l.qty, 4) * parseScaled(l.unitPrice, 6) + 50_000_000n) / 100_000_000n;
    return { ...l, ncm: null, lineTotal: l.lineTotal && l.lineTotal > 0n ? l.lineTotal : auto };
  });
}

async function writeLines(tx: Tx, orgId: string, purchaseId: string, h: Header, lines: LineIn[]) {
  const computed = computeLines(h, lines);
  await tx.delete(purchaseItems).where(eq(purchaseItems.purchaseId, purchaseId));
  await tx.insert(purchaseItems).values(computed.map((c) => ({
    orgId, purchaseId, lineNo: c.lineNo, treatment: c.treatment, itemId: c.itemId, supplierCode: c.supplierCode,
    description: c.description, ncm: c.ncm, purchaseUnit: c.purchaseUnit, qty: c.qty, factor: c.factor, unitPrice: c.unitPrice,
    lineTotal: toDecimalString(c.lineTotal), freightShare: toDecimalString(c.freightShare), insuranceShare: toDecimalString(c.insuranceShare),
    otherShare: toDecimalString(c.otherShare), discountShare: toDecimalString(c.discountShare), landedTotal: toDecimalString(c.landedTotal),
    stockQty: c.stockQty, landedUnitCost: c.landedUnitCost,
  })));
  const products = computed.reduce((a, c) => a + c.lineTotal, 0n);
  return { products, total: products + h.freight + h.insurance + h.other - h.discount };
}

async function assertRefs(tx: Tx, supplierId: string, unitId: string, itemIds: string[]) {
  const [s] = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
  if (!s) throw new DomainError("not_found", "Fornecedor não encontrado.");
  const [u] = await tx.select({ id: units.id }).from(units).where(and(eq(units.id, unitId), isNull(units.archivedAt))).limit(1);
  if (!u) throw new DomainError("not_found", "Unidade não encontrada.");
  const ids = [...new Set(itemIds)];
  if (ids.length) {
    const found = await tx.select({ id: items.id }).from(items).where(inArray(items.id, ids));
    if (found.length !== ids.length) throw new DomainError("not_found", "Item não encontrado.");
  }
}

async function lockDraft(tx: Tx, purchaseId: string) {
  const [p] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
  if (!p) throw new DomainError("not_found", "Nota de compra não encontrada.");
  if (p.status !== "rascunho") throw new DomainError("invalid_state", "Nota lançada ou cancelada não pode ser alterada.");
  return p;
}

// ---------------------------------------------------------------- nota: criar, editar, descartar

export async function createPurchase(actor: Actor, input: PurchaseInput) {
  const d = parseOrThrow(purchaseSchema, input);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    await assertRefs(tx, d.supplierId, d.unitId, d.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])));
    const [p] = await tx.insert(purchases).values({
      orgId: ctx.orgId, supplierId: d.supplierId, unitId: d.unitId, number: d.number, series: d.series, issuedOn: d.issuedOn,
      notes: d.notes, createdBy: ctx.userId,
    }).returning();
    const h = { freight: d.freight, insurance: d.insurance, other: d.otherCosts, discount: d.discount };
    const t = await writeLines(tx, ctx.orgId, p.id, h, linesFromInput(d));
    const [saved] = await tx.update(purchases).set({ ...money(h), productsTotal: toDecimalString(t.products), total: toDecimalString(t.total) })
      .where(eq(purchases.id, p.id)).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.created", entityType: "purchase", entityId: p.id,
      data: { total: saved.total, source: "manual" }, ip: actor.ip });
    return saved;
  });
}

const money = (h: Header) => ({
  freight: toDecimalString(h.freight), insurance: toDecimalString(h.insurance), otherCosts: toDecimalString(h.other), discount: toDecimalString(h.discount),
});

/** Edita o rascunho. Frete de CT-e já anexado continua somado ao frete informado. */
export async function updatePurchase(actor: Actor, purchaseId: string, input: PurchaseInput) {
  const d = parseOrThrow(purchaseSchema, input);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    const p = await lockDraft(tx, purchaseId);
    await assertRefs(tx, d.supplierId, d.unitId, d.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])));
    const h = { freight: d.freight, insurance: d.insurance, other: d.otherCosts, discount: d.discount };
    // nota importada mantém os valores por item da NF-e quando a linha não mudou de valor
    const old = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, p.id)).orderBy(asc(purchaseItems.lineNo));
    // ao editar à mão, o rateio passa a ser proporcional ao valor (os valores por item da NF-e valem só na importação)
    const lines = linesFromInput(d).map((l, i) => ({ ...l, ncm: old[i]?.ncm ?? null }));
    const t = await writeLines(tx, ctx.orgId, p.id, h, lines);
    const [saved] = await tx.update(purchases).set({
      supplierId: d.supplierId, unitId: d.unitId, number: d.number, series: d.series, issuedOn: d.issuedOn, notes: d.notes,
      ...money(h), productsTotal: toDecimalString(t.products), total: toDecimalString(t.total),
    }).where(eq(purchases.id, p.id)).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.updated", entityType: "purchase", entityId: p.id,
      data: { total: saved.total }, ip: actor.ip });
    return saved;
  });
}

export async function discardPurchase(actor: Actor, purchaseId: string) {
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    const p = await lockDraft(tx, purchaseId);
    await tx.delete(purchases).where(eq(purchases.id, p.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.discarded", entityType: "purchase", entityId: p.id,
      data: { number: p.number, total: p.total }, ip: actor.ip });
  });
}

// ---------------------------------------------------------------- lançar e cancelar

// ---------------------------------------------------------------- pagamento da compra (parcelas)

export type PlanParcel = { key: string; label: string; counterparty: string; category: string; amount: Cents; dueOn: string; suggestPaid: boolean };

/**
 * Como a compra vai ser paga: as duplicatas do XML (se fecham com o valor da nota) ou uma parcela única no dia da nota,
 * mais um a pagar por CT-e para a transportadora. Sugere "já paga" para parcela vencida até a emissão
 * (adiantamento, como a Packster) e para nota "à vista" em cartão/pix/dinheiro/transferência.
 */
export function paymentPlan(p: typeof purchases.$inferSelect, supplierName: string, freightDocs: { id: string; carrier: string | null; value: string }[],
  today: string, expense: NonStock = false): PlanParcel[] {
  // nota sem material para o estoque: só equipamento → Equipamentos; despesa (serviço, peça) → Outras despesas (a categoria pode mudar na tela)
  const nfCategory = expense === "equipamento" ? "Equipamentos" : expense ? "Outras despesas" : "Compras de material";
  const freight = freightDocs.reduce((s, f) => s + parseMoney(f.value), 0n);
  const nfTotal = parseMoney(p.total) - freight;
  const issued = p.issuedOn ?? today;
  const label = p.number ? `NF ${p.number}` : "compra sem nota";
  const hint = p.paymentHint ?? "";
  const upfront = /à vista/.test(hint) && !/Boleto|Sem pagamento|Outro|Crédito loja|Cheque/.test(hint);
  const dups = p.installments ?? [];
  const sum = dups.reduce((s, d) => s + parseMoney(d.amount), 0n);
  const out: PlanParcel[] = [];
  if (nfTotal > 0n) {
    if (dups.length && sum === nfTotal) {
      dups.forEach((d, i) => out.push({ key: `dup${i}`, label: `${label} · parcela ${i + 1}/${dups.length}`, counterparty: supplierName,
        category: nfCategory, amount: parseMoney(d.amount), dueOn: d.dueOn, suggestPaid: upfront || d.dueOn <= issued }));
    } else {
      out.push({ key: "nf", label, counterparty: supplierName, category: nfCategory, amount: nfTotal, dueOn: issued, suggestPaid: upfront });
    }
  }
  for (const f of freightDocs) {
    if (parseMoney(f.value) > 0n) out.push({ key: `cte${f.id.slice(0, 8)}`, label: `Frete (CT-e) da ${label}`, counterparty: f.carrier ?? "Transportadora",
      category: "Frete e envio", amount: parseMoney(f.value), dueOn: issued, suggestPaid: false });
  }
  return out;
}

export const splitSchema = z.object({
  count: z.coerce.number().int("Parcelas: número inteiro.").min(1, "Pelo menos 1 parcela.").max(24, "Até 24 parcelas."),
  firstDueOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Primeiro vencimento inválido."),
  everyDays: z.coerce.number().int().min(1).max(365).default(30),
});

/** Parcelar à mão (compra sem XML, ou nota sem duplicatas): divide o valor da nota (sem o frete do CT-e) em parcelas iguais. */
export async function splitInstallments(actor: Actor, purchaseId: string, input: z.input<typeof splitSchema>) {
  const d = parseOrThrow(splitSchema, input);
  return runAs(actor, "purchasing.manage", async (tx) => {
    const p = await lockDraft(tx, purchaseId);
    const fdocs = await tx.select({ value: purchaseFreightDocs.value }).from(purchaseFreightDocs).where(eq(purchaseFreightDocs.purchaseId, p.id));
    const base = parseMoney(p.total) - fdocs.reduce((a, f) => a + parseMoney(f.value), 0n);
    if (base <= 0n) throw new DomainError("validation", "Preencha os itens da compra antes de parcelar.");
    const each = base / BigInt(d.count);
    const plan = Array.from({ length: d.count }, (_, i) => ({
      n: String(i + 1).padStart(3, "0"), dueOn: addDays(d.firstDueOn, i * d.everyDays),
      amount: toDecimalString(i === d.count - 1 ? base - each * BigInt(d.count - 1) : each),
    }));
    await tx.update(purchases).set({ installments: d.count === 1 ? null : plan }).where(eq(purchases.id, p.id));
    return plan;
  });
}

export const paymentsSchema = z.array(z.object({
  key: z.string().max(40),
  paid: z.boolean(),
  paidOn: z.string().trim().optional().transform((v) => v || null).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  accountId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  dueOn: z.string().trim().optional().transform((v) => v || null).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  category: z.string().trim().max(60).optional().transform((v) => v || null),
})).max(60).optional();

export const cardPaySchema = z.object({
  cardId: z.uuid("Escolha o cartão."),
  installments: z.coerce.number().int().min(1, "Mínimo 1 parcela.").max(24, "Até 24 parcelas.").default(1),
}).nullish();

/** Lança a nota: estoque, custo médio e o pagamento. Com `card`, a nota (sem o frete do CT-e) vai para a fatura do cartão. */
export async function postPurchase(actor: Actor, purchaseId: string, paymentsIn?: z.input<typeof paymentsSchema>, cardIn?: z.input<typeof cardPaySchema>) {
  const payments = parseOrThrow(paymentsSchema, paymentsIn);
  const card = parseOrThrow(cardPaySchema, cardIn);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    const p = await lockDraft(tx, purchaseId);
    const lines = await tx.select({ l: purchaseItems, item: items }).from(purchaseItems).leftJoin(items, eq(items.id, purchaseItems.itemId))
      .where(eq(purchaseItems.purchaseId, p.id)).orderBy(asc(purchaseItems.itemId), asc(purchaseItems.lineNo));
    const missing = lines.filter((x) => x.l.treatment === "estoque" && !x.item).map((x) => x.l.lineNo);
    if (missing.length) throw new DomainError("validation", `Ligue ao catálogo (ou marque como despesa) a(s) linha(s) ${missing.sort((a, b) => a - b).join(", ")}.`);
    for (const { l, item } of lines) {
      if (l.treatment !== "estoque" || !item) continue;
      if (!item.stockTracked) throw new DomainError("invalid_state", `${item.sku} é kit e não tem estoque próprio.`);
      if (item.archivedAt) throw new DomainError("invalid_state", `${item.sku} está arquivado.`);
      await costIn(tx, item.id, l.stockQty, l.landedUnitCost);
      const bal = await applyBalance(tx, ctx.orgId, item.id, p.unitId, { onHand: l.stockQty }, item.unit);
      await insertMovement(tx, ctx, { itemId: item.id, unitId: p.unitId, kind: "entrada", qty: l.stockQty, balanceAfter: bal.on_hand,
        unitCost: l.landedUnitCost, reason: `Compra ${p.number ? `NF ${p.number}` : "sem nota"} (linha ${l.lineNo})`, refType: REF, refId: p.id });
      if (l.supplierCode) {
        await tx.insert(supplierItemCodes).values({ orgId: ctx.orgId, supplierId: p.supplierId, supplierCode: l.supplierCode,
          itemId: item.id, factor: l.factor, purchaseUnit: l.purchaseUnit })
          .onConflictDoUpdate({ target: [supplierItemCodes.orgId, supplierItemCodes.supplierId, supplierItemCodes.supplierCode],
            set: { itemId: item.id, factor: l.factor, purchaseUnit: l.purchaseUnit, updatedAt: new Date() } });
      }
    }
    const [saved] = await tx.update(purchases).set({ status: "lancada", postedAt: new Date(), postedBy: ctx.userId })
      .where(eq(purchases.id, p.id)).returning();
    // a pagar: uma linha por parcela (e por CT-e); as marcadas como pagas já entram liquidadas
    const [sup] = await tx.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, p.supplierId));
    const fdocs = await tx.select().from(purchaseFreightDocs).where(eq(purchaseFreightDocs.purchaseId, p.id));
    const today = todayIn(ctx.timezone);
    const accs = await financeAccountsTx(tx, ctx.orgId);
    const bank = accs.find((a) => a.kind === "banco") ?? accs[0];
    const allExpense = nonStockOf(lines.map((x) => x.l.treatment));
    const onCard: { amount: bigint; category: string }[] = [];
    for (const parcel of paymentPlan(p, sup?.name ?? "Fornecedor", fdocs, today, allExpense)) {
      const pay = payments?.find((x) => x.key === parcel.key);
      if (card && !parcel.key.startsWith("cte")) { onCard.push({ amount: parcel.amount, category: pay?.category ?? parcel.category }); continue; }
      const paid = pay ? pay.paid : parcel.suggestPaid;   // sem escolha na tela: segue a sugestão (adiantamento, à vista)
      const paidOn = pay?.paidOn ?? p.issuedOn ?? today;
      if (paid && paidOn > today) throw new DomainError("validation", `${parcel.label}: data de pagamento no futuro.`);
      const account = paid ? accs.find((a) => a.id === pay?.accountId) ?? bank : null;
      await tx.insert(finEntries).values({
        orgId: ctx.orgId, direction: "pagar", status: paid ? "liquidado" : "aberto", description: parcel.label.slice(0, 200),
        category: pay?.category ?? parcel.category, counterparty: parcel.counterparty.slice(0, 160), amount: toDecimalString(parcel.amount),
        dueOn: pay?.dueOn ?? parcel.dueOn, settledOn: paid ? paidOn : null, accountId: account?.id ?? null, purchaseId: p.id, createdBy: ctx.userId,
      });
    }
    if (card && onCard.length) {
      await createCardPurchaseTx(tx, ctx, {
        cardId: card.cardId, kind: "compra", description: `${p.number ? `NF ${p.number}` : "Compra sem nota"} · ${sup?.name ?? "Fornecedor"}`.slice(0, 180),
        category: onCard[0].category, counterparty: (sup?.name ?? null)?.slice(0, 160) ?? null, amount: onCard.reduce((a, x) => a + x.amount, 0n),
        purchasedOn: p.issuedOn && p.issuedOn <= today ? p.issuedOn : today, installments: card.installments, notes: null, purchaseId: p.id,
      });
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.posted", entityType: "purchase", entityId: p.id,
      data: { number: p.number, total: p.total, lines: lines.length, card: card ?? undefined }, ip: actor.ip });
    return saved;
  });
}

export async function cancelPurchase(actor: Actor, purchaseId: string, reason: string) {
  const r = parseOrThrow(z.string().trim().min(3, "Explique o motivo.").max(300), reason);
  return runAs(actor, "purchasing.approve", async (tx, ctx) => {
    const [p] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
    if (!p) throw new DomainError("not_found", "Nota de compra não encontrada.");
    if (p.status !== "lancada") throw new DomainError("invalid_state", p.status === "rascunho" ? "Rascunho não precisa cancelar: descarte." : "Nota já cancelada.");
    const lines = await tx.select({ l: purchaseItems, item: items }).from(purchaseItems).innerJoin(items, eq(items.id, purchaseItems.itemId))
      .where(and(eq(purchaseItems.purchaseId, p.id), eq(purchaseItems.treatment, "estoque"))).orderBy(asc(purchaseItems.itemId));
    for (const { l, item } of lines) {
      await costOut(tx, item.id, l.stockQty, l.landedUnitCost);
      let bal;
      try { bal = await applyBalance(tx, ctx.orgId, item.id, p.unitId, { onHand: `-${l.stockQty}` }, item.unit); }
      catch (e) {
        if (e instanceof DomainError) throw new DomainError("invalid_state", `Não dá para cancelar: ${item.sku} já foi usado (${e.message}) Faça um ajuste de estoque se a nota estiver errada.`);
        throw e;
      }
      await insertMovement(tx, ctx, { itemId: item.id, unitId: p.unitId, kind: "saida", qty: `-${l.stockQty}`, balanceAfter: bal.on_hand,
        unitCost: l.landedUnitCost, reason: `Cancelamento da compra ${p.number ? `NF ${p.number}` : ""}: ${r}`.slice(0, 300), refType: REF, refId: p.id });
    }
    // compra no cartão sai da fatura junto (o "a pagar" em aberto o financeiro cancela sozinho)
    await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date() })
      .where(and(eq(finEntries.purchaseId, p.id), isNotNull(finEntries.cardDueOn), ne(finEntries.status, "cancelado")));
    const [saved] = await tx.update(purchases).set({ status: "cancelada", canceledAt: new Date(), canceledBy: ctx.userId, cancelReason: r })
      .where(eq(purchases.id, p.id)).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.canceled", entityType: "purchase", entityId: p.id, data: { reason: r }, ip: actor.ip });
    return saved;
  });
}

// ---------------------------------------------------------------- importar XML (NF-e e CT-e)

export type ImportReport = { created: { id: string; label: string }[]; freight: { label: string }[]; problems: string[] };

/** Importa vários XML de uma vez. NF-e vira rascunho; CT-e soma frete nas notas que transporta. */
export async function importFiscalDocs(actor: Actor, input: { unitId: string; files: { name: string; content: string }[] }) {
  if (!input.files.length) throw new DomainError("validation", "Escolha pelo menos um arquivo XML.");
  if (input.files.length > 30) throw new DomainError("validation", "Envie até 30 arquivos por vez.");
  const docs: { name: string; doc: NfeDoc | CteDoc }[] = [];
  const report: ImportReport = { created: [], freight: [], problems: [] };
  for (const f of input.files) {
    try { docs.push({ name: f.name, doc: parseFiscalXml(f.content) }); }
    catch (e) { report.problems.push(`${f.name}: ${e instanceof DocError ? e.message : "não foi possível ler."}`); }
  }
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    const [u] = await tx.select({ id: units.id }).from(units).where(and(eq(units.id, input.unitId), isNull(units.archivedAt))).limit(1);
    if (!u) throw new DomainError("not_found", "Unidade não encontrada.");
    // NF-e primeiro (o CT-e precisa encontrar a nota, mesmo se vierem no mesmo envio)
    for (const { doc } of docs.filter((x) => x.doc.kind === "nfe")) {
      const n = doc as NfeDoc;
      const [dup] = await tx.select({ id: purchases.id, status: purchases.status }).from(purchases)
        .where(and(eq(purchases.accessKey, n.accessKey), sql`${purchases.status} <> 'cancelada'`)).limit(1);
      if (dup) { report.problems.push(`NF ${n.number} de ${n.supplier.name}: já foi importada.`); continue; }
      const sup = await supplierByDoc(tx, ctx.orgId, n.supplier.doc, n.supplier.name);
      const known = await tx.select().from(supplierItemCodes).where(eq(supplierItemCodes.supplierId, sup.id));
      const map = new Map(known.map((k) => [k.supplierCode, k]));
      const [p] = await tx.insert(purchases).values({
        orgId: ctx.orgId, supplierId: sup.id, unitId: input.unitId, source: "xml", number: n.number, series: n.series,
        issuedOn: n.issuedOn, accessKey: n.accessKey, createdBy: ctx.userId, paymentHint: n.paymentHint?.slice(0, 120) ?? null,
        installments: n.installments.length ? n.installments.map((d) => ({ n: d.n, dueOn: d.dueOn, amount: toDecimalString(d.amount) })) : null,
      }).returning();
      const cands = await candidatesTx(tx);
      const lines: LineIn[] = n.lines.map((l) => {
        const k = l.supplierCode ? map.get(l.supplierCode) : undefined;
        // sem ligação por código: tenta código de barras e nome (só liga sozinho se for inequívoco)
        const m = k ? null : bestMatch({ description: l.description, gtin: l.gtin }, cands);
        const auto = m?.sure ? m.item.id : null;
        const grams = gramsPerUnitFromText(l.description);
        return {
          treatment: "estoque", itemId: k?.itemId ?? auto, supplierCode: l.supplierCode, description: l.description, ncm: l.ncm,
          purchaseUnit: l.purchaseUnit, qty: toScaledString(parseScaled(l.qty, 4), 4),
          factor: k?.factor ?? (grams ? String(grams) : "1"), unitPrice: toScaledString(parseScaled(l.unitPrice, 6), 6),
          lineTotal: l.lineTotal, own: { freight: l.freight, insurance: l.insurance, discount: l.discount, other: l.other },
        };
      });
      const h = { freight: n.freight, insurance: n.insurance, other: n.other, discount: n.discount };
      const t = await writeLines(tx, ctx.orgId, p.id, h, lines);
      if (t.total !== n.total) throw new DomainError("invalid_state", `NF ${n.number}: total calculado difere do da nota.`);
      await tx.update(purchases).set({ ...money(h), productsTotal: toDecimalString(t.products), total: toDecimalString(t.total) })
        .where(eq(purchases.id, p.id));
      report.created.push({ id: p.id, label: `NF ${n.number} · ${sup.name}` });
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.imported", entityType: "purchase", entityId: p.id,
        data: { accessKey: n.accessKey, total: toDecimalString(n.total) }, ip: actor.ip });
    }
    for (const { doc } of docs.filter((x) => x.doc.kind === "cte")) {
      const c = doc as CteDoc;
      const targets = c.nfeKeys.length ? await tx.select().from(purchases)
        .where(and(inArray(purchases.accessKey, c.nfeKeys), sql`${purchases.status} <> 'cancelada'`)) : [];
      if (!targets.length) { report.problems.push(`CT-e ${c.number ?? ""} (${c.carrier.name}): importe antes a NF-e que ele transporta.`); continue; }
      const already = await tx.select({ id: purchaseFreightDocs.id }).from(purchaseFreightDocs).where(eq(purchaseFreightDocs.cteKey, c.accessKey)).limit(1);
      if (already.length) { report.problems.push(`CT-e ${c.number ?? ""}: já foi importado.`); continue; }
      // um CT-e pode transportar várias notas: frete dividido pelo valor de cada uma
      const parts = allocateProportional(c.value, targets.map((t) => parseMoney(t.productsTotal)));
      for (const [i, t] of targets.entries()) {
        await tx.insert(purchaseFreightDocs).values({ orgId: ctx.orgId, purchaseId: t.id, cteKey: c.accessKey, carrier: c.carrier.name, value: toDecimalString(parts[i]) });
        if (t.status === "rascunho") {
          await reprice(tx, ctx, t.id, parts[i]);
          report.freight.push({ label: `Frete R$ ${toDecimalString(parts[i]).replace(".", ",")} (${c.carrier.name}) somado à NF ${t.number}` });
        } else {
          const r = await addFreightToPosted(tx, ctx, t.id, parts[i], c.carrier.name, c.issuedOn);
          report.freight.push({ label: `Frete R$ ${toDecimalString(parts[i]).replace(".", ",")} (${c.carrier.name}) somado à NF ${t.number}, que já estava lançada: `
            + `custo médio ajustado${r.skipped.length ? ` (sem estoque para ajustar: ${r.skipped.join(", ")})` : ""} e frete em A pagar` });
        }
      }
    }
    return report;
  });
}

/** Soma frete extra ao rascunho e refaz o rateio (mantém os valores por item que a NF-e trouxe). */
/**
 * CT-e que chega depois da nota já lançada (comum: o frete é cobrado à parte). Refaz o rateio da compra e soma a
 * diferença de custo de cada linha no custo médio do item, espalhada pelo saldo que existe hoje (custo complementar).
 * Se o item já não tem saldo, não há o que reavaliar: fica registrado. O frete vira um a pagar para a transportadora.
 */
async function addFreightToPosted(tx: Tx, ctx: TenantCtx, purchaseId: string, extra: Cents, carrier: string, issuedOn: string | null) {
  const [p] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for("update");
  const old = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, p.id)).orderBy(asc(purchaseItems.lineNo));
  const h = { freight: parseMoney(p.freight) + extra, insurance: parseMoney(p.insurance), other: parseMoney(p.otherCosts), discount: parseMoney(p.discount) };
  const lines: LineIn[] = old.map((o) => ({
    treatment: o.treatment as Treatment, itemId: o.itemId, supplierCode: o.supplierCode, description: o.description, ncm: o.ncm,
    purchaseUnit: o.purchaseUnit, qty: o.qty, factor: o.factor, unitPrice: o.unitPrice, lineTotal: parseMoney(o.lineTotal),
    own: { freight: 0n, insurance: parseMoney(o.insuranceShare), discount: parseMoney(o.discountShare), other: parseMoney(o.otherShare) },
  }));   // mesmo rateio do rascunho (reprice): frete total dividido pelo valor das linhas
  const before = new Map(old.map((o) => [o.lineNo, parseMoney(o.landedTotal)]));
  const t = await writeLines(tx, ctx.orgId, p.id, h, lines);
  await tx.update(purchases).set({ ...money(h), productsTotal: toDecimalString(t.products), total: toDecimalString(t.total) }).where(eq(purchases.id, p.id));
  const now = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, p.id));
  const skipped: string[] = [];
  for (const l of now) {
    if (l.treatment !== "estoque" || !l.itemId) continue;
    const delta = parseMoney(l.landedTotal) - (before.get(l.lineNo) ?? 0n);
    if (delta === 0n) continue;
    const [r] = await tx.execute(sql`
      with s as (select coalesce(sum(on_hand), 0) as oh from erp.stock_balances where item_id = ${l.itemId})
      update erp.items i set avg_cost = round(coalesce(i.avg_cost, 0) + ${toDecimalString(delta)}::numeric / s.oh, 6), avg_cost_at = now()
        from s where i.id = ${l.itemId} and s.oh > 0
      returning i.sku`) as unknown as { sku: string }[];
    if (!r) {
      const [it] = await tx.select({ sku: items.sku }).from(items).where(eq(items.id, l.itemId));
      skipped.push(it?.sku ?? "item");
    }
  }
  await tx.insert(finEntries).values({ orgId: ctx.orgId, direction: "pagar", status: "aberto", description: `Frete (CT-e) da NF ${p.number ?? ""}`.trim(),
    category: "Frete e envio", counterparty: carrier.slice(0, 160), amount: toDecimalString(extra), dueOn: issuedOn ?? todayIn(ctx.timezone),
    purchaseId: p.id, createdBy: ctx.userId });
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.freight_after_post", entityType: "purchase", entityId: p.id,
    data: { extra: toDecimalString(extra), carrier, skipped } });
  return { skipped };
}

async function reprice(tx: Tx, ctx: TenantCtx, purchaseId: string, extraFreight: Cents) {
  const p = await lockDraft(tx, purchaseId);
  const old = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, p.id)).orderBy(asc(purchaseItems.lineNo));
  const h = { freight: parseMoney(p.freight) + extraFreight, insurance: parseMoney(p.insurance), other: parseMoney(p.otherCosts), discount: parseMoney(p.discount) };
  const lines: LineIn[] = old.map((o) => ({
    treatment: o.treatment as Treatment, itemId: o.itemId, supplierCode: o.supplierCode, description: o.description, ncm: o.ncm,
    purchaseUnit: o.purchaseUnit, qty: o.qty, factor: o.factor, unitPrice: o.unitPrice, lineTotal: parseMoney(o.lineTotal),
    own: { freight: 0n, insurance: parseMoney(o.insuranceShare), discount: parseMoney(o.discountShare), other: parseMoney(o.otherShare) },
  }));
  const t = await writeLines(tx, ctx.orgId, p.id, h, lines);
  await tx.update(purchases).set({ ...money(h), productsTotal: toDecimalString(t.products), total: toDecimalString(t.total) }).where(eq(purchases.id, p.id));
}

// ---------------------------------------------------------------- ligar linhas ao catálogo (rascunho importado)

export const mappingSchema = z.array(z.object({
  lineNo: z.number().int().positive(),
  treatment: z.enum(["estoque", "despesa", "equipamento"]),
  itemId: z.uuid().nullish().transform((v) => v ?? null),
  factor: factorField,
})).max(200);

/** Liga cada linha a um item (ou marca como despesa) e ajusta o fator. Valores da nota não mudam. */
export async function mapPurchaseLines(actor: Actor, purchaseId: string, input: z.input<typeof mappingSchema>) {
  const d = parseOrThrow(mappingSchema, input);
  return runAs(actor, "purchasing.manage", async (tx, ctx) => {
    const p = await lockDraft(tx, purchaseId);
    const ids = d.flatMap((x) => (x.itemId ? [x.itemId] : []));
    if (ids.length) {
      const found = await tx.select({ id: items.id, stockTracked: items.stockTracked, sku: items.sku }).from(items).where(inArray(items.id, [...new Set(ids)]));
      if (found.length !== new Set(ids).size) throw new DomainError("not_found", "Item não encontrado.");
      const kit = found.find((f) => !f.stockTracked);
      if (kit) throw new DomainError("validation", `${kit.sku} é kit: escolha os componentes.`);
    }
    const old = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, p.id)).orderBy(asc(purchaseItems.lineNo));
    const by = new Map(d.map((x) => [x.lineNo, x]));
    const h = { freight: parseMoney(p.freight), insurance: parseMoney(p.insurance), other: parseMoney(p.otherCosts), discount: parseMoney(p.discount) };
    const lines: LineIn[] = old.map((o) => {
      const m = by.get(o.lineNo);
      return {
        treatment: (m?.treatment ?? o.treatment) as Treatment, itemId: m ? (m.treatment !== "estoque" ? null : m.itemId) : o.itemId,
        supplierCode: o.supplierCode, description: o.description, ncm: o.ncm, purchaseUnit: o.purchaseUnit, qty: o.qty,
        factor: m?.factor ?? o.factor, unitPrice: o.unitPrice, lineTotal: parseMoney(o.lineTotal),
        own: { freight: parseMoney(o.freightShare), insurance: parseMoney(o.insuranceShare), discount: parseMoney(o.discountShare), other: parseMoney(o.otherShare) },
      };
    });
    await writeLines(tx, ctx.orgId, p.id, h, lines);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "purchase.mapped", entityType: "purchase", entityId: p.id,
      data: { lines: d.length }, ip: actor.ip });
  });
}

/** Itens que podem receber compra (com estoque, ativos): candidatos para reconhecer a linha da nota. */
async function candidatesTx(tx: Tx): Promise<Candidate[]> {
  return tx.select({ id: items.id, sku: items.sku, name: items.name, gtin: items.gtin, unit: items.unit }).from(items)
    .where(and(eq(items.stockTracked, true), isNull(items.archivedAt)));
}

/**
 * Cria itens no catálogo a partir de linhas ainda não ligadas (ex.: um filamento novo) e já liga.
 * Antes de criar, procura um item que já seja o mesmo (pelo nome): se achar com segurança, liga nele (não duplica).
 */
type NewKind = "materia_prima" | "embalagem" | "componente";
/**
 * names/kinds: o que o Daniel ajustou na janela "Criar item" (nome do jeito que ele quer, tipo por linha).
 * Nome digitado igual a um item que já existe (sem diferenciar maiúsculas/acentos) liga nele em vez de duplicar.
 */
export async function createItemsFromLines(actor: Actor, purchaseId: string,
  input: { lineNos: number[]; kind: NewKind; names?: Record<number, string>; kinds?: Record<number, NewKind> }) {
  return runAs(actor, "catalog.manage", async (tx, ctx) => {
    const p = await lockDraft(tx, purchaseId);
    const old = await tx.select().from(purchaseItems).where(and(eq(purchaseItems.purchaseId, p.id), inArray(purchaseItems.lineNo, input.lineNos)));
    let created = 0, linked = 0;
    const cands = await candidatesTx(tx);
    for (const o of old) {
      if (o.itemId || o.treatment !== "estoque") continue;
      const typed = input.names?.[o.lineNo]?.trim().replace(/\s+/g, " ").slice(0, 160);
      const name = typed && typed.length >= 2 ? typed : shortName(o.description);
      const key = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
      const byName = cands.find((c) => key(c.name) === key(name));
      const same = byName ? { item: byName, sure: true } : typed ? null : bestMatch({ description: o.description }, cands);
      if (same?.sure) { await tx.update(purchaseItems).set({ itemId: same.item.id }).where(eq(purchaseItems.id, o.id)); linked++; continue; }
      const grams = gramsPerUnitFromText(o.description);
      const unit = grams && Number(o.factor) > 1 ? "g" as const : "un" as const;
      const base = name.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "ITEM";
      let sku = base;
      for (let i = 2; (await tx.select({ id: items.id }).from(items).where(eq(items.sku, sku)).limit(1)).length; i++) sku = `${base}-${i}`;
      const [it] = await tx.insert(items).values({ orgId: ctx.orgId, sku, name, kind: input.kinds?.[o.lineNo] ?? input.kind, unit,
        stockTracked: true, sellable: false, attributes: o.supplierCode ? { codigo_fornecedor: o.supplierCode } : {} }).returning();
      await tx.update(purchaseItems).set({ itemId: it.id }).where(eq(purchaseItems.id, o.id));
      cands.push({ id: it.id, sku: it.sku, name: it.name, gtin: null, unit: it.unit });   // duas linhas iguais na mesma nota viram um item só
      created++;
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "catalog.items_from_purchase", entityType: "purchase", entityId: p.id,
      data: { created, linked }, ip: actor.ip });
    return { created, linked };
  });
}

// ---------------------------------------------------------------- consultas

export async function listPurchases(actor: Actor, f: { status?: "rascunho" | "lancada" | "cancelada" } = {}) {
  return runAs(actor, "purchasing.read", async (tx) => tx.select({
    p: purchases, supplierName: suppliers.name,
    lines: sql<number>`(select count(*)::int from erp.purchase_items i where i.purchase_id = purchases.id)`,
    unmapped: sql<number>`(select count(*)::int from erp.purchase_items i where i.purchase_id = purchases.id and i.treatment = 'estoque' and i.item_id is null)`,
  }).from(purchases).innerJoin(suppliers, eq(suppliers.id, purchases.supplierId))
    .where(f.status ? eq(purchases.status, f.status) : undefined).orderBy(desc(purchases.createdAt)).limit(200));
}

export async function getPurchase(actor: Actor, purchaseId: string) {
  return runAs(actor, "purchasing.read", async (tx, ctx) => {
    const [row] = await tx.select({ p: purchases, supplier: suppliers }).from(purchases).innerJoin(suppliers, eq(suppliers.id, purchases.supplierId))
      .where(eq(purchases.id, purchaseId)).limit(1);
    if (!row) throw new DomainError("not_found", "Nota de compra não encontrada.");
    const lines = await tx.select({ l: purchaseItems, sku: items.sku, itemName: items.name, unit: items.unit, avgCost: items.avgCost })
      .from(purchaseItems).leftJoin(items, eq(items.id, purchaseItems.itemId))
      .where(eq(purchaseItems.purchaseId, purchaseId)).orderBy(asc(purchaseItems.lineNo));
    const freightDocs = await tx.select().from(purchaseFreightDocs).where(eq(purchaseFreightDocs.purchaseId, purchaseId));
    const [unit] = await tx.select({ id: units.id, name: units.name }).from(units).where(eq(units.id, row.p.unitId));
    const people = await tx.select({ id: users.id, name: users.name }).from(users)
      .where(inArray(users.id, [row.p.createdBy, row.p.postedBy, row.p.canceledBy].filter((x): x is string => !!x)));
    const nameOf = (id: string | null) => people.find((x) => x.id === id)?.name ?? null;
    const plan = paymentPlan(row.p, row.supplier.name, freightDocs, todayIn(ctx.timezone),
      nonStockOf(lines.map(({ l }) => l.treatment)));
    // como cada linha foi ligada: pelo código do fornecedor (já conhecido) ou pelo nome (conferir); sugestões para as soltas
    const known = new Set((await tx.select({ code: supplierItemCodes.supplierCode }).from(supplierItemCodes)
      .where(eq(supplierItemCodes.supplierId, row.p.supplierId))).map((k) => k.code));
    const cands = row.p.status === "rascunho" ? await candidatesTx(tx) : [];
    const linkInfo = Object.fromEntries(lines.map(({ l }) => {
      if (row.p.status !== "rascunho" || l.treatment !== "estoque") return [l.lineNo, null];
      if (l.itemId) return [l.lineNo, l.supplierCode && known.has(l.supplierCode) ? { by: "codigo" as const } : { by: "nome" as const }];
      const m = bestMatch({ description: l.description }, cands);
      return [l.lineNo, m ? { by: "sugestao" as const, itemId: m.item.id, label: `${m.item.sku} · ${m.item.name}` } : null];
    })) as Record<number, { by: "codigo" | "nome" | "sugestao"; itemId?: string; label?: string } | null>;
    const allAcc = row.p.status === "rascunho" ? await financeAccountsTx(tx, ctx.orgId) : [];
    const accounts = allAcc.filter((a) => a.kind !== "cartao");
    const cards = allAcc.filter((a) => a.kind === "cartao").map((a) => ({ id: a.id, name: a.name, owner: a.cardOwner, closingDay: a.closingDay ?? 1, dueDay: a.dueDay ?? 10 }));
    const entries = row.p.status === "rascunho" ? [] : await tx.select().from(finEntries).where(eq(finEntries.purchaseId, row.p.id)).orderBy(asc(finEntries.dueOn));
    const suggestedNames = Object.fromEntries(lines.map(({ l }) => [l.lineNo, shortName(l.description)])) as Record<number, string>;
    return { suggestedNames, linkInfo, plan, accounts, cards, entries, purchase: row.p, supplier: row.supplier, lines, freightDocs, unit, createdByName: nameOf(row.p.createdBy),
      postedByName: nameOf(row.p.postedBy), canceledByName: nameOf(row.p.canceledBy) };
  });
}

/** Itens com estoque (para ligar linhas) e unidades. */
export async function purchaseFormOptions(actor: Actor) {
  return runAs(actor, "purchasing.read", async (tx) => {
    const its = await tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind })
      .from(items).where(and(eq(items.stockTracked, true), isNull(items.archivedAt))).orderBy(asc(items.sku));
    const us = await tx.select({ id: units.id, name: units.name }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.name));
    const sups = await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(isNull(suppliers.archivedAt)).orderBy(asc(suppliers.name));
    return { items: its, units: us, suppliers: sups };
  });
}
