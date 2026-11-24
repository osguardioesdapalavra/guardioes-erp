/**
 * Painel inicial: "como está o negócio hoje", em uma consulta por assunto.
 *
 * Inspirado no acompanhamento de metas (realizado × alvo do dia × ritmo):
 *   - o lote de pré-venda é a meta (capacidade em pedidos pagos, entre a abertura e o fechamento);
 *   - alvo de hoje = meta × dias corridos ÷ dias do lote (venda online acontece todo dia);
 *   - previsão = ritmo atual (pagos ÷ dias corridos) × dias do lote.
 * Tudo vem dos registros; nada de número de exemplo. Cada bloco só aparece para quem tem a permissão.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { parseMoney, type Cents } from "@/server/lib/money";
import { parseMicro, parseMilli, valueOf } from "@/server/lib/cost";
import { addDays, daysBetween, todayIn } from "@/server/lib/dates";
import { choosePackaging } from "@/server/modules/sales/shipping";
import { can, runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";

export type Pace = {
  target: number; done: number; totalDays: number; elapsed: number; remaining: number;
  expectedToday: number; gap: number; pacePct: number | null; goalPct: number;
  missing: number; perDay: number | null; forecast: number | null; tomorrow: number;
  status: "acima" | "no_ritmo" | "abaixo" | "nao_comecou" | "encerrado";
};

/** Ritmo de uma meta entre duas datas (inclusive), conferido no dia `today`. */
export function pace(p: { target: number; done: number; start: string; end: string; today: string }): Pace {
  const totalDays = Math.max(1, daysBetween(p.start, p.end) + 1);
  const elapsed = Math.min(totalDays, Math.max(0, daysBetween(p.start, p.today) + 1));
  const remaining = totalDays - elapsed;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const expectedToday = round1((p.target * elapsed) / totalDays);
  const missing = Math.max(0, p.target - p.done);
  // com alvo menor que 1 o percentual vira ruído (1 pedido no 1º dia = 1000%): mostra só o gap
  const pacePct = expectedToday >= 1 ? Math.round((p.done / expectedToday) * 100) : null;
  const status: Pace["status"] = elapsed === 0 ? "nao_comecou" : p.today > p.end ? "encerrado"
    : pacePct === null ? (p.done >= expectedToday ? "no_ritmo" : "abaixo")
    : pacePct >= 105 ? "acima" : pacePct >= 95 ? "no_ritmo" : "abaixo";
  return {
    target: p.target, done: p.done, totalDays, elapsed, remaining, expectedToday,
    gap: round1(p.done - expectedToday), pacePct, goalPct: p.target ? Math.round((p.done / p.target) * 100) : 0, missing,
    perDay: remaining > 0 ? round1(missing / remaining) : null,
    forecast: elapsed > 0 ? Math.round((p.done / elapsed) * totalDays) : null,
    tomorrow: Math.ceil(Math.min(p.target, (p.target * Math.min(totalDays, elapsed + 1)) / totalDays)),
    status,
  };
}

type Row = Record<string, unknown>;
const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) => (await tx.execute(q)) as unknown as T[];

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>;

export async function loadDashboard(actor: Actor) {
  return runAs(actor, null, async (tx, ctx) => {
    const tz = ctx.timezone;
    const today = todayIn(tz);
    const monthStart = `${today.slice(0, 8)}01`;
    const prevMonthStart = addDays(monthStart, -1).slice(0, 8) + "01";
    const sales = can(ctx, "sales.read");
    const [salesPart, stockPart, buyPart, prodPart, marginPart] = await Promise.all([
      sales ? salesBlock(tx, ctx, tz, today, monthStart, prevMonthStart) : Promise.resolve(null),
      can(ctx, "inventory.read") ? stockBlock(tx) : Promise.resolve(null),
      can(ctx, "purchasing.read") ? purchaseBlock(tx, monthStart) : Promise.resolve(null),
      can(ctx, "production.read") ? productionBlock(tx, monthStart) : Promise.resolve(null),
      sales && can(ctx, "costs.read") ? marginBlock(tx) : Promise.resolve(null),
    ]);
    return { today, monthStart, sales: salesPart, stock: stockPart, purchases: buyPart, production: prodPart, margin: marginPart };
  });
}

