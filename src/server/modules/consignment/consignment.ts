/**
 * Consignação dentro do Pedido (06/12: o menu Consignado deixou de existir).
 *
 * - O pedido consignado (modalidade "consignacao") é a remessa: a mercadoria vai para o local de estoque
 *   "Em consignação · Cliente" e CONTINUA SUA (aparece no Estoque, não no disponível para venda).
 *   Não é venda: não gera a receber nem entra no faturamento.
 * - Um consignado aberto por cliente. Levar mais = "Repor" no mesmo pedido.
 * - Acerto (dentro do pedido): conta o que sobrou. vendido = estava − contado. O vendido vira um pedido de venda
 *   (filho do consignado, canal "Consignado (ponto de venda)") pelo preço negociado por pacotinho, com a receber no
 *   prazo do cliente — ou pago na hora. Na mesma visita dá para recolher e repor.
 * - Encerrar: no acerto, recolhendo tudo o que sobrou. O pedido fica "Encerrado".
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  companies, consignmentSettlementLines, consignmentSettlements, customerContacts, customers, items, orderItems, orders, stockBalances, units,
} from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { applyBalance, insertMovement } from "@/server/modules/inventory/inventory";
import { expandToStock, logEvent, nextNumber } from "@/server/modules/sales/orders";
import { SETTLE_DAYS, SETTLE_RULES } from "@/server/modules/sales/format";

export { SETTLE_RULES };

const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const qtyInt = (label: string) => z.coerce.number().int(`${label}: número inteiro.`).min(0, `${label}: não pode ser negativo.`).max(100000);
const moneyStr = (label: string) => z.union([z.string(), z.number()]).transform((v, c) => {
  try { const x = parseMoney(v); if (x < 0n) throw new Error(); return toDecimalString(x); }
  catch { c.addIssue({ code: "custom", message: `${label} inválido.` }); return z.NEVER; }
});

async function move(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId">, itemId: string, from: string, to: string, qty: string, reason: string, refId: string) {
  const [it] = await tx.select({ unit: items.unit, sku: items.sku }).from(items).where(eq(items.id, itemId)).limit(1);
  if (!it) throw new DomainError("not_found", "Item não encontrado.");
  const transferId = randomUUID();
  let out;
  try { out = await applyBalance(tx, ctx.orgId, itemId, from, { onHand: `-${qty}` }, it.unit); }
  catch (e) { if (e instanceof DomainError) throw new DomainError(e.code, `${it.sku}: ${e.message}`); throw e; }
  const inn = await applyBalance(tx, ctx.orgId, itemId, to, { onHand: qty }, it.unit);
  await insertMovement(tx, ctx, { itemId, unitId: from, kind: "transferencia", qty: `-${qty}`, balanceAfter: out.on_hand, reason, transferId, refType: "pedido", refId });
  await insertMovement(tx, ctx, { itemId, unitId: to, kind: "transferencia", qty, balanceAfter: inn.on_hand, reason, transferId, refType: "pedido", refId });
}

/** Local "Em consignação · Cliente" (criado na primeira remessa). */
async function consignUnit(tx: Tx, ctx: TenantCtx, c: typeof customers.$inferSelect) {
  if (c.consignUnitId) {
    await tx.update(units).set({ name: `Em consignação · ${c.name}`.slice(0, 120), city: c.city, uf: c.uf, archivedAt: null }).where(eq(units.id, c.consignUnitId));
    return c.consignUnitId;
  }
  const [co] = await tx.select({ id: companies.id }).from(companies).where(isNull(companies.archivedAt)).orderBy(asc(companies.createdAt)).limit(1);
  if (!co) throw new DomainError("invalid_state", "Cadastre a empresa antes (Configurações › Empresas).");
  const [u] = await tx.insert(units).values({ orgId: ctx.orgId, companyId: co.id, name: `Em consignação · ${c.name}`.slice(0, 120), kind: "consignacao",
    city: c.city, uf: c.uf }).returning();
  await tx.update(customers).set({ consignUnitId: u.id }).where(eq(customers.id, c.id));
  return u.id;
}

