/**
 * Envios do dia (fila única de todos os canais): separar em lote → lista de separação → enviar em lote → entregue.
 *
 * Pensado para ~50 pedidos/dia: o Daniel marca vários de uma vez; cada pedido avança na sua própria transação
 * (um pedido com falta de estoque não trava os outros) e o resultado diz quem foi e quem ficou, e por quê.
 * "Dá para separar" é calculado na ordem da fila (quem pagou primeiro tem prioridade no estoque livre).
 */
import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { items, orderItems, orders, presaleLots, units } from "@/server/db/schema";
import { isDomainError } from "@/server/lib/errors";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { formatOrderNumber } from "./format";
import { advanceOrder, expandToStock } from "./orders";
import { choosePackaging, shippingTx } from "./shipping";

/** milésimos inteiros (aceita sinal) */
const toMilli = (s: string) => BigInt(Math.round(Number(s) * 1000));

type Row = typeof orders.$inferSelect & { lotName: string | null; lotShipsOn: string | null; unitName: string };

export async function dispatchQueue(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const rows = await tx.select({ o: orders, lotName: presaleLots.name, lotShipsOn: presaleLots.shipsOn, unitName: units.name })
      .from(orders).leftJoin(presaleLots, eq(presaleLots.id, orders.lotId)).innerJoin(units, eq(units.id, orders.unitId))
      .where(inArray(orders.status, ["pago", "em_producao", "pronto", "enviado"]))
      .orderBy(asc(orders.paidAt), asc(orders.number));
    const list: Row[] = rows.map((r) => ({ ...r.o, lotName: r.lotName, lotShipsOn: r.lotShipsOn, unitName: r.unitName }));
    const ids = list.map((o) => o.id);
    const lines = ids.length ? await tx.select({ orderId: orderItems.orderId, itemId: orderItems.itemId, qty: orderItems.qty, sku: items.sku, name: items.name })
      .from(orderItems).innerJoin(items, eq(items.id, orderItems.itemId)).where(inArray(orderItems.orderId, ids)) : [];
    const ship = await shippingTx(tx, ctx.orgId);

    // estoque livre por unidade, consumido na ordem da fila
    const free = new Map<string, bigint>();
    const bal = await tx.execute(sql`select item_id, unit_id, (on_hand - reserved)::text as free from erp.stock_balances`) as unknown as
      { item_id: string; unit_id: string; free: string }[];
    for (const b of bal) free.set(`${b.unit_id}:${b.item_id}`, toMilli(Number(b.free).toFixed(3)));
    // pronta entrega já reservou ao criar: está separável sem consumir de novo o estoque livre
    const reserved = new Set((ids.length ? await tx.execute(sql`
      select distinct ref_id::text as id from erp.stock_reservations
       where ref_type = 'pedido' and status = 'ativa' and ref_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`) as unknown as { id: string }[] : [])
      .map((r) => r.id));
    const skuOf = new Map<string, string>();
    const toPick = [];
    for (const o of list.filter((x) => x.status === "pago" || x.status === "em_producao")) {
      const ls = lines.filter((l) => l.orderId === o.id);
      if (reserved.has(o.id)) { toPick.push({ o, lines: ls, ready: true, problem: null }); continue; }
      let needs: { itemId: string; qty: string }[] = [];
      let problem: string | null = null;
      let pack: string | null = null;
      try {
        needs = await expandToStock(tx, ls.map((l) => ({ itemId: l.itemId, qty: l.qty })));
        pack = choosePackaging(ship, needs);
      } catch (e) { problem = isDomainError(e) ? e.message : "Composição inválida."; }
      // embalagem em falta não bloqueia: só consome do livre quando houver
      if (pack && !needs.some((n) => n.itemId === pack) && (free.get(`${o.unitId}:${pack}`) ?? 0n) >= 1000n) needs.push({ itemId: pack, qty: "1.000" });
      const short: string[] = [];
      for (const n of needs) {
        const k = `${o.unitId}:${n.itemId}`;
        if ((free.get(k) ?? 0n) < toMilli(n.qty)) short.push(n.itemId);
      }
      if (!problem && !short.length) for (const n of needs) { const k = `${o.unitId}:${n.itemId}`; free.set(k, (free.get(k) ?? 0n) - toMilli(n.qty)); }
      if (short.length) {
        const miss = short.filter((i) => !skuOf.has(i));
        if (miss.length) for (const r of await tx.select({ id: items.id, sku: items.sku }).from(items).where(inArray(items.id, miss))) skuOf.set(r.id, r.sku);
      }
      toPick.push({ o, lines: ls, ready: !problem && !short.length, problem: problem ?? (short.length ? `Falta: ${short.map((i) => skuOf.get(i)).join(", ")}` : null) });
    }
    const withLines = (st: string) => list.filter((x) => x.status === st).map((o) => ({ o, lines: lines.filter((l) => l.orderId === o.id) }));
    return { toPick, picked: withLines("pronto"), shipped: withLines("enviado") };
  });
}