async function salesBlock(tx: Tx, ctx: TenantCtx, tz: string, today: string, monthStart: string, prevMonthStart: string) {
  const paidSt = sql`('pago','em_producao','pronto','enviado','entregue')`;
  const localDay = sql`(o.paid_at at time zone ${tz})::date`;

  // lote em andamento (ou o mais recente)
  const lots = await rows<{ id: string; name: string; capacity: number; opens_on: string | null; closes_on: string | null; closed: boolean;
    paid: number; open: number; first_paid: string | null }>(tx, sql`
    select l.id, l.name, l.capacity, l.opens_on::text, l.closes_on::text, l.closed_at is not null as closed,
      (select count(*)::int from erp.orders o where o.lot_id = l.id and o.status in ${paidSt}) as paid,
      (select count(*)::int from erp.orders o where o.lot_id = l.id and o.status = 'aberto') as open,
      (select min(${localDay})::text from erp.orders o where o.lot_id = l.id and o.paid_at is not null) as first_paid
    from erp.presale_lots l
    order by (l.closed_at is null and (l.closes_on is null or l.closes_on >= ${today}::date)) desc, l.opens_on desc nulls last, l.created_at desc
    limit 1`);
  const lot = lots[0] ?? null;

  // janela da curva: o lote, ou o mês corrente sem lote
  const start = lot?.opens_on ?? lot?.first_paid ?? monthStart;
  const end = lot?.closes_on ?? addDays(addDays(monthStart, 31).slice(0, 8) + "01", -1);
  const daily = await rows<{ d: string; n: number; v: string }>(tx, sql`
    select ${localDay}::text as d, count(*)::int as n, coalesce(sum(o.total), 0)::text as v
    from erp.orders o
    where o.paid_at is not null and o.status <> 'cancelado' and ${localDay} between ${start}::date and ${end}::date
      ${lot ? sql`and o.lot_id = ${lot.id}` : sql``}
    group by 1 order by 1`);
  const lotPace = lot ? pace({ target: lot.capacity, done: lot.paid, start, end, today }) : null;
  const itemDaily = await rows<{ d: string; name: string; qty: number }>(tx, sql`
    select ${localDay}::text as d, i.name, sum(oi.qty)::int as qty
    from erp.order_items oi join erp.orders o on o.id = oi.order_id join erp.items i on i.id = oi.item_id
    where o.paid_at is not null and o.status <> 'cancelado' and ${localDay} between ${start}::date and ${end}::date
      ${lot ? sql`and o.lot_id = ${lot.id}` : sql``}
    group by 1, 2`);

  // mês: faturamento, ticket, comparação com o mês anterior até o mesmo dia
  const dayOfMonth = Number(today.slice(8, 10));
  const prevSameDay = addDays(prevMonthStart, dayOfMonth - 1);
  const [m] = await rows<{ n: number; v: string; prev_v: string; prev_n: number; open_n: number; open_v: string; open_oldest: number | null;
    canceled_n: number; to_make: number; ready: number; shipped_n: number }>(tx, sql`
    select
      count(*) filter (where ${localDay} >= ${monthStart}::date and o.status in ${paidSt})::int as n,
      coalesce(sum(o.total) filter (where ${localDay} >= ${monthStart}::date and o.status in ${paidSt}), 0)::text as v,
      coalesce(sum(o.total) filter (where ${localDay} between ${prevMonthStart}::date and ${prevSameDay}::date and o.status in ${paidSt}), 0)::text as prev_v,
      count(*) filter (where ${localDay} between ${prevMonthStart}::date and ${prevSameDay}::date and o.status in ${paidSt})::int as prev_n,
      count(*) filter (where o.status = 'aberto')::int as open_n,
      coalesce(sum(o.total) filter (where o.status = 'aberto'), 0)::text as open_v,
      max(${today}::date - (o.created_at at time zone ${tz})::date) filter (where o.status = 'aberto') as open_oldest,
      count(*) filter (where o.status = 'cancelado' and (o.canceled_at at time zone ${tz})::date >= ${monthStart}::date)::int as canceled_n,
      count(*) filter (where o.status in ('pago','em_producao'))::int as to_make,
      count(*) filter (where o.status = 'pronto')::int as ready,
      count(*) filter (where o.status in ('enviado','entregue') and (o.shipped_at at time zone ${tz})::date >= ${monthStart}::date)::int as shipped_n
    from erp.orders o`);

  // o que mais vende (linhas de pedidos pagos do mês)
  const mix = await rows<{ name: string; qty: number; v: string }>(tx, sql`
    select i.name, sum(oi.qty)::int as qty, coalesce(sum(oi.total), 0)::text as v
    from erp.order_items oi join erp.orders o on o.id = oi.order_id join erp.items i on i.id = oi.item_id
    where o.status in ${paidSt} and ${localDay} >= ${monthStart}::date
    group by i.name order by qty desc, i.name limit 6`);
  const channels = await rows<{ channel: string; n: number; v: string }>(tx, sql`
    select o.channel::text, count(*)::int as n, coalesce(sum(o.total), 0)::text as v
    from erp.orders o where o.status in ${paidSt} and ${localDay} >= ${monthStart}::date
    group by 1 order by v desc`);
  const awaiting = await rows<{ id: string; number: number; customer_name: string; total: string; days: number }>(tx, sql`
    select o.id, o.number, o.customer_name, o.total::text, (${today}::date - (o.created_at at time zone ${tz})::date) as days
    from erp.orders o where o.status = 'aberto' order by o.created_at limit 5`);

  void ctx;
  const cents = (s: string): Cents => parseMoney(s);
  return {
    lot: lot ? { ...lot, start, end } : null, lotPace,
    curve: { start, end, daily: daily.map((d) => ({ d: d.d, n: d.n, v: cents(d.v) })) },
    weeks: weekTable({ start, end, today, target: lot?.capacity ?? null, daily, itemDaily }),
    month: {
      paid: m.n, revenue: cents(m.v), ticket: m.n ? cents(m.v) / BigInt(m.n) : 0n,
      prevRevenue: cents(m.prev_v), prevPaid: m.prev_n,
      open: m.open_n, openValue: cents(m.open_v), openOldest: m.open_oldest, canceled: m.canceled_n,
      toMake: m.to_make, ready: m.ready, shipped: m.shipped_n,
    },
    mix: mix.map((x) => ({ name: x.name, qty: x.qty, v: cents(x.v) })),
    channels: channels.map((c) => ({ channel: c.channel, n: c.n, v: cents(c.v) })),
    awaiting,
  };
}