/** Linhas vendáveis (kits) → itens com estoque (pacotinhos), com o preço negociado por pacotinho. */
async function stockLines(tx: Tx, lines: { itemId: string; qty: number }[]) {
  const needs = await expandToStock(tx, lines.filter((l) => l.qty > 0));
  if (!needs.length) throw new DomainError("validation", "Informe quantos pacotinhos vão.");
  const info = await tx.select({ id: items.id, sku: items.sku, name: items.name, kind: items.kind }).from(items).where(inArray(items.id, needs.map((n) => n.itemId)));
  return needs.map((n) => {
    const it = info.find((i) => i.id === n.itemId)!;
    const qty = Number(n.qty);
    if (!Number.isInteger(qty)) throw new DomainError("validation", `${it.sku}: quantidade quebrada (${n.qty}). Use unidades inteiras.`);
    return { itemId: it.id, sku: it.sku, name: it.name, qty };
  });
}

async function loadConsignment(tx: Tx, orderId: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!o || o.modality !== "consignacao") throw new DomainError("not_found", "Pedido consignado não encontrado.");
  if (o.status === "entregue" || o.status === "cancelado") throw new DomainError("invalid_state", "Este consignado já foi encerrado.");
  const [c] = await tx.select().from(customers).where(eq(customers.id, o.customerId!));
  return { o, c };
}

/** Soma quantidades às linhas do pedido consignado (o que já foi levado ao cliente, no total) e recalcula o total. */
async function addToLines(tx: Tx, ctx: TenantCtx, o: typeof orders.$inferSelect, lines: { itemId: string; sku: string; name: string; qty: number }[], packPrice: string) {
  const cur = await tx.select().from(orderItems).where(eq(orderItems.orderId, o.id));
  for (const l of lines) {
    const ex = cur.find((x) => x.itemId === l.itemId);
    const qty = (ex?.qty ?? 0) + l.qty;
    const total = toDecimalString(parseMoney(packPrice) * BigInt(qty));
    if (ex) await tx.update(orderItems).set({ qty, unitPrice: packPrice, total }).where(eq(orderItems.id, ex.id));
    else await tx.insert(orderItems).values({ orgId: ctx.orgId, orderId: o.id, itemId: l.itemId, description: `${l.sku} · ${l.name}`, qty, unitPrice: packPrice, total });
  }
  const [s] = await tx.select({ t: sql<string>`coalesce(sum(${orderItems.total}), 0)::text` }).from(orderItems).where(eq(orderItems.orderId, o.id));
  await tx.update(orders).set({ subtotal: s.t, total: s.t }).where(eq(orders.id, o.id));
}

export const consignSchema = z.object({
  customerId: z.uuid("Escolha o cliente."),
  sellerId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  fromUnitId: z.uuid("Escolha de onde sai."),
  lines: z.array(z.object({ itemId: z.uuid(), qty: qtyInt("Quantidade") })).min(1, "Inclua pelo menos um item."),
  packPrice: moneyStr("Preço por pacotinho"),
  suggestedPrice: z.union([z.string(), z.number()]).nullish().transform((v, c) => {
    if (v === null || v === undefined || String(v).trim() === "") return null;
    try { return toDecimalString(parseMoney(v)); } catch { c.addIssue({ code: "custom", message: "Preço sugerido inválido." }); return z.NEVER; }
  }),
  paymentDays: z.coerce.number().int().min(0).max(180).optional(),
  settleRule: z.enum(["mensal", "quinzenal", "visita", "outro"]).optional(),
  soldOn: z.string().trim().nullish().transform((v) => v || null).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida."),
  notes: opt(1000),
});

