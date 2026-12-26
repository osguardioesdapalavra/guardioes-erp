/**
 * Estoque: entradas, saídas, ajustes, inventário, transferências e reservas.
 *
 * Cada operação grava um movimento imutável e atualiza o saldo na MESMA transação.
 * O banco recusa saldo negativo e reserva maior que o saldo (CHECK), então duas
 * operações simultâneas nunca consomem a mesma unidade: a segunda falha e vira
 * a mensagem "saldo insuficiente".
 *
 * Custo (custo médio ponderado móvel, um por item na organização toda, 6 casas):
 * - entrada com custo (compra, produção) recalcula o médio: (saldo × médio + qtd × custo) ÷ (saldo + qtd);
 * - qualquer outro movimento sai (ou entra) pelo médio do momento e não muda o médio;
 * - todo movimento grava custo unitário e valor (qtd × custo, em centavos): é daí que sai o CMV.
 * Trava: entrada com custo trava o item (FOR UPDATE); demais movimentos travam em modo
 * compartilhado (FOR SHARE), então o saldo usado no cálculo do médio nunca muda no meio da conta.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { items, stockBalances, stockMovements, stockReservations, units } from "@/server/db/schema";
import { parseMicro, parseMilli, valueOf } from "@/server/lib/cost";
import { DomainError } from "@/server/lib/errors";
import { formatQty, parseQty, pgError } from "@/server/lib/qty";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

const reasonSchema = z.string().trim().min(3, "Explique o motivo (mínimo 3 letras).").max(300);
const refSchema = z.string().trim().max(80).nullish().transform((v) => (v ? v : null));
const costSchema = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  let s = String(v).trim();
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,6})?$/.test(s)) { ctx.addIssue({ code: "custom", message: "Custo unitário inválido (até 6 casas)." }); return z.NEVER; }
  return s;
});

export async function loadItemUnit(tx: Tx, itemId: string, unitId: string) {
  const [it] = await tx.select().from(items).where(eq(items.id, itemId)).limit(1);
  if (!it) throw new DomainError("not_found", "Item não encontrado.");
  if (!it.stockTracked) throw new DomainError("invalid_state", "Kit não tem estoque próprio: movimente os componentes.");
  if (it.archivedAt) throw new DomainError("invalid_state", "Item arquivado não movimenta estoque.");
  const [u] = await tx.select().from(units).where(eq(units.id, unitId)).limit(1);
  if (!u) throw new DomainError("not_found", "Unidade não encontrada.");
  if (u.archivedAt) throw new DomainError("invalid_state", "Unidade arquivada não movimenta estoque.");
  return { item: it, unit: u };
}

/** Aplica deltas ao saldo com trava de linha; traduz violação de CHECK em mensagem clara. */
export async function applyBalance(tx: Tx, orgId: string, itemId: string, unitId: string,
  delta: { onHand?: string; reserved?: string }, unitLabel: string) {
  const dOn = delta.onHand ?? "0", dRes = delta.reserved ?? "0";
  await tx.execute(sql`select 1 from erp.items where id = ${itemId} for share`);
  try {
    // savepoint: se o CHECK recusar, a transação de fora continua utilizável para a mensagem
    // Atualiza primeiro (o UPDATE trava a linha e o CHECK vale sobre o saldo resultante).
    // Só cria a linha se ainda não existir. Não usar INSERT … ON CONFLICT DO UPDATE aqui:
    // o Postgres avalia o CHECK na linha proposta pelo INSERT e recusaria toda saída.
    return await tx.transaction(async (sp) => {
      const upd = () => sp.execute(sql`
        update erp.stock_balances
           set on_hand = on_hand + ${dOn}::numeric, reserved = reserved + ${dRes}::numeric, updated_at = now()
         where org_id = ${orgId} and item_id = ${itemId} and unit_id = ${unitId}
        returning on_hand::text, reserved::text`) as unknown as Promise<{ on_hand: string; reserved: string }[]>;
      let [row] = await upd();
      if (row) return row;
      [row] = await sp.execute(sql`
        insert into erp.stock_balances (org_id, item_id, unit_id, on_hand, reserved)
        values (${orgId}, ${itemId}, ${unitId}, ${dOn}::numeric, ${dRes}::numeric)
        on conflict (org_id, item_id, unit_id) do nothing
        returning on_hand::text, reserved::text`) as unknown as { on_hand: string; reserved: string }[];
      if (row) return row;
      [row] = await upd();   // outra transação criou a linha entre o update e o insert
      return row;
    });
  } catch (e) {
    const { code } = pgError(e);
    if (code === "23514") {
      const [cur] = await tx.select({ onHand: stockBalances.onHand, reserved: stockBalances.reserved }).from(stockBalances)
        .where(and(eq(stockBalances.itemId, itemId), eq(stockBalances.unitId, unitId)));
      const onHand = cur?.onHand ?? "0", reserved = cur?.reserved ?? "0";
      const disp = (Number(onHand) - Number(reserved)).toFixed(3);
      // diz QUAL item falta e onde (antes só dizia o saldo, e com vários filamentos não dava para saber qual)
      const [info] = await tx.execute(sql`select i.name as item, u.name as unit from erp.items i, erp.units u
        where i.id = ${itemId} and u.id = ${unitId}`) as unknown as { item: string; unit: string }[];
      const who = info ? `${info.item} (${info.unit})` : "este item";
      throw new DomainError("invalid_state", Number(reserved) === 0
        ? `Falta ${who} no estoque: há ${formatQty(onHand, unitLabel)}. Lance a compra ou um ajuste de entrada desse item e tente de novo.`
        : `Falta ${who} livre no estoque: ${formatQty(disp, unitLabel)} livres (${formatQty(reserved, unitLabel)} reservados).`);
    }
    throw e;
  }
}