async function stockBlock(tx: Tx) {
  const r = await rows<{ on_hand: string; avg_cost: string | null; low: boolean }>(tx, sql`
    select sum(b.on_hand)::text as on_hand, i.avg_cost::text as avg_cost,
      bool_or(i.min_stock is not null and b.on_hand - b.reserved < i.min_stock) as low
    from erp.stock_balances b join erp.items i on i.id = b.item_id
    where i.archived_at is null group by i.id, i.avg_cost`);
  let value = 0n, withoutCost = 0, low = 0;
  for (const x of r as Row[] as { on_hand: string; avg_cost: string | null; low: boolean }[]) {
    if (x.low) low++;
    if (Number(x.on_hand) <= 0) continue;
    if (x.avg_cost === null) withoutCost++;
    else value += valueOf(parseMilli(x.on_hand), parseMicro(x.avg_cost));
  }
  return { value, withoutCost, low };
}

async function purchaseBlock(tx: Tx, monthStart: string) {
  const [r] = await rows<{ drafts: number; month_v: string; month_n: number }>(tx, sql`
    select count(*) filter (where status = 'rascunho')::int as drafts,
      coalesce(sum(total) filter (where status = 'lancada' and coalesce(issued_on, posted_at::date) >= ${monthStart}::date), 0)::text as month_v,
      count(*) filter (where status = 'lancada' and coalesce(issued_on, posted_at::date) >= ${monthStart}::date)::int as month_n
    from erp.purchases`);
  return { drafts: r.drafts, monthSpent: parseMoney(r.month_v), monthCount: r.month_n };
}