/** Novo pedido consignado: leva a mercadoria ao cliente (remessa). */
export async function createConsignment(actor: Actor, input: z.input<typeof consignSchema>) {
  const d = parseOrThrow(consignSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, d.customerId)).for("update");
    if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
    const [open] = await tx.select({ id: orders.id, number: orders.number }).from(orders)
      .where(and(eq(orders.customerId, c.id), eq(orders.modality, "consignacao"), sql`${orders.status} not in ('entregue','cancelado')`,
        sql`coalesce(${orders.priceDetail}->'portal'->>'status', '') <> 'aguardando'`)).limit(1);
    if (open) throw new DomainError("conflict", `${c.name} já tem um consignado aberto (P${String(open.number).padStart(5, "0")}). Use "Repor" nele.`);
    const today = todayIn(ctx.timezone);
    if (d.soldOn && d.soldOn > today) throw new DomainError("validation", "A data não pode ser no futuro.");
    const unitId = await consignUnit(tx, ctx, c);
    // as condições combinadas ficam no cliente (próximo pedido já vem com elas)
    await tx.update(customers).set({ consignPrice: d.packPrice, suggestedPrice: d.suggestedPrice ?? c.suggestedPrice,
      paymentDays: d.paymentDays ?? c.paymentDays, settleRule: d.settleRule ?? c.settleRule, defaultModality: "consignacao" }).where(eq(customers.id, c.id));
    const lines = await stockLines(tx, d.lines);
    const number = await nextNumber(tx, ctx.orgId);
    const when = d.soldOn && d.soldOn !== today ? new Date(`${d.soldOn}T15:00:00Z`) : new Date();
    const [o] = await tx.insert(orders).values({
      orgId: ctx.orgId, number, kind: "pronta_entrega", channel: "ponto_venda", modality: "consignacao", status: "aberto", unitId,
      customerId: c.id, sellerId: d.sellerId ?? c.sellerId, customerName: c.name, customerEmail: c.email, customerPhone: c.phone ?? c.whatsapp, customerDoc: c.doc,
      shippingAddress: { cep: c.cep ?? undefined, logradouro: c.street ?? undefined, numero: c.number ?? undefined, complemento: c.complement ?? undefined,
        bairro: c.district ?? undefined, cidade: c.city ?? undefined, uf: c.uf ?? undefined },
      subtotal: "0.00", discount: "0.00", shipping: "0.00", total: "0.00", notes: d.notes, createdBy: ctx.userId, createdAt: when,
      priceDetail: { origem: "consignado", modalidade: "consignacao", precoPacotinho: d.packPrice, precoSugerido: d.suggestedPrice,
        prazoDias: d.paymentDays ?? c.paymentDays, acerto: d.settleRule ?? c.settleRule },
    }).returning();
    for (const l of lines) await move(tx, ctx, l.itemId, d.fromUnitId, unitId, l.qty.toFixed(3), `Remessa consignada ${c.name} (P${String(number).padStart(5, "0")})`, o.id);
    await addToLines(tx, ctx, o, lines, d.packPrice);
    const [done] = await tx.update(orders).set({ status: "enviado", shippedAt: when }).where(eq(orders.id, o.id)).returning();
    const qty = lines.reduce((a, l) => a + l.qty, 0);
    await logEvent(tx, ctx, o.id, null, "aberto", "Consignação criada.");
    await logEvent(tx, ctx, o.id, "aberto", "enviado", `Remessa: ${qty} pacotinho(s) a ${d.packPrice.replace(".", ",")} cada.`);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.created", entityType: "order", entityId: o.id,
      data: { number, customerId: c.id, qty, packPrice: d.packPrice }, ip: actor.ip });
    return done;
  });
}

export const restockSchema = z.object({
  fromUnitId: z.uuid("Escolha de onde sai."),
  lines: z.array(z.object({ itemId: z.uuid(), qty: qtyInt("Quantidade") })).min(1),
  note: opt(300),
});

/** Repor: leva mais mercadoria ao cliente no mesmo consignado. */
export async function restockConsignment(actor: Actor, orderId: string, input: z.input<typeof restockSchema>) {
  const d = parseOrThrow(restockSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const { o, c } = await loadConsignment(tx, orderId);
    const lines = await stockLines(tx, d.lines);
    const price = String((o.priceDetail as { precoPacotinho?: string } | null)?.precoPacotinho ?? c.consignPrice ?? "0.00");
    for (const l of lines) await move(tx, ctx, l.itemId, d.fromUnitId, o.unitId, l.qty.toFixed(3), `Reposição consignada ${c.name}${d.note ? ` · ${d.note}` : ""}`, o.id);
    await addToLines(tx, ctx, o, lines, price);
    const qty = lines.reduce((a, l) => a + l.qty, 0);
    await logEvent(tx, ctx, o.id, "enviado", "enviado", `Reposição: ${qty} pacotinho(s).${d.note ? ` ${d.note}` : ""}`);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.restocked", entityType: "order", entityId: o.id,
      data: { lines: d.lines }, ip: actor.ip });
  });
}

export const settleSchema = z.object({
  settledOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  homeUnitId: z.uuid("Escolha a unidade do ateliê."),
  lines: z.array(z.object({ itemId: z.uuid(), counted: qtyInt("Contado"), returned: qtyInt("Recolhido").default(0), restock: qtyInt("Reposição").default(0) })).min(1),
  paidNow: z.object({ paymentMethod: z.string().trim().min(2).max(40) }).nullish().transform((v) => v ?? null),
  close: z.boolean().default(false),   // encerrar: recolhe tudo o que sobrou
  notes: opt(500),
});