/**
 * Entrada com custo conhecido: recalcula o custo médio ANTES de somar ao saldo.
 * Item sem custo ainda (médio nulo) ou sem saldo: o custo desta entrada vira o médio.
 */
export async function costIn(tx: Tx, itemId: string, qty: string, unitCost: string): Promise<string> {
  await tx.execute(sql`select 1 from erp.items where id = ${itemId} for update`);
  const [r] = await tx.execute(sql`
    with s as (select coalesce(sum(on_hand), 0) as oh from erp.stock_balances where item_id = ${itemId})
    update erp.items i
       set avg_cost = case when i.avg_cost is null or s.oh <= 0 then ${unitCost}::numeric
                           else round((i.avg_cost * s.oh + ${qty}::numeric * ${unitCost}::numeric) / (s.oh + ${qty}::numeric), 6) end,
           avg_cost_at = now()
      from s where i.id = ${itemId}
    returning i.avg_cost::text as avg`) as unknown as [{ avg: string }];
  return r.avg;
}

/**
 * Retira uma entrada que tinha custo próprio (cancelamento de compra): desfaz a média.
 * Se o saldo zerar, o médio fica como estava (não há o que médiar).
 */
export async function costOut(tx: Tx, itemId: string, qty: string, unitCost: string): Promise<string | null> {
  await tx.execute(sql`select 1 from erp.items where id = ${itemId} for update`);
  const [r] = await tx.execute(sql`
    with s as (select coalesce(sum(on_hand), 0) as oh from erp.stock_balances where item_id = ${itemId})
    update erp.items i
       set avg_cost = case when i.avg_cost is null or s.oh - ${qty}::numeric <= 0 then i.avg_cost
                           else greatest(round((i.avg_cost * s.oh - ${qty}::numeric * ${unitCost}::numeric) / (s.oh - ${qty}::numeric), 6), 0) end,
           avg_cost_at = now()
      from s where i.id = ${itemId}
    returning i.avg_cost::text as avg`) as unknown as [{ avg: string | null }];
  return r.avg;
}

