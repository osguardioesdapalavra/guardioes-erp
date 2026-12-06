/**
 * Consignado: pontos de venda (igrejas, livrarias, postos…) que ficam com pacotes e acertam depois.
 *
 * - Cada ponto tem uma unidade de estoque própria (tipo "consignacao"): o que está lá continua sendo seu
 *   e aparece no Estoque e no valor em estoque.
 * - Remessa = transferência do ateliê para o ponto.
 * - Acerto (visita/fechamento): para cada item, conta o que sobrou. vendido = estava − contado.
 *   O vendido vira um pedido (canal "ponto_venda", entregue) pelo preço NEGOCIADO do ponto e um a receber
 *   com o prazo do ponto (ou pago na hora). Na mesma visita dá para recolher (devolver ao ateliê) e repor.
 * - Preço, regra de acerto e prazo de pagamento são por ponto (a tabela de atacado só sugere).
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  companies, consignmentPoints, consignmentSettlementLines, consignmentSettlements, items, orderItems, orders, stockBalances, units,
} from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { applyBalance, insertMovement } from "@/server/modules/inventory/inventory";
import { logEvent, nextNumber } from "@/server/modules/sales/orders";

/** Tabela de atacado dos Guardiões (18/11): sugestão de preço por quantidade. */
export const WHOLESALE_TABLE = [
  { minQty: 100, price: "24.90" }, { minQty: 60, price: "27.90" }, { minQty: 30, price: "29.90" },
] as const;
export const SETTLE_RULES = { mensal: "Fechamento mensal", quinzenal: "A cada 15 dias", visita: "A cada visita", outro: "Combinado caso a caso" } as const;

const moneyStr = (label: string) => z.union([z.string(), z.number()]).transform((v, c) => {
  try { const x = parseMoney(v); if (x < 0n) throw new Error(); return toDecimalString(x); }
  catch { c.addIssue({ code: "custom", message: `${label} inválido.` }); return z.NEVER; }
});
const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);

export const pointSchema = z.object({
  name: z.string().trim().min(2, "Dê o nome do ponto (ex.: Igreja Batista Central).").max(120),
  contactName: opt(120), phone: opt(30), email: z.union([z.literal(""), z.email("E-mail inválido.")]).optional().transform((v) => v || null),
  doc: z.string().trim().optional().transform((v) => (v ? v.replace(/[^0-9A-Za-z]/g, "").toUpperCase() : null))
    .refine((v) => v === null || /^([0-9]{11}|[0-9A-Z]{14})$/.test(v), "CPF ou CNPJ inválido."),
  city: opt(80), uf: z.string().trim().optional().transform((v) => (v ? v.toUpperCase() : null)).refine((v) => v === null || /^[A-Z]{2}$/.test(v), "UF inválida."),
  address: opt(200),
  cep: z.string().optional().transform((v) => (v ?? "").replace(/\D/g, "") || null).refine((v) => v === null || v.length === 8, "CEP com 8 números."),
  street: opt(200), number: opt(20), complement: opt(100), district: opt(100),
  unitPrice: moneyStr("Preço negociado"),
  suggestedPrice: z.union([z.string(), z.number()]).optional().transform((v, c) => {
    if (v === undefined || String(v).trim() === "") return null;
    try { return toDecimalString(parseMoney(v)); } catch { c.addIssue({ code: "custom", message: "Preço sugerido inválido." }); return z.NEVER; }
  }),
  settleRule: z.enum(["mensal", "quinzenal", "visita", "outro"]).default("mensal"),
  paymentDays: z.coerce.number().int("Dias inteiros.").min(0).max(180).default(0),
  notes: opt(1000),
});

export async function createPoint(actor: Actor, input: z.input<typeof pointSchema>) {
  const d = parseOrThrow(pointSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [co] = await tx.select({ id: companies.id }).from(companies).where(isNull(companies.archivedAt)).orderBy(asc(companies.createdAt)).limit(1);
    if (!co) throw new DomainError("invalid_state", "Cadastre a empresa antes (Configurações › Empresas).");
    const [u] = await tx.insert(units).values({ orgId: ctx.orgId, companyId: co.id, name: `Consignado · ${d.name}`.slice(0, 120), kind: "consignacao",
      city: d.city, uf: d.uf }).returning();
    try {
      const [p] = await tx.transaction(async (sp) => sp.insert(consignmentPoints).values({ orgId: ctx.orgId, ...d, unitId: u.id }).returning());
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.point.created", entityType: "consignment_point", entityId: p.id,
        data: { name: d.name, unitPrice: d.unitPrice, paymentDays: d.paymentDays }, ip: actor.ip });
      return p;
    } catch (e) {
      if ((e as { code?: string }).code === "23505" || String(e).includes("23505")) throw new DomainError("conflict", "Já existe um ponto com esse nome.");
      throw e;
    }
  });
}