/** Acerto: o que sumiu do cliente foi vendido; vira pedido de venda (filho) + a receber; recolhe, repõe, encerra. */
export async function settleConsignment(actor: Actor, orderId: string, input: z.input<typeof settleSchema>) {
  const d = parseOrThrow(settleSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const { o, c } = await loadConsignment(tx, orderId);
    const today = todayIn(ctx.timezone);
    if (d.settledOn > today) throw new DomainError("validation", "A data do acerto não pode ser no futuro.");
    const price = String((o.priceDetail as { precoPacotinho?: string } | null)?.precoPacotinho ?? c.consignPrice ?? "0.00");
    const days = Number((o.priceDetail as { prazoDias?: number } | null)?.prazoDias ?? c.paymentDays ?? 0);
    const bal = await tx.select({ itemId: stockBalances.itemId, onHand: stockBalances.onHand })
      .from(stockBalances).where(eq(stockBalances.unitId, o.unitId)).for("update");
    const ids = [...new Set([...d.lines.map((l) => l.itemId), ...bal.filter((b) => Number(b.onHand) > 0).map((b) => b.itemId)])];
    const info = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(inArray(items.id, ids));
    const lines = ids.map((itemId) => {
      const before = Math.round(Number(bal.find((b) => b.itemId === itemId)?.onHand ?? 0));
      const it = info.find((i) => i.id === itemId)!;
      const l = d.lines.find((x) => x.itemId === itemId) ?? { itemId, counted: before, returned: 0, restock: 0 };
      if (l.counted > before) throw new DomainError("validation", `${it.sku}: contou ${l.counted}, mas só havia ${before} no cliente. Use "Repor" se levou mais.`);
      if (l.returned > l.counted) throw new DomainError("validation", `${it.sku}: não dá para recolher mais do que sobrou (${l.counted}).`);
      const returned = d.close ? l.counted : l.returned;
      const sold = before - l.counted;
      return { ...l, returned, restock: d.close ? 0 : l.restock, it, before, sold, total: parseMoney(price) * BigInt(sold) };
    });
    const total = lines.reduce((s, l) => s + l.total, 0n);
    const [settlement] = await tx.insert(consignmentSettlements).values({ orgId: ctx.orgId, consignmentOrderId: o.id, settledOn: d.settledOn,
      total: toDecimalString(total), notes: d.notes, createdBy: ctx.userId }).returning();

    let saleId: string | null = null;
    if (total > 0n) {
      const number = await nextNumber(tx, ctx.orgId);
      const when = new Date(`${d.settledOn}T15:00:00Z`);
      const due = addDays(d.settledOn, days);
      const [s] = await tx.insert(orders).values({
        orgId: ctx.orgId, number, kind: "pronta_entrega", channel: "ponto_venda", modality: d.paidNow ? "venda" : "faturada", status: "entregue",
        unitId: o.unitId, customerId: c.id, parentOrderId: o.id, sellerId: o.sellerId,
        customerName: c.name, customerEmail: c.email, customerPhone: c.phone ?? c.whatsapp, customerDoc: c.doc, shippingAddress: o.shippingAddress,
        subtotal: toDecimalString(total), discount: "0.00", shipping: "0.00", total: toDecimalString(total),
        paymentDueOn: d.paidNow ? null : due, paidAt: d.paidNow ? when : null, paymentMethod: d.paidNow?.paymentMethod ?? null,
        shippedAt: when, deliveredAt: when, externalRef: `ACERTO-${settlement.id.slice(0, 8).toUpperCase()}`,
        notes: `Acerto do consignado P${String(o.number).padStart(5, "0")} em ${d.settledOn.split("-").reverse().join("/")}.`, createdBy: ctx.userId, createdAt: when,
        priceDetail: { origem: "consignado", consignado: o.id, precoPacotinho: price, prazoDias: days },
      }).returning();
      saleId = s.id;
      for (const l of lines.filter((x) => x.sold > 0)) {
        await tx.insert(orderItems).values({ orgId: ctx.orgId, orderId: s.id, itemId: l.itemId, description: `${l.it.sku} · ${l.it.name}`,
          qty: l.sold, unitPrice: price, total: toDecimalString(l.total) });
        const [it] = await tx.select({ unit: items.unit }).from(items).where(eq(items.id, l.itemId));
        const out = await applyBalance(tx, ctx.orgId, l.itemId, o.unitId, { onHand: `-${l.sold}` }, it.unit);
        await insertMovement(tx, ctx, { itemId: l.itemId, unitId: o.unitId, kind: "saida", qty: `-${l.sold}`, balanceAfter: out.on_hand,
          reason: `Vendido por ${c.name} (acerto)`, refType: "pedido", refId: s.id });
      }
      await logEvent(tx, ctx, s.id, null, "aberto", `Acerto do consignado P${String(o.number).padStart(5, "0")}.`);
      await logEvent(tx, ctx, s.id, "aberto", "entregue", d.paidNow ? `Pago no acerto (${d.paidNow.paymentMethod}).` : `A receber em ${due.split("-").reverse().join("/")}.`);
      await tx.update(consignmentSettlements).set({ orderId: s.id }).where(eq(consignmentSettlements.id, settlement.id));
    }
    for (const l of lines) {
      if (l.returned > 0) await move(tx, ctx, l.itemId, o.unitId, d.homeUnitId, l.returned.toFixed(3), `Recolhido de ${c.name} (acerto)`, o.id);
      if (l.restock > 0) await move(tx, ctx, l.itemId, d.homeUnitId, o.unitId, l.restock.toFixed(3), `Reposição em ${c.name} (acerto)`, o.id);
    }
    const restocked = lines.filter((l) => l.restock > 0);
    if (restocked.length) await addToLines(tx, ctx, o, restocked.map((l) => ({ itemId: l.itemId, sku: l.it.sku, name: l.it.name, qty: l.restock })), price);
    await tx.insert(consignmentSettlementLines).values(lines.map((l) => ({
      orgId: ctx.orgId, settlementId: settlement.id, itemId: l.itemId, beforeQty: l.before.toFixed(3), countedQty: l.counted.toFixed(3),
      returnedQty: l.returned.toFixed(3), soldQty: l.sold.toFixed(3), restockQty: l.restock.toFixed(3), unitPrice: price, total: toDecimalString(l.total),
    })));
    const left = lines.reduce((a, l) => a + l.counted - l.returned + l.restock, 0);
    const sold = lines.reduce((s, l) => s + l.sold, 0);
    const summary = `Acerto: vendeu ${sold}${total > 0n ? ` (${toDecimalString(total).replace(".", ",")})` : ""}, ficou ${left} no cliente.`;
    if (d.close || left === 0) {
      await tx.update(orders).set({ status: "entregue", deliveredAt: new Date() }).where(eq(orders.id, o.id));
      await logEvent(tx, ctx, o.id, "enviado", "entregue", `${summary} Consignação encerrada.`);
    } else await logEvent(tx, ctx, o.id, "enviado", "enviado", summary);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.settled", entityType: "order", entityId: o.id,
      data: { settlementId: settlement.id, total: toDecimalString(total), saleId, closed: d.close || left === 0 }, ip: actor.ip });
    return { settlementId: settlement.id, orderId: saleId, total, sold, left, closed: d.close || left === 0 };
  });
}