/** Grava o movimento com custo: o informado (entradas com custo) ou o médio do momento. */
export async function insertMovement(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId">, m: {
  itemId: string; unitId: string; kind: "entrada" | "saida" | "ajuste" | "transferencia" | "inventario" | "consumo_reserva";
  qty: string; balanceAfter: string; reason: string; unitCost?: string | null; refType?: string | null; refId?: string | null; transferId?: string | null;
}) {
  let cost = m.unitCost ?? null;
  if (cost === null) {
    const [it] = await tx.select({ avg: items.avgCost }).from(items).where(eq(items.id, m.itemId));
    cost = it?.avg ?? null;
  }
  const [row] = await tx.insert(stockMovements).values({
    orgId: ctx.orgId, actorUserId: ctx.userId, ...m, unitCost: cost,
    totalValue: cost === null ? null : sql`round(${m.qty}::numeric * ${cost}::numeric, 2)`,
  }).returning();
  return row;
}

// ------------------------------------------------------------- entrada/saída/ajuste
export const moveSchema = z.object({
  itemId: z.uuid("Escolha o item."),
  unitId: z.uuid("Escolha a unidade."),
  kind: z.enum(["entrada", "saida", "ajuste"]),
  qty: z.union([z.string(), z.number()]),
  reason: reasonSchema,
  unitCost: costSchema,
  refType: refSchema,
  refId: refSchema,
});

export async function moveStock(actor: Actor, input: z.input<typeof moveSchema>) {
  const d = parseOrThrow(moveSchema, input);
  // entrada e saída: quantidade positiva; ajuste: pode ser negativo (correção)
  const qty = parseQty(d.qty, { allowNegative: d.kind === "ajuste" });
  const signed = d.kind === "saida" ? `-${qty}` : qty;
  const perm = d.kind === "ajuste" ? "inventory.adjust" : "inventory.move";
  return runAs(actor, perm, async (tx, ctx) => {
    const { item } = await loadItemUnit(tx, d.itemId, d.unitId);
    // entrada com custo informado entra na média; sem custo, entra pelo médio atual
    const withCost = d.kind === "entrada" && d.unitCost !== null;
    if (withCost) await costIn(tx, d.itemId, qty, d.unitCost!);
    const bal = await applyBalance(tx, ctx.orgId, d.itemId, d.unitId, { onHand: signed }, item.unit);
    return insertMovement(tx, ctx, {
      itemId: d.itemId, unitId: d.unitId, kind: d.kind, qty: signed, balanceAfter: bal.on_hand,
      reason: d.reason, unitCost: withCost ? d.unitCost : null, refType: d.refType, refId: d.refId,
    });
  });
}

// ------------------------------------------------------------- inventário (contagem)
export async function countStock(actor: Actor, input: { itemId: string; unitId: string; counted: string | number; reason: string }) {
  const counted = parseQty(input.counted, { field: "counted", allowZero: true });
  const reason = parseOrThrow(reasonSchema, input.reason);
  return runAs(actor, "inventory.adjust", async (tx, ctx) => {
    const { item } = await loadItemUnit(tx, input.itemId, input.unitId);
    const [cur] = await tx.select({ onHand: stockBalances.onHand }).from(stockBalances)
      .where(and(eq(stockBalances.itemId, input.itemId), eq(stockBalances.unitId, input.unitId))).for("update");
    const [{ delta }] = await tx.execute(sql`select (${counted}::numeric - ${cur?.onHand ?? "0"}::numeric)::text as delta`) as unknown as [{ delta: string }];
    if (Number(delta) === 0) return null;   // contagem confere: nada a lançar
    const bal = await applyBalance(tx, ctx.orgId, input.itemId, input.unitId, { onHand: delta }, item.unit);
    return insertMovement(tx, ctx, { itemId: input.itemId, unitId: input.unitId, kind: "inventario", qty: delta,
      balanceAfter: bal.on_hand, reason: `Inventário: contado ${formatQty(counted, item.unit)}. ${reason}` });
  });
}