export async function updatePoint(actor: Actor, id: string, input: z.input<typeof pointSchema>) {
  const d = parseOrThrow(pointSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [p] = await tx.update(consignmentPoints).set(d).where(eq(consignmentPoints.id, id)).returning();
    if (!p) throw new DomainError("not_found", "Ponto não encontrado.");
    await tx.update(units).set({ name: `Consignado · ${d.name}`.slice(0, 120), city: d.city, uf: d.uf }).where(eq(units.id, p.unitId));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.point.updated", entityType: "consignment_point", entityId: id,
      data: { unitPrice: d.unitPrice, paymentDays: d.paymentDays, settleRule: d.settleRule }, ip: actor.ip });
    return p;
  });
}

async function loadPoint(tx: Tx, id: string) {
  const [p] = await tx.select().from(consignmentPoints).where(eq(consignmentPoints.id, id)).limit(1);
  if (!p) throw new DomainError("not_found", "Ponto não encontrado.");
  if (p.archivedAt) throw new DomainError("invalid_state", "Ponto arquivado.");
  return p;
}

async function move(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId">, itemId: string, from: string, to: string, qty: string, reason: string, refId: string) {
  const [it] = await tx.select({ unit: items.unit, sku: items.sku }).from(items).where(eq(items.id, itemId)).limit(1);
  if (!it) throw new DomainError("not_found", "Item não encontrado.");
  const transferId = randomUUID();
  let out;
  try { out = await applyBalance(tx, ctx.orgId, itemId, from, { onHand: `-${qty}` }, it.unit); }
  catch (e) { if (e instanceof DomainError) throw new DomainError(e.code, `${it.sku}: ${e.message}`); throw e; }
  const inn = await applyBalance(tx, ctx.orgId, itemId, to, { onHand: qty }, it.unit);
  await insertMovement(tx, ctx, { itemId, unitId: from, kind: "transferencia", qty: `-${qty}`, balanceAfter: out.on_hand, reason, transferId, refType: "consignado", refId });
  await insertMovement(tx, ctx, { itemId, unitId: to, kind: "transferencia", qty, balanceAfter: inn.on_hand, reason, transferId, refType: "consignado", refId });
}

const qtyInt = (label: string) => z.coerce.number().int(`${label}: número inteiro.`).min(0, `${label}: não pode ser negativo.`).max(100000);

export const shipSchema = z.object({
  fromUnitId: z.uuid("Escolha de onde sai."),
  lines: z.array(z.object({ itemId: z.uuid(), qty: qtyInt("Quantidade") })).min(1).transform((ls) => ls.filter((l) => l.qty > 0)),
  note: opt(300),
});

/** Remessa: leva estoque do ateliê para o ponto. */
export async function shipToPoint(actor: Actor, pointId: string, input: z.input<typeof shipSchema>) {
  const d = parseOrThrow(shipSchema, input);
  if (!d.lines.length) throw new DomainError("validation", "Informe quantos pacotes vão.");
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const p = await loadPoint(tx, pointId);
    for (const l of d.lines) await move(tx, ctx, l.itemId, d.fromUnitId, p.unitId, l.qty.toFixed(3), `Remessa para ${p.name}${d.note ? ` · ${d.note}` : ""}`, p.id);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.shipped", entityType: "consignment_point", entityId: p.id,
      data: { lines: d.lines }, ip: actor.ip });
  });
}

export const settleSchema = z.object({
  settledOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  homeUnitId: z.uuid("Escolha a unidade do ateliê."),
  lines: z.array(z.object({ itemId: z.uuid(), counted: qtyInt("Contado"), returned: qtyInt("Recolhido").default(0), restock: qtyInt("Reposição").default(0) })).min(1),
  paidNow: z.object({ paymentMethod: z.string().trim().min(2).max(40) }).nullish().transform((v) => v ?? null),
  notes: opt(500),
});