// ---------------------------------------------------------------- consultas

/** Tudo do consignado para a tela do pedido: saldo no cliente, acertos, vendas geradas, atraso. */
export async function consignmentDetail(actor: Actor, orderId: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!o || o.modality !== "consignacao") throw new DomainError("not_found", "Pedido consignado não encontrado.");
    const [c] = await tx.select().from(customers).where(eq(customers.id, o.customerId!));
    const stock = await tx.select({ itemId: items.id, sku: items.sku, name: items.name, onHand: stockBalances.onHand })
      .from(stockBalances).innerJoin(items, eq(items.id, stockBalances.itemId))
      .where(and(eq(stockBalances.unitId, o.unitId), sql`${stockBalances.onHand} > 0`)).orderBy(asc(items.sku));
    const history = await tx.select({ s: consignmentSettlements, saleNumber: orders.number, salePaid: orders.paidAt, due: orders.paymentDueOn })
      .from(consignmentSettlements).leftJoin(orders, eq(orders.id, consignmentSettlements.orderId))
      .where(eq(consignmentSettlements.consignmentOrderId, o.id)).orderBy(desc(consignmentSettlements.settledOn), desc(consignmentSettlements.createdAt)).limit(100);
    const lines = history.length ? await tx.select({ l: consignmentSettlementLines, sku: items.sku }).from(consignmentSettlementLines)
      .innerJoin(items, eq(items.id, consignmentSettlementLines.itemId))
      .where(inArray(consignmentSettlementLines.settlementId, history.map((h) => h.s.id))) : [];
    // direto dos pedidos de venda do acerto (o Financeiro sincroniza quando é aberto; aqui não pode esperar)
    const fin = await tx.execute(sql`
      select coalesce(sum(s.total) filter (where s.paid_at is null), 0)::text as open,
             coalesce(sum(s.total) filter (where s.paid_at is null and s.payment_due_on < ${todayIn(ctx.timezone)}::date), 0)::text as late,
             coalesce(sum(s.total) filter (where s.paid_at is not null), 0)::text as received
        from erp.orders s where s.parent_order_id = ${o.id} and s.status <> 'cancelado'`) as unknown as [{ open: string; late: string; received: string }];

    const pd = (o.priceDetail ?? {}) as { precoPacotinho?: string; prazoDias?: number; acerto?: keyof typeof SETTLE_RULES; precoSugerido?: string | null };
    const rule = (pd.acerto ?? c?.settleRule ?? "mensal") as keyof typeof SETTLE_RULES;
    const last = history[0]?.s.settledOn ?? (o.shippedAt ? todayIn(ctx.timezone, o.shippedAt) : null);
    const every = SETTLE_DAYS[rule];
    const nextOn = every && last ? addDays(last, every) : null;
    const today = todayIn(ctx.timezone);
    const hist = history.map((h) => ({ ...h, lines: lines.filter((l) => l.l.settlementId === h.s.id) }));
    return {
      o, customer: c ?? null, stock, history: hist,
      packPrice: pd.precoPacotinho ?? c?.consignPrice ?? "0.00", paymentDays: Number(pd.prazoDias ?? c?.paymentDays ?? 0), rule,
      suggested: pd.precoSugerido ?? c?.suggestedPrice ?? null,
      inCustomer: stock.reduce((a, x) => a + Math.round(Number(x.onHand)), 0),
      sold: hist.reduce((a, h) => a + h.lines.reduce((b, l) => b + Math.round(Number(l.l.soldQty)), 0), 0),
      open: parseMoney(fin[0].open), late: parseMoney(fin[0].late), received: parseMoney(fin[0].received),
      lastSettledOn: history[0]?.s.settledOn ?? null, nextOn, overdue: !!nextOn && nextOn < today && o.status === "enviado",
    };
  });
}