// ------------------------------------------------------------- transferência
export async function transferStock(actor: Actor, input: { itemId: string; fromUnitId: string; toUnitId: string; qty: string | number; reason: string }) {
  const qty = parseQty(input.qty);
  const reason = parseOrThrow(reasonSchema, input.reason);
  if (input.fromUnitId === input.toUnitId) throw new DomainError("validation", "Origem e destino precisam ser diferentes.");
  return runAs(actor, "inventory.move", async (tx, ctx) => {
    const { item } = await loadItemUnit(tx, input.itemId, input.fromUnitId);
    await loadItemUnit(tx, input.itemId, input.toUnitId);
    const transferId = randomUUID();
    const out = await applyBalance(tx, ctx.orgId, input.itemId, input.fromUnitId, { onHand: `-${qty}` }, item.unit);
    const inn = await applyBalance(tx, ctx.orgId, input.itemId, input.toUnitId, { onHand: qty }, item.unit);
    await insertMovement(tx, ctx, { itemId: input.itemId, unitId: input.fromUnitId, kind: "transferencia", qty: `-${qty}`,
      balanceAfter: out.on_hand, reason, transferId });
    await insertMovement(tx, ctx, { itemId: input.itemId, unitId: input.toUnitId, kind: "transferencia", qty,
      balanceAfter: inn.on_hand, reason, transferId });
    return { transferId };
  });
}

// ------------------------------------------------------------- reservas
type Ctx = Pick<TenantCtx, "orgId" | "userId">;

/**
 * Reserva dentro de uma transação já autorizada (usada pelo estoque e pelos pedidos).
 * Repetir a mesma reserva (mesmo item, unidade, origem e quantidade) devolve a existente.
 */
export async function reserveInTx(tx: Tx, ctx: Ctx, input: { itemId: string; unitId: string; qty: string; refType: string; refId: string }) {
  const { item } = await loadItemUnit(tx, input.itemId, input.unitId);
  const [existing] = await tx.select().from(stockReservations).where(and(
    eq(stockReservations.itemId, input.itemId), eq(stockReservations.unitId, input.unitId),
    eq(stockReservations.refType, input.refType), eq(stockReservations.refId, input.refId), eq(stockReservations.status, "ativa"))).limit(1);
  if (existing) {
    // mesma reserva repetida (clique duplo, reenvio): devolve a existente
    if (Number(existing.qty) === Number(input.qty)) return existing;
    throw new DomainError("conflict", "Já existe reserva ativa para essa origem com outra quantidade. Libere-a antes.");
  }
  try {
    await applyBalance(tx, ctx.orgId, input.itemId, input.unitId, { reserved: input.qty }, item.unit);
  } catch (e) {
    if (e instanceof DomainError && e.code === "invalid_state") throw new DomainError("invalid_state", `${item.sku}: ${e.message}`);
    throw e;
  }
  const [r] = await tx.insert(stockReservations).values({
    orgId: ctx.orgId, itemId: input.itemId, unitId: input.unitId, qty: input.qty,
    refType: input.refType, refId: input.refId, createdBy: ctx.userId,
  }).returning();
  return r;
}

export async function reserveStock(actor: Actor, input: { itemId: string; unitId: string; qty: string | number; refType: string; refId: string }) {
  const qty = parseQty(input.qty);
  const refType = String(input.refType ?? "").trim(), refId = String(input.refId ?? "").trim();
  if (!refType || !refId) throw new DomainError("validation", "Toda reserva precisa de origem (ex.: pedido e número).");
  return runAs(actor, "inventory.move", (tx, ctx) => reserveInTx(tx, ctx, { itemId: input.itemId, unitId: input.unitId, qty, refType, refId }));
}