/** Lista de separação dos pedidos separados (o que pegar na prateleira, somado) + etiquetas por pedido. */
export async function pickList(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ o: orders }).from(orders).where(eq(orders.status, "pronto")).orderBy(asc(orders.number));
    const ids = rows.map((r) => r.o.id);
    if (!ids.length) return { orders: [], totals: [] };
    const res = await tx.execute(sql`
      select i.sku, i.name, i.unit::text as unit, sum(r.qty)::text as qty from erp.stock_reservations r join erp.items i on i.id = r.item_id
       where r.ref_type = 'pedido' and r.status = 'ativa' and r.ref_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
       group by i.sku, i.name, i.unit order by i.sku`) as unknown as { sku: string; name: string; unit: string; qty: string }[];
    const lines = await tx.select({ orderId: orderItems.orderId, qty: orderItems.qty, sku: items.sku, name: items.name })
      .from(orderItems).innerJoin(items, eq(items.id, orderItems.itemId)).where(inArray(orderItems.orderId, ids));
    return { orders: rows.map((r) => ({ o: r.o, lines: lines.filter((l) => l.orderId === r.o.id) })), totals: res };
  });
}

type BulkResult = { ok: string[]; failed: { number: string; reason: string }[] };

async function bulk(actor: Actor, ids: string[], fn: (id: string) => Promise<{ number: number }>): Promise<BulkResult> {
  const out: BulkResult = { ok: [], failed: [] };
  const nums = await runAs(actor, "sales.read", (tx) => tx.select({ id: orders.id, number: orders.number }).from(orders).where(inArray(orders.id, ids)));
  for (const id of ids) {
    const n = formatOrderNumber(nums.find((x) => x.id === id)?.number ?? 0);
    try { await fn(id); out.ok.push(n); }
    catch (e) { if (!isDomainError(e)) throw e; out.failed.push({ number: n, reason: e.message }); }
  }
  return out;
}

const idsSchema = z.array(z.uuid()).min(1, "Marque pelo menos um pedido.").max(500);

export async function pickOrders(actor: Actor, ids: string[]) {
  return bulk(actor, parseOrThrow(idsSchema, ids), (id) => advanceOrder(actor, id, "pronto", { note: "Separado na fila de envios." }));
}

export const shipRowsSchema = z.array(z.object({ id: z.uuid(), tracking: z.string().trim().max(60).optional() })).min(1, "Marque pelo menos um pedido.").max(500);
export async function shipOrders(actor: Actor, rows: z.input<typeof shipRowsSchema>) {
  const d = parseOrThrow(shipRowsSchema, rows);
  return bulk(actor, d.map((r) => r.id), (id) => advanceOrder(actor, id, "enviado", { trackingCode: d.find((r) => r.id === id)?.tracking || undefined }));
}

export async function deliverOrders(actor: Actor, ids: string[]) {
  return bulk(actor, parseOrThrow(idsSchema, ids), (id) => advanceOrder(actor, id, "entregue"));
}