/** Opções de tela: unidades do ateliê (de onde sai / para onde volta). */
export async function consignmentOptions(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const us = await tx.select({ id: units.id, name: units.name }).from(units)
      .where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.name));
    return { units: us };
  });
}

/** Consignados abertos com acerto atrasado (para a lista de pedidos e o painel). */
export async function overdueConsignments(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const rows = await tx.execute(sql`
      select o.id, o.number, o.customer_name, coalesce(o.price_detail->>'acerto', c.settle_rule) as rule,
             coalesce((select max(s.settled_on) from erp.consignment_settlements s where s.consignment_order_id = o.id), (o.shipped_at at time zone ${ctx.timezone})::date)::text as last
        from erp.orders o join erp.customers c on c.id = o.customer_id
       where o.modality = 'consignacao' and o.status = 'enviado'`) as unknown as { id: string; number: number; customer_name: string; rule: keyof typeof SETTLE_RULES; last: string }[];
    const today = todayIn(ctx.timezone);
    return rows.map((r) => ({ ...r, nextOn: SETTLE_DAYS[r.rule] ? addDays(r.last, SETTLE_DAYS[r.rule]!) : null }))
      .filter((r) => r.nextOn && r.nextOn < today);
  });
}

/** Itens que podem ir em consignação: produtos com estoque que já foram levados a algum cliente, ou os pacotinhos. */
export async function consignmentStockItems(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items)
      .where(and(eq(items.stockTracked, true), isNull(items.archivedAt), eq(items.kind, "produto"),
        sql`exists (select 1 from erp.item_components ic join erp.items p on p.id = ic.parent_id where ic.component_id = items.id and p.sellable)`))
      .orderBy(asc(items.sku));
    return { stockItems: rows };
  });
}

/**
 * Consignados abertos para o Painel: quantos pacotes estão em cada lojista e quanto valem se vender tudo.
 * Não é venda nem a receber (vira venda no acerto); serve só para enxergar o que está "na rua".
 */