/** Libera ou baixa uma reserva dentro de uma transação já autorizada. */
export async function closeReservationInTx(tx: Tx, ctx: Ctx, reservationId: string, mode: "liberada" | "consumida", reason?: string) {
  const [r] = await tx.select().from(stockReservations).where(eq(stockReservations.id, reservationId)).for("update");
  if (!r) throw new DomainError("not_found", "Reserva não encontrada.");
  if (r.status !== "ativa") throw new DomainError("invalid_state", `Reserva já ${r.status}.`);
  const [it] = await tx.select({ unit: items.unit }).from(items).where(eq(items.id, r.itemId));
  if (mode === "liberada") {
    await applyBalance(tx, ctx.orgId, r.itemId, r.unitId, { reserved: `-${r.qty}` }, it.unit);
  } else {
    const bal = await applyBalance(tx, ctx.orgId, r.itemId, r.unitId, { onHand: `-${r.qty}`, reserved: `-${r.qty}` }, it.unit);
    await insertMovement(tx, ctx, { itemId: r.itemId, unitId: r.unitId, kind: "consumo_reserva", qty: `-${r.qty}`,
      balanceAfter: bal.on_hand, reason: reason?.trim() || `Baixa da reserva ${r.refType} ${r.refId}`,
      refType: r.refType, refId: r.refId });
  }
  await tx.update(stockReservations).set({ status: mode, closedAt: new Date() }).where(eq(stockReservations.id, reservationId));
}

async function closeReservation(actor: Actor, reservationId: string, mode: "liberada" | "consumida", reason?: string) {
  return runAs(actor, "inventory.move", (tx, ctx) => closeReservationInTx(tx, ctx, reservationId, mode, reason));
}
export const releaseReservation = (actor: Actor, id: string) => closeReservation(actor, id, "liberada");
export const consumeReservation = (actor: Actor, id: string, reason?: string) => closeReservation(actor, id, "consumida", reason);

// ------------------------------------------------------------- consultas
export async function listBalances(actor: Actor, opts: { unitId?: string; onlyLow?: boolean } = {}) {
  return runAs(actor, "inventory.read", async (tx) => {
    const rows = await tx.select({
      itemId: items.id, sku: items.sku, name: items.name, kind: items.kind, unit: items.unit, minStock: items.minStock,
      unitId: units.id, unitName: units.name, onHand: stockBalances.onHand, reserved: stockBalances.reserved, avgCost: items.avgCost,
    }).from(stockBalances)
      .innerJoin(items, eq(items.id, stockBalances.itemId))
      .innerJoin(units, eq(units.id, stockBalances.unitId))
      .where(and(isNull(items.archivedAt), opts.unitId ? eq(stockBalances.unitId, opts.unitId) : undefined))
      .orderBy(asc(items.kind), asc(items.sku), asc(units.name));
    const out = rows.map((r) => ({
      ...r,
      available: (Number(r.onHand) - Number(r.reserved)).toFixed(3),
      low: r.minStock !== null && Number(r.onHand) - Number(r.reserved) < Number(r.minStock),
      value: r.avgCost === null ? null : valueOf(parseMilli(r.onHand), parseMicro(r.avgCost)),   // centavos
    }));
    return opts.onlyLow ? out.filter((r) => r.low) : out;
  });
}

export async function listMovements(actor: Actor, opts: { itemId?: string; before?: number; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  return runAs(actor, "inventory.read", async (tx) => {
    const rows = await tx.select({ m: stockMovements, sku: items.sku, name: items.name, unit: items.unit, unitName: units.name })
      .from(stockMovements)
      .innerJoin(items, eq(items.id, stockMovements.itemId))
      .innerJoin(units, eq(units.id, stockMovements.unitId))
      .where(and(opts.itemId ? eq(stockMovements.itemId, opts.itemId) : undefined,
        opts.before ? lt(stockMovements.id, opts.before) : undefined))
      .orderBy(desc(stockMovements.id)).limit(limit + 1);
    return { rows: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].m.id : null };
  });
}

export async function listActiveReservations(actor: Actor) {
  return runAs(actor, "inventory.read", (tx) => tx.select({ r: stockReservations, sku: items.sku, name: items.name, unit: items.unit, unitName: units.name })
    .from(stockReservations).innerJoin(items, eq(items.id, stockReservations.itemId)).innerJoin(units, eq(units.id, stockReservations.unitId))
    .where(eq(stockReservations.status, "ativa")).orderBy(desc(stockReservations.createdAt)));
}