/**
 * Ritmo semana a semana (como o "pace dia a dia", agrupado em semanas porque o lote dura mais de um mês):
 * por produto, quanto vendeu em cada semana; no total, o acumulado × o alvo acumulado até o fim da semana.
 * Semanas que ainda não chegaram mostram quanto o acumulado precisa ter.
 */
export function weekTable(p: { start: string; end: string; today: string; target: number | null;
  daily: { d: string; n: number }[]; itemDaily: { d: string; name: string; qty: number }[] }) {
  const total = Math.max(1, daysBetween(p.start, p.end) + 1);
  const weeks: { from: string; to: string; past: boolean; current: boolean; done: number; acc: number; target: number | null }[] = [];
  let acc = 0;
  for (let i = 0; i < total; i += 7) {
    const from = addDays(p.start, i), to = addDays(p.start, Math.min(total - 1, i + 6));
    const done = p.daily.filter((x) => x.d >= from && x.d <= to).reduce((a, x) => a + x.n, 0);
    acc += done;
    const daysToEnd = Math.min(total, i + 7);
    weeks.push({ from, to, past: to < p.today, current: from <= p.today && p.today <= to, done, acc,
      target: p.target === null ? null : Math.ceil((p.target * daysToEnd) / total) });
  }
  const names = [...new Set(p.itemDaily.map((x) => x.name))];
  const items = names.map((name) => {
    const cells = weeks.map((w) => p.itemDaily.filter((x) => x.name === name && x.d >= w.from && x.d <= w.to).reduce((a, x) => a + x.qty, 0));
    return { name, cells, total: cells.reduce((a, b) => a + b, 0) };
  }).sort((a, b) => b.total - a.total).slice(0, 6);
  return { weeks, items };
}

/** Produção do mês (bandejas e embalagem) e pacotes prontos no estoque. */
async function productionBlock(tx: Tx, monthStart: string) {
  const [m] = await rows<{ planned: number; good: number; hours: string; grams: string; cost: string; trays: number; packed: number; pack_cost: string;
    packs_free: string }>(tx, sql`
    select coalesce(sum(planned), 0)::int as planned, coalesce(sum(good), 0)::int as good,
      coalesce(sum(hours), 0)::text as hours, coalesce(sum(grams), 0)::text as grams, coalesce(sum(total_cost), 0)::text as cost,
      count(*)::int as trays,
      (select coalesce(sum(qty), 0)::int from erp.pack_jobs where status = 'lancado' and packed_on >= ${monthStart}::date) as packed,
      (select coalesce(sum(total_cost), 0)::text from erp.pack_jobs where status = 'lancado' and packed_on >= ${monthStart}::date) as pack_cost,
      (select coalesce(sum(b.on_hand - b.reserved), 0)::text from erp.stock_balances b join erp.items i on i.id = b.item_id
        where i.archived_at is null and exists (select 1 from erp.pack_jobs pj where pj.output_item_id = i.id)) as packs_free
    from erp.print_jobs where status = 'lancado' and purpose = 'producao' and printed_on >= ${monthStart}::date`);
  const cost = parseMoney(m.cost), packCost = parseMoney(m.pack_cost);
  return {
    trays: m.trays, planned: m.planned, good: m.good, hours: Number(m.hours), grams: Number(m.grams),
    failPct: m.planned ? Math.round(((m.planned - m.good) / m.planned) * 1000) / 10 : null,
    cost, perGood: m.good ? cost / BigInt(m.good) : null,
    packed: m.packed, perPack: m.packed ? packCost / BigInt(m.packed) : null, packsFree: Number(m.packs_free),
  };
}

/**
 * Margem bruta por produto vendável (kits, pacotes, livros, jogos…): preço − custo dos componentes (custo médio; item sem médio usa a própria composição).
 * Ainda SEM taxas de pagamento, frete, embalagem de envio e impostos (Etapa 4). Kit com componente sem custo
 * aparece com o que falta, nunca com um número inventado.
 */