export async function openConsignments(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const rows = await tx.execute(sql`
      select o.id, o.number, coalesce(c.trade_name, c.name, o.customer_name) as name,
             coalesce(o.price_detail->>'precoPacotinho', c.consign_price::text, '0') as price,
             coalesce(o.price_detail->>'acerto', c.settle_rule) as rule,
             (o.shipped_at at time zone ${ctx.timezone})::date::text as shipped,
             coalesce((select max(s.settled_on) from erp.consignment_settlements s where s.consignment_order_id = o.id)::text,
                      (o.shipped_at at time zone ${ctx.timezone})::date::text) as last,
             coalesce((select sum(b.on_hand) from erp.stock_balances b where b.unit_id = o.unit_id and b.on_hand > 0), 0)::int as packs
        from erp.orders o left join erp.customers c on c.id = o.customer_id
       where o.modality = 'consignacao' and o.status = 'enviado'
       order by o.shipped_at`) as unknown as { id: string; number: number; name: string; price: string; rule: keyof typeof SETTLE_RULES;
         shipped: string | null; last: string | null; packs: number }[];
    const today = todayIn(ctx.timezone);
    const list = rows.filter((r) => r.packs > 0).map((r) => {
      const every = SETTLE_DAYS[r.rule];
      const nextOn = every && r.last ? addDays(r.last, every) : null;
      const days = r.shipped ? Math.round((Date.parse(today) - Date.parse(r.shipped)) / 86400000) : null;
      return { id: r.id, number: r.number, name: r.name, packs: r.packs, value: parseMoney(r.price) * BigInt(r.packs), days, nextOn, late: !!nextOn && nextOn < today };
    });
    return { list, packs: list.reduce((a, r) => a + r.packs, 0), value: list.reduce((a, r) => a + r.value, 0n) };
  });
}

// ---------------------------------------------------------------- painel dos consignados e contatos

export const CONTACT_KINDS = { ligacao: "Ligação", whatsapp: "WhatsApp", visita: "Visita", outro: "Outro" } as const;
export type ContactKind = keyof typeof CONTACT_KINDS;

export const contactSchema = z.object({
  customerId: z.uuid("Escolha o cliente."),
  kind: z.enum(Object.keys(CONTACT_KINDS) as [ContactKind, ...ContactKind[]], { error: "Escolha como foi o contato." }),
  contactedOn: z.iso.date("Data inválida."),
  note: z.string().trim().max(1000, "Anotação: no máximo 1000 letras.").optional().transform((v) => v || null),
  nextOn: z.union([z.iso.date("Próximo contato: data inválida."), z.literal("")]).optional().transform((v) => v || null),
}).refine((d) => !d.nextOn || d.nextOn >= d.contactedOn, { path: ["nextOn"], message: "O próximo contato vem depois deste." });

/** Anota uma ligação, WhatsApp ou visita (e quando falar de novo). */
export async function recordContact(actor: Actor, input: z.input<typeof contactSchema>) {
  const d = parseOrThrow(contactSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    if (d.contactedOn > todayIn(ctx.timezone)) throw new DomainError("validation", "O contato não pode ser no futuro.", { contactedOn: "Data no futuro." });
    const [c] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.id, d.customerId));
    if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
    const [row] = await tx.insert(customerContacts).values({ orgId: ctx.orgId, customerId: c.id, kind: d.kind, contactedOn: d.contactedOn, note: d.note,
      nextOn: d.nextOn, actorUserId: ctx.userId }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "customer.contact", entityType: "customer", entityId: c.id,
      data: { kind: d.kind, on: d.contactedOn, next: d.nextOn }, ip: actor.ip });
    return { ...row, customerName: c.name };
  });
}

/**
 * Todos os consignados abertos num lugar: onde estão, quantos pacotes, quanto vale o que está na loja,
 * quanto dos acertos falta receber, quando foi o último acerto e o último contato, e quando é o próximo.
 */