/** Unidades ativas para os formulários de estoque (quem vê estoque precisa escolher onde). */
export async function unitOptions(actor: Actor) {
  return runAs(actor, "inventory.read", (tx) => tx.select({ id: units.id, name: units.name, kind: units.kind })
    .from(units).where(isNull(units.archivedAt)).orderBy(asc(units.name)));
}

/** Itens com estoque (não kits) para os formulários. */
export async function stockItemOptions(actor: Actor) {
  return runAs(actor, "inventory.read", (tx) => tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit })
    .from(items).where(and(isNull(items.archivedAt), eq(items.stockTracked, true))).orderBy(asc(items.sku)));
}

// ------------------------------------------------------------- contagem em lote (inventário de abertura)
export const batchCountSchema = z.object({
  unitId: z.uuid("Escolha a unidade."),
  reason: reasonSchema,
  lines: z.array(z.object({ itemId: z.uuid(), counted: z.string().trim(), unitCost: costSchema })),
});

/**
 * Lança a contagem de vários itens de uma vez (tudo ou nada). Para cada item com número:
 * diferença positiva entra com o custo informado (vira o custo médio se o item não tinha); negativa sai pelo médio.
 * Linha em branco = não contado (fica como está).
 */
export async function countStockBatch(actor: Actor, input: z.input<typeof batchCountSchema>) {
  const d = parseOrThrow(batchCountSchema, input);
  const lines = d.lines.filter((l) => l.counted !== "");
  if (!lines.length) throw new DomainError("validation", "Preencha a quantidade contada de pelo menos um item.");
  return runAs(actor, "inventory.adjust", async (tx, ctx) => {
    const out: { sku: string; delta: string }[] = [];
    for (const l of lines) {
      const counted = parseQty(l.counted, { field: "counted", allowZero: true });
      const { item } = await loadItemUnit(tx, l.itemId, d.unitId);
      const [cur] = await tx.select({ onHand: stockBalances.onHand }).from(stockBalances)
        .where(and(eq(stockBalances.itemId, l.itemId), eq(stockBalances.unitId, d.unitId))).for("update");
      const [{ delta }] = await tx.execute(sql`select (${counted}::numeric - ${cur?.onHand ?? "0"}::numeric)::text as delta`) as unknown as [{ delta: string }];
      if (Number(delta) === 0) continue;
      const cost = Number(delta) > 0 ? (l.unitCost ?? item.costRef ?? null) : null;
      if (Number(delta) > 0 && cost === null && item.avgCost === null) {
        throw new DomainError("validation", `${item.sku}: informe o custo unitário (o item ainda não tem custo).`);
      }
      if (cost !== null) await costIn(tx, l.itemId, delta, cost);
      let bal;
      try { bal = await applyBalance(tx, ctx.orgId, l.itemId, d.unitId, { onHand: delta }, item.unit); }
      catch (e) { if (e instanceof DomainError) throw new DomainError(e.code, `${item.sku}: ${e.message}`); throw e; }
      await insertMovement(tx, ctx, { itemId: l.itemId, unitId: d.unitId, kind: "inventario", qty: delta, balanceAfter: bal.on_hand,
        unitCost: cost, reason: `Inventário: contado ${formatQty(counted, item.unit)}. ${d.reason}`.slice(0, 300) });
      out.push({ sku: item.sku, delta });
    }
    return out;
  });
}

/** Itens com estoque, saldo na unidade e custo sugerido, para a tela de contagem. */
export async function countSheet(actor: Actor, unitId: string) {
  return runAs(actor, "inventory.read", async (tx) => tx.select({
    id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind, avg: items.avgCost, ref: items.costRef,
    onHand: sql<string>`coalesce((select b.on_hand::text from erp.stock_balances b where b.item_id = ${items.id} and b.unit_id = ${unitId}), '0')`,
  }).from(items).where(and(isNull(items.archivedAt), eq(items.stockTracked, true))).orderBy(asc(items.kind), asc(items.sku)));
}