/** Acerto: o que sumiu do ponto foi vendido; gera pedido + a receber; recolhe e repõe. */
export async function settlePoint(actor: Actor, pointId: string, input: z.input<typeof settleSchema>) {
  const d = parseOrThrow(settleSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const p = await loadPoint(tx, pointId);
    const today = todayIn(ctx.timezone);
    if (d.settledOn > today) throw new DomainError("validation", "A data do acerto não pode ser no futuro.");
    const ids = d.lines.map((l) => l.itemId);
    const bal = await tx.select({ itemId: stockBalances.itemId, onHand: stockBalances.onHand, reserved: stockBalances.reserved })
      .from(stockBalances).where(and(eq(stockBalances.unitId, p.unitId), inArray(stockBalances.itemId, ids))).for("update");
    const info = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(inArray(items.id, ids));
    const lines = d.lines.map((l) => {
      const before = Math.round(Number(bal.find((b) => b.itemId === l.itemId)?.onHand ?? 0));
      const it = info.find((i) => i.id === l.itemId)!;
      if (l.counted > before) throw new DomainError("validation", `${it.sku}: contou ${l.counted}, mas só havia ${before} no ponto. Registre uma remessa antes, se levou mais.`);
      if (l.returned > l.counted) throw new DomainError("validation", `${it.sku}: não dá para recolher mais do que sobrou (${l.counted}).`);
      const sold = before - l.counted;
      return { ...l, it, before, sold, total: parseMoney(p.unitPrice) * BigInt(sold) };
    });
    const total = lines.reduce((s, l) => s + l.total, 0n);
    const [settlement] = await tx.insert(consignmentSettlements).values({ orgId: ctx.orgId, pointId: p.id, settledOn: d.settledOn,
      total: toDecimalString(total), notes: d.notes, createdBy: ctx.userId }).returning();

    let orderId: string | null = null;
    if (total > 0n) {
      const number = await nextNumber(tx, ctx.orgId);
      const when = new Date(`${d.settledOn}T15:00:00Z`);
      const due = addDays(d.settledOn, p.paymentDays);
      const [o] = await tx.insert(orders).values({
        orgId: ctx.orgId, number, kind: "pronta_entrega", channel: "ponto_venda", status: "entregue", unitId: p.unitId,
        customerName: p.name, customerEmail: p.email, customerPhone: p.phone, customerDoc: p.doc,
        shippingAddress: { cep: p.cep ?? undefined, logradouro: p.street ?? p.address ?? undefined, numero: p.number ?? undefined, complemento: p.complement ?? undefined,
          bairro: p.district ?? undefined, cidade: p.city ?? undefined, uf: p.uf ?? undefined },
        subtotal: toDecimalString(total), discount: "0.00", shipping: "0.00", total: toDecimalString(total),
        paymentDueOn: d.paidNow ? null : due, paidAt: d.paidNow ? when : null, paymentMethod: d.paidNow?.paymentMethod ?? null,
        shippedAt: when, deliveredAt: when, externalRef: `ACERTO-${settlement.id.slice(0, 8).toUpperCase()}`,
        notes: `Acerto de consignado em ${d.settledOn.split("-").reverse().join("/")}.`, createdBy: ctx.userId, createdAt: when,
        priceDetail: { origem: "consignado", ponto: p.name, precoNegociado: p.unitPrice, prazoDias: p.paymentDays },
      }).returning();
      orderId = o.id;
      for (const l of lines.filter((x) => x.sold > 0)) {
        await tx.insert(orderItems).values({ orgId: ctx.orgId, orderId: o.id, itemId: l.itemId, description: `${l.it.sku} · ${l.it.name}`,
          qty: l.sold, unitPrice: p.unitPrice, total: toDecimalString(l.total) });
        // a venda sai do estoque do ponto
        const [it] = await tx.select({ unit: items.unit }).from(items).where(eq(items.id, l.itemId));
        const out = await applyBalance(tx, ctx.orgId, l.itemId, p.unitId, { onHand: `-${l.sold}` }, it.unit);
        await insertMovement(tx, ctx, { itemId: l.itemId, unitId: p.unitId, kind: "saida", qty: `-${l.sold}`, balanceAfter: out.on_hand,
          reason: `Vendido no ponto ${p.name} (acerto)`, refType: "pedido", refId: o.id });
      }
      await logEvent(tx, ctx, o.id, null, "aberto", `Acerto do consignado (${p.name}).`);
      await logEvent(tx, ctx, o.id, "aberto", "entregue", d.paidNow ? `Pago no acerto (${d.paidNow.paymentMethod}).` : `A receber em ${due.split("-").reverse().join("/")}.`);
      await tx.update(consignmentSettlements).set({ orderId: o.id }).where(eq(consignmentSettlements.id, settlement.id));
    }
    for (const l of lines) {
      if (l.returned > 0) await move(tx, ctx, l.itemId, p.unitId, d.homeUnitId, l.returned.toFixed(3), `Recolhido de ${p.name} (acerto)`, p.id);
      if (l.restock > 0) await move(tx, ctx, l.itemId, d.homeUnitId, p.unitId, l.restock.toFixed(3), `Reposição em ${p.name} (acerto)`, p.id);
    }
    await tx.insert(consignmentSettlementLines).values(lines.map((l) => ({
      orgId: ctx.orgId, settlementId: settlement.id, itemId: l.itemId, beforeQty: l.before.toFixed(3), countedQty: l.counted.toFixed(3),
      returnedQty: l.returned.toFixed(3), soldQty: l.sold.toFixed(3), restockQty: l.restock.toFixed(3), unitPrice: p.unitPrice, total: toDecimalString(l.total),
    })));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "consignment.settled", entityType: "consignment_point", entityId: p.id,
      data: { settlementId: settlement.id, total: toDecimalString(total), orderId }, ip: actor.ip });
    return { settlementId: settlement.id, orderId, total, sold: lines.reduce((s, l) => s + l.sold, 0) };
  });
}