async function marginBlock(tx: Tx) {
  const its = await rows<{ id: string; sku: string; name: string; kind: string; price: string | null; avg_cost: string | null; cost_ref: string | null;
    sellable: boolean }>(tx, sql`
    select id, sku, name, kind::text, price::text, avg_cost::text, cost_ref::text, sellable from erp.items where archived_at is null`);
  const comps = await rows<{ parent_id: string; component_id: string; qty: string }>(tx, sql`
    select parent_id, component_id, qty::text from erp.item_components`);
  const byId = new Map(its.map((i) => [i.id, i]));
  const children = new Map<string, { id: string; qty: number }[]>();
  for (const c of comps) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), { id: c.component_id, qty: Number(c.qty) }]);
  // Guardião: o pacote leva 1 boneco escolhido na embalagem (não está na composição) → custo médio dos bonecos já impressos
  const figures = its.filter((i) => i.kind === "produto" && !children.has(i.id) && i.avg_cost !== null);
  const figureCost = figures.length ? figures.reduce((a, f) => a + Number(f.avg_cost), 0) / figures.length : null;
  type C = { cost: number; missing: string[]; estimated: boolean };
  const memo = new Map<string, C>();
  const costOf = (id: string, depth = 0): C => {
    if (memo.has(id)) return memo.get(id)!;
    const it = byId.get(id)!;
    let r: C;
    if (it.avg_cost !== null) r = { cost: Number(it.avg_cost), missing: [], estimated: false };
    else if (children.has(id) && depth < 6) {
      r = { cost: 0, missing: [], estimated: false };
      for (const ch of children.get(id)!) { const c = costOf(ch.id, depth + 1); r.cost += c.cost * ch.qty; r.missing.push(...c.missing); r.estimated ||= c.estimated; }
      const hasFigure = children.get(id)!.some((ch) => byId.get(ch.id)?.kind === "produto");
      if (it.kind === "produto" && !hasFigure) {          // pacote surpresa: soma 1 boneco
        if (figureCost === null) r.missing.push("custo do Guardião (aponte uma bandeja)"); else r.cost += figureCost;
      }
    } else if (it.cost_ref !== null && Number(it.cost_ref) > 0) r = { cost: Number(it.cost_ref), missing: [], estimated: true };
    else r = { cost: 0, missing: [it.sku], estimated: false };
    memo.set(id, r);
    return r;
  };
  // todo produto à venda: kits e pacotes (pela composição), livros e jogos de revenda (pelo custo médio da compra)
  const sellable = its.filter((i) => i.sellable && i.price && Number(i.price) > 0);
  const ship = await rows<{ envelope_item_id: string | null; box_item_id: string | null; envelope_max_items: number }>(tx, sql`
    select envelope_item_id, box_item_id, envelope_max_items from erp.shipping_settings limit 1`);
  const shipping = ship[0] ? { envelopeItemId: ship[0].envelope_item_id, boxItemId: ship[0].box_item_id, envelopeMaxItems: ship[0].envelope_max_items } : null;
  return sellable.map((k) => {
    const base = costOf(k.id);
    const c = { ...base, missing: [...base.missing] };
    // vendido sozinho, o pedido leva uma embalagem de envio (envelope até N itens, caixa acima)
    const pack = shipping ? choosePackaging(shipping, (children.get(k.id) ?? [{ id: k.id, qty: 1 }]).map((ch) => ({ itemId: ch.id, qty: String(ch.qty) }))) : null;
    if (pack && byId.has(pack)) { const pc = costOf(pack); c.cost += pc.cost; c.missing.push(...pc.missing); c.estimated ||= pc.estimated; }
    const price = Number(k.price);
    const cost = Math.round(c.cost * 100) / 100;
    const ok = !c.missing.length;
    return { sku: k.sku, name: k.name, price: parseMoney(k.price!), cost: ok ? parseMoney(cost.toFixed(2)) : null,
      margin: ok ? parseMoney((price - cost).toFixed(2)) : null,
      marginPct: ok && price ? Math.round(((price - cost) / price) * 1000) / 10 : null,
      estimated: c.estimated, missing: [...new Set(c.missing)] };
  }).sort((a, b) => Number(a.price - b.price)).slice(0, 10);
}