export async function consignmentBoard(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const tz = ctx.timezone, today = todayIn(tz);
    const rows = await tx.execute(sql`
      select o.id, o.number, o.customer_id, c.name as legal_name, coalesce(c.trade_name, c.name, o.customer_name) as name,
             c.city, c.uf, coalesce(c.whatsapp, c.phone) as phone, c.contact_name,
             coalesce(o.price_detail->>'precoPacotinho', c.consign_price::text, '0') as price,
             coalesce(o.price_detail->>'acerto', c.settle_rule) as rule,
             (coalesce(o.shipped_at, o.created_at) at time zone ${tz})::date::text as shipped,
             (select max(s.settled_on) from erp.consignment_settlements s where s.consignment_order_id = o.id)::text as last_settled,
             coalesce((select sum(b.on_hand) from erp.stock_balances b where b.unit_id = o.unit_id and b.on_hand > 0), 0)::int as packs,
             coalesce((select sum(s.total) from erp.orders s where s.parent_order_id = o.id and s.status <> 'cancelado' and s.paid_at is null), 0)::text as open,
             coalesce((select sum(s.total) from erp.orders s where s.parent_order_id = o.id and s.status <> 'cancelado' and s.paid_at is null and s.payment_due_on < ${today}::date), 0)::text as late,
             coalesce((select sum(l.sold_qty) from erp.consignment_settlement_lines l join erp.consignment_settlements s on s.id = l.settlement_id where s.consignment_order_id = o.id), 0)::int as sold,
             k.kind as contact_kind, k.contacted_on::text as contacted_on, k.note as contact_note, k.next_on::text as next_contact
        from erp.orders o left join erp.customers c on c.id = o.customer_id
        left join lateral (select x.kind, x.contacted_on, x.note, x.next_on from erp.customer_contacts x where x.customer_id = o.customer_id
                            order by x.contacted_on desc, x.id desc limit 1) k on true
       where o.modality = 'consignacao' and o.status in ('aberto', 'pago', 'em_producao', 'pronto', 'enviado')
       order by o.created_at`) as unknown as {
        id: string; number: number; customer_id: string; legal_name: string | null; name: string; city: string | null; uf: string | null; phone: string | null;
        contact_name: string | null; price: string; rule: keyof typeof SETTLE_RULES; shipped: string; last_settled: string | null; packs: number;
        open: string; late: string; sold: number; contact_kind: ContactKind | null; contacted_on: string | null; contact_note: string | null; next_contact: string | null }[];
    const daysSince = (d: string | null) => (d ? Math.round((Date.parse(today) - Date.parse(d)) / 86400000) : null);
    const list = rows.map((r) => {
      const every = SETTLE_DAYS[r.rule];
      const base = r.last_settled ?? r.shipped;
      const nextSettle = every && base ? addDays(base, every) : null;
      const value = parseMoney(r.price) * BigInt(r.packs);
      const lateSettle = !!nextSettle && nextSettle < today;
      const contactDue = r.next_contact ? r.next_contact <= today : (daysSince(r.contacted_on ?? r.shipped) ?? 0) >= 30;
      return {
        id: r.id, number: r.number, customerId: r.customer_id, name: r.name, legalName: r.legal_name !== r.name ? r.legal_name : null,
        city: r.city, uf: r.uf, phone: r.phone, contactName: r.contact_name, rule: r.rule,
        packs: r.packs, price: parseMoney(r.price), value, sold: r.sold, open: parseMoney(r.open), late: parseMoney(r.late),
        shipped: r.shipped, daysOut: daysSince(r.shipped), lastSettled: r.last_settled, nextSettle, lateSettle,
        contact: r.contacted_on ? { kind: r.contact_kind!, on: r.contacted_on, note: r.contact_note, days: daysSince(r.contacted_on)! } : null,
        nextContact: r.next_contact, contactDue,
      };
    });
    // quem precisa de atenção primeiro: acerto atrasado, a receber atrasado, contato vencido; depois quem está há mais tempo sem contato
    const score = (x: (typeof list)[number]) => (x.lateSettle ? 4 : 0) + (x.late > 0n ? 2 : 0) + (x.contactDue ? 1 : 0);
    list.sort((a, b) => score(b) - score(a) || (b.contact?.days ?? b.daysOut ?? 0) - (a.contact?.days ?? a.daysOut ?? 0));
    return {
      list, today,
      points: list.length, packs: list.reduce((a, r) => a + r.packs, 0), value: list.reduce((a, r) => a + r.value, 0n),
      open: list.reduce((a, r) => a + r.open, 0n), late: list.reduce((a, r) => a + r.late, 0n),
      attention: list.filter((r) => score(r) > 0).length,
    };
  });
}

/** Últimos contatos de um cliente (para a ficha e o painel). */
export async function customerContactList(actor: Actor, customerId: string) {
  return runAs(actor, "sales.read", (tx) => tx.select().from(customerContacts).where(eq(customerContacts.customerId, customerId))
    .orderBy(desc(customerContacts.contactedOn), desc(customerContacts.id)).limit(30));
}