// ---------------------------------------------------------------- consultas

export async function listPoints(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const ps = await tx.select().from(consignmentPoints).where(isNull(consignmentPoints.archivedAt)).orderBy(asc(consignmentPoints.name));
    if (!ps.length) return [];
    const stock = await tx.execute(sql`
      select b.unit_id, coalesce(sum(b.on_hand), 0)::text as qty from erp.stock_balances b
       where b.unit_id in (${sql.join(ps.map((p) => sql`${p.unitId}`), sql`, `)}) group by b.unit_id`) as unknown as { unit_id: string; qty: string }[];
    const fin = await tx.execute(sql`
      select o.unit_id, coalesce(sum(e.amount) filter (where e.status = 'aberto'), 0)::text as open,
             coalesce(sum(e.amount) filter (where e.status = 'aberto' and e.due_on < current_date), 0)::text as late,
             coalesce(sum(o.total) filter (where o.created_at >= date_trunc('month', now())), 0)::text as month
        from erp.orders o left join erp.fin_entries e on e.order_id = o.id
       where o.channel = 'ponto_venda' and o.status <> 'cancelado' and o.unit_id in (${sql.join(ps.map((p) => sql`${p.unitId}`), sql`, `)})
       group by o.unit_id`) as unknown as { unit_id: string; open: string; late: string; month: string }[];
    const last = await tx.execute(sql`
      select point_id, max(settled_on)::text as last from erp.consignment_settlements group by point_id`) as unknown as { point_id: string; last: string }[];
    return ps.map((p) => {
      const qty = Number(stock.find((s) => s.unit_id === p.unitId)?.qty ?? 0);
      const f = fin.find((x) => x.unit_id === p.unitId);
      return { p, qty, atPrice: parseMoney(p.unitPrice) * BigInt(Math.round(qty)), open: parseMoney(f?.open ?? "0"), late: parseMoney(f?.late ?? "0"),
        month: parseMoney(f?.month ?? "0"), lastSettledOn: last.find((l) => l.point_id === p.id)?.last ?? null };
    });
  });
}

export async function getPoint(actor: Actor, id: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const [p] = await tx.select().from(consignmentPoints).where(eq(consignmentPoints.id, id)).limit(1);
    if (!p) throw new DomainError("not_found", "Ponto não encontrado.");
    const stock = await tx.select({ itemId: items.id, sku: items.sku, name: items.name, onHand: stockBalances.onHand })
      .from(stockBalances).innerJoin(items, eq(items.id, stockBalances.itemId))
      .where(and(eq(stockBalances.unitId, p.unitId), sql`${stockBalances.onHand} > 0`)).orderBy(asc(items.sku));
    const history = await tx.select({ s: consignmentSettlements, orderNumber: orders.number, orderPaid: orders.paidAt, due: orders.paymentDueOn })
      .from(consignmentSettlements).leftJoin(orders, eq(orders.id, consignmentSettlements.orderId))
      .where(eq(consignmentSettlements.pointId, p.id)).orderBy(desc(consignmentSettlements.settledOn), desc(consignmentSettlements.createdAt)).limit(50);
    const lines = history.length ? await tx.select({ l: consignmentSettlementLines, sku: items.sku }).from(consignmentSettlementLines)
      .innerJoin(items, eq(items.id, consignmentSettlementLines.itemId))
      .where(inArray(consignmentSettlementLines.settlementId, history.map((h) => h.s.id))) : [];
    return { p, stock, history: history.map((h) => ({ ...h, lines: lines.filter((l) => l.l.settlementId === h.s.id) })) };
  });
}

/** Opções de tela: itens que vão para o ponto (com estoque) e unidades do ateliê. */
export async function consignmentOptions(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const its = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items)
      .where(and(eq(items.stockTracked, true), isNull(items.archivedAt), eq(items.kind, "produto"))).orderBy(asc(items.sku));
    const us = await tx.select({ id: units.id, name: units.name }).from(units)
      .where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.name));
    return { items: its, units: us };
  });
}
