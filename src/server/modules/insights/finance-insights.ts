/**
 * Gráficos do financeiro: os números que ajudam a decidir.
 *
 *   - Caixa projetado: saldo de hoje + o que vai entrar − o que vai sair, semana a semana.
 *     Atrasados entram na 1ª semana (ainda precisam ser pagos/recebidos). Mostra quando o caixa fica negativo.
 *   - Saldo dia a dia (histórico): saldo inicial das contas + tudo que foi baixado até cada dia.
 *   - Entradas × saídas por mês (realizado, pela data do dinheiro) e o resultado de cada mês.
 *   - Para onde vai o dinheiro: despesas do mês por categoria (pago no mês + em aberto que vence no mês) × mês anterior.
 *   - Quanto os canais cobram: venda bruta, tarifa e líquido por canal, no mês.
 *   - Vencimentos: a receber e a pagar em aberto por faixa (vencido, 7 dias, 30 dias, depois).
 *
 * Transferências entre contas ficam fora de tudo, menos do saldo. Valor que conta:
 * a receber = bruto − tarifa; a pagar = valor + juros.
 */
import { saleDay } from "@/server/modules/commercial/metrics";
import { inArray, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { items } from "@/server/db/schema";
import { openInvoicesTx } from "@/server/modules/finance/cards";
import { parseMicro } from "@/server/lib/cost";
import { expandToStock } from "@/server/modules/sales/orders";
import { addDays, daysBetween, todayIn } from "@/server/lib/dates";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { runAs, type Actor } from "@/server/modules/access/context";
import { syncFromOperations } from "@/server/modules/finance/finance";
import { couponLabel } from "@/server/modules/marketing/partners";

const VAL = sql`case when e.direction = 'receber' then e.amount - e.fee else e.amount + e.fee end`;
const SIGNED = sql`case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end`;

const monthStart = (m: string) => `${m}-01`;
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthEnd = (m: string) => addDays(monthStart(shiftMonth(m, 1)), -1);

export type CashWeek = { from: string; to: string; inflow: Cents; outflow: Cents; balance: Cents; late?: { inflow: Cents; outflow: Cents } };

export async function financeInsights(actor: Actor, opts: { weeks?: number; months?: number; historyDays?: number; month?: string } = {}) {
  const weeks = Math.min(26, Math.max(4, opts.weeks ?? 8));
  const months = Math.min(12, Math.max(3, opts.months ?? 6));
  const historyDays = Math.min(365, Math.max(30, opts.historyDays ?? 90));
  return runAs(actor, "finance.read", async (tx, ctx) => {
    await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : today.slice(0, 7);

    // ---------------- saldo de hoje
    const [{ opening, moved }] = await tx.execute(sql`
      select (select coalesce(sum(opening_balance), 0) from erp.fin_accounts where archived_at is null and kind <> 'cartao')::text as opening,
             (select coalesce(sum(${SIGNED}), 0) from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
               where a.archived_at is null and a.kind <> 'cartao' and e.status = 'liquidado' and e.settled_on <= ${today}::date)::text as moved`) as unknown as [{ opening: string; moved: string }];
    const cashNow = parseMoney(opening) + parseMoney(moved);

    // ---------------- caixa projetado (semanas a partir de hoje)
    const horizon = addDays(today, weeks * 7 - 1);
    const open = await tx.execute(sql`
      select e.direction::text as direction, e.due_on::text as due_on, (${VAL})::text as v
        from erp.fin_entries e
       where e.status = 'aberto' and e.transfer_id is null and e.due_on <= ${horizon}::date`) as unknown as { direction: "receber" | "pagar"; due_on: string; v: string }[];
    // fatura de cartão: o dinheiro sai da conta no vencimento da fatura (o saldo do cartão não é caixa)
    for (const f of await openInvoicesTx(tx)) if (f.dueOn <= horizon) open.push({ direction: "pagar", due_on: f.dueOn, v: toDecimalString(f.open) });
    const cash: CashWeek[] = [];
    let bal = cashNow;
    for (let i = 0; i < weeks; i++) {
      const from = addDays(today, i * 7), to = addDays(from, 6);
      const inRange = open.filter((r) => (i === 0 ? r.due_on <= to : r.due_on >= from && r.due_on <= to));
      const late = i === 0 ? open.filter((r) => r.due_on < today) : [];
      const sum = (rs: typeof open, d: "receber" | "pagar") => rs.filter((r) => r.direction === d).reduce((a, r) => a + parseMoney(r.v), 0n);
      const inflow = sum(inRange, "receber"), outflow = sum(inRange, "pagar");
      bal = bal + inflow - outflow;
      cash.push({ from, to, inflow, outflow, balance: bal, ...(i === 0 ? { late: { inflow: sum(late, "receber"), outflow: sum(late, "pagar") } } : {}) });
    }
    const lowest = cash.reduce((a, w) => (w.balance < a.balance ? w : a), cash[0]);
    const firstNegative = cash.find((w) => w.balance < 0n) ?? null;

    // ---------------- saldo dia a dia (histórico)
    const hStart = addDays(today, -(historyDays - 1));
    const [{ before }] = await tx.execute(sql`
      select coalesce(sum(${SIGNED}), 0)::text as before from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
       where a.archived_at is null and a.kind <> 'cartao' and e.status = 'liquidado' and e.settled_on < ${hStart}::date`) as unknown as [{ before: string }];
    const daily = await tx.execute(sql`
      select e.settled_on::text as d, sum(${SIGNED})::text as v from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
       where a.archived_at is null and a.kind <> 'cartao' and e.status = 'liquidado' and e.settled_on between ${hStart}::date and ${today}::date
       group by 1`) as unknown as { d: string; v: string }[];
    const byDay = new Map(daily.map((r) => [r.d, parseMoney(r.v)]));
    let run = parseMoney(opening) + parseMoney(before);
    const history = Array.from({ length: daysBetween(hStart, today) + 1 }, (_, i) => {
      const d = addDays(hStart, i);
      run += byDay.get(d) ?? 0n;
      return { d, balance: run };
    });

    // ---------------- entradas × saídas por mês (realizado) + previsto no mês corrente
    const mFirst = shiftMonth(today.slice(0, 7), -(months - 1));
    const realized = await tx.execute(sql`
      select to_char(e.settled_on, 'YYYY-MM') as m,
             coalesce(sum(${VAL}) filter (where e.direction = 'receber'), 0)::text as inflow,
             coalesce(sum(${VAL}) filter (where e.direction = 'pagar'), 0)::text as outflow
        from erp.fin_entries e
       where e.status = 'liquidado' and e.transfer_id is null and e.settled_on >= ${monthStart(mFirst)}::date and e.settled_on <= ${today}::date
       group by 1`) as unknown as { m: string; inflow: string; outflow: string }[];
    const thisMonth = today.slice(0, 7);
    const [pend] = await tx.execute(sql`
      select coalesce(sum(${VAL}) filter (where e.direction = 'receber'), 0)::text as inflow,
             coalesce(sum(${VAL}) filter (where e.direction = 'pagar'), 0)::text as outflow
        from erp.fin_entries e
       where e.status = 'aberto' and e.transfer_id is null and e.due_on <= ${monthEnd(thisMonth)}::date`) as unknown as [{ inflow: string; outflow: string }];
    // (inclui os atrasados: ainda vão entrar/sair, e o saldo previsto do fim do mês tem de bater com o caixa projetado)
    const monthly = Array.from({ length: months }, (_, i) => {
      const m = shiftMonth(mFirst, i);
      const r = realized.find((x) => x.m === m);
      const inflow = parseMoney(r?.inflow ?? "0"), outflow = parseMoney(r?.outflow ?? "0");
      return { m, inflow, outflow, result: inflow - outflow,
        ...(m === thisMonth ? { pendingIn: parseMoney(pend.inflow), pendingOut: parseMoney(pend.outflow) } : {}) };
    });

    // ---------------- despesas por categoria (mês escolhido × anterior)
    const prev = shiftMonth(month, -1);
    const inMonth = (m: string) => sql`((e.status = 'liquidado' and e.settled_on between ${monthStart(m)}::date and ${monthEnd(m)}::date)
      or (e.status = 'aberto' and e.due_on between ${monthStart(m)}::date and ${monthEnd(m)}::date))`;
    const cats = await tx.execute(sql`
      select e.category,
             coalesce(sum(${VAL}) filter (where ${inMonth(month)}), 0)::text as cur,
             coalesce(sum(${VAL}) filter (where ${inMonth(month)} and e.status = 'liquidado'), 0)::text as paid,
             coalesce(sum(${VAL}) filter (where ${inMonth(prev)}), 0)::text as prev
        from erp.fin_entries e
       where e.direction = 'pagar' and e.status <> 'cancelado' and e.transfer_id is null
       group by 1`) as unknown as { category: string; cur: string; paid: string; prev: string }[];
    const expenses = cats.map((c) => ({ category: c.category, value: parseMoney(c.cur), paid: parseMoney(c.paid), prev: parseMoney(c.prev) }))
      .filter((c) => c.value > 0n || c.prev > 0n).sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
    const [inc] = await tx.execute(sql`
      select coalesce(sum(${VAL}) filter (where ${inMonth(month)}), 0)::text as cur,
             coalesce(sum(${VAL}) filter (where ${inMonth(prev)}), 0)::text as prev
        from erp.fin_entries e where e.direction = 'receber' and e.status <> 'cancelado' and e.transfer_id is null`) as unknown as [{ cur: string; prev: string }];

    // ---------------- quanto cada canal cobra (vendas do mês)
    const ch = await tx.execute(sql`
      select coalesce(o.channel::text, 'sem_pedido') as channel, count(*)::int as n,
             sum(e.amount)::text as gross, sum(e.fee)::text as fee
        from erp.fin_entries e left join erp.orders o on o.id = e.order_id
       where e.direction = 'receber' and e.status <> 'cancelado' and e.transfer_id is null and e.order_id is not null and ${inMonth(month)}
       group by 1 order by sum(e.amount) desc`) as unknown as { channel: string; n: number; gross: string; fee: string }[];
    const channels = ch.map((c) => {
      const gross = parseMoney(c.gross), fee = parseMoney(c.fee);
      return { channel: c.channel, n: c.n, gross, fee, net: gross - fee, feePct: gross ? Number((fee * 1000n) / gross) / 10 : 0 };
    });

    // ---------------- vencimentos em aberto por faixa
    const aging = await tx.execute(sql`
      select e.direction::text as direction,
             coalesce(sum(${VAL}) filter (where e.due_on < ${addDays(today, -30)}::date), 0)::text as late30,
             coalesce(sum(${VAL}) filter (where e.due_on >= ${addDays(today, -30)}::date and e.due_on < ${today}::date), 0)::text as late,
             coalesce(sum(${VAL}) filter (where e.due_on between ${today}::date and ${addDays(today, 7)}::date), 0)::text as d7,
             coalesce(sum(${VAL}) filter (where e.due_on between ${addDays(today, 8)}::date and ${addDays(today, 30)}::date), 0)::text as d30,
             coalesce(sum(${VAL}) filter (where e.due_on > ${addDays(today, 30)}::date), 0)::text as later
        from erp.fin_entries e where e.status = 'aberto' and e.transfer_id is null group by 1`) as unknown as
      { direction: "receber" | "pagar"; late30: string; late: string; d7: string; d30: string; later: string }[];
    const agingOf = (d: "receber" | "pagar") => {
      const r = aging.find((x) => x.direction === d);
      const g = (k: "late30" | "late" | "d7" | "d30" | "later") => parseMoney(r?.[k] ?? "0");
      return { late30: g("late30"), late: g("late"), d7: g("d7"), d30: g("d30"), later: g("later") };
    };

    const cur = monthly.at(-1)!;
    return {
      today, month, cashNow, cash, lowest, firstNegative, history, monthly,
      expenses, income: { cur: parseMoney(inc.cur), prev: parseMoney(inc.prev) },
      expenseTotal: expenses.reduce((a, e) => a + e.value, 0n), expensePrev: expenses.reduce((a, e) => a + e.prev, 0n),
      channels, aging: { receber: agingOf("receber"), pagar: agingOf("pagar") },
      monthNow: { inflow: cur.inflow, outflow: cur.outflow, result: cur.result, pendingIn: cur.pendingIn ?? 0n, pendingOut: cur.pendingOut ?? 0n },
    };
  });
}

// ============================================================ resultado do mês (DRE gerencial)

/** Para onde cada categoria de "a pagar" vai no resultado. "Compras de material" e lançamentos de compra viram estoque (entram no custo do vendido). */
export const RESULT_GROUP: Record<string, "deducao" | "variavel" | "fixa" | "investimento" | "retirada" | "estoque"> = {
  "Tarifas de venda": "deducao", "Impostos": "deducao",
  "Embalagem": "variavel", "Frete e envio": "variavel", "Frete de entrega (etiquetas)": "variavel", "Comissões de Embaixadores": "variavel",
  "Equipamentos": "investimento", "Retirada do sócio": "retirada",
  "Compras de material": "estoque",
};
const groupOf = (cat: string) => RESULT_GROUP[cat] ?? "fixa";

export async function monthResultTx(tx: Tx, tz: string, month: string) {
  const start = monthStart(month), end = monthEnd(month);
  // 30/12/2026 (pedido do Daniel): a venda conta no mês em que aconteceu, não quando foi paga — o mesmo critério do Comercial.
  // Site e balcão: quando pagou (é quando a venda fecha). Faturada (a prazo): no dia do pedido. Consignado: só no acerto.
  const inMonth = sql`o.modality in ('venda', 'faturada') and ${saleDay(tz)} between ${start}::date and ${end}::date`;
  const [s] = await tx.execute(sql`
    select count(*)::int as n, coalesce(sum(o.total), 0)::text as gross,
           coalesce(sum(o.discount), 0)::text as disc,
           coalesce(sum(case when (o.price_detail->'cupom'->>'descFrete') ~ '^[0-9]+(\.[0-9]+)?$' then (o.price_detail->'cupom'->>'descFrete')::numeric else 0 end), 0)::text as dfrete,
           coalesce((select sum(e.fee) from erp.fin_entries e where e.order_id = any(array_agg(o.id)) and e.status <> 'cancelado'), 0)::text as fees
      from erp.orders o where o.status <> 'cancelado' and ${inMonth}`) as unknown as [{ n: number; gross: string; disc: string; dfrete: string; fees: string }];
  // custo do que foi vendido: itens dos pedidos abertos até o estoque × custo médio atual
  const lines = await tx.execute(sql`
    select oi.item_id as "itemId", sum(oi.qty)::int as qty from erp.order_items oi join erp.orders o on o.id = oi.order_id
     where o.status <> 'cancelado' and ${inMonth} group by 1`) as unknown as { itemId: string; qty: number }[];
  let cogs = 0n;
  let packs = 0;
  if (lines.length) {
    const need = await expandToStock(tx, lines);
    const costs = await tx.select({ id: items.id, avg: items.avgCost, comps: sql<number>`(select count(*)::int from erp.item_components c where c.parent_id = items.id)` })
      .from(items).where(inArray(items.id, need.map((n) => n.itemId)));
    for (const n of need) {
      const c = costs.find((x) => x.id === n.itemId);
      if (c?.comps) packs += Number(n.qty);
      cogs += (parseMicro(c?.avg ?? "0") * BigInt(Math.round(Number(n.qty) * 1000))) / 1_000_000_0n;   // micro × milli → centavos
    }
  }
  const cats = await tx.execute(sql`
    select e.direction::text as direction, e.category, coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else e.amount + e.fee end), 0)::text as v
      from erp.fin_entries e
     where e.status <> 'cancelado' and e.transfer_id is null and e.order_id is null and e.purchase_id is null
       and e.due_on between ${start}::date and ${end}::date
     group by 1, 2`) as unknown as { direction: "receber" | "pagar"; category: string; v: string }[];
  // as despesas uma a uma (para abrir o cartão "Despesas fixas" e ver onde cada uma está)
  const payRows = (await tx.execute(sql`
    select e.id, e.description, e.category, e.counterparty, e.due_on::text as due, e.status::text as status,
           (e.amount + e.fee)::text as v, a.name as account, a.kind::text as account_kind, e.card_due_on::text as card_due
      from erp.fin_entries e left join erp.fin_accounts a on a.id = e.account_id
     where e.status <> 'cancelado' and e.transfer_id is null and e.order_id is null and e.purchase_id is null
       and e.direction = 'pagar' and e.due_on between ${start}::date and ${end}::date
     order by e.due_on, e.created_at`)) as unknown as { id: string; description: string; category: string; counterparty: string | null; due: string;
       status: string; v: string; account: string | null; account_kind: string | null; card_due: string | null }[];
  const [{ tests, losses }] = await tx.execute(sql`
    select coalesce(sum(total_cost) filter (where purpose = 'teste'), 0)::text as tests,
           coalesce(sum(total_cost) filter (where purpose = 'producao' and good = 0), 0)::text as losses
      from erp.print_jobs
     where status = 'lancado' and printed_on between ${start}::date and ${end}::date`) as unknown as [{ tests: string; losses: string }];
  // ---- vendido × recebido × a receber (o mês numa olhada)
  const today = todayIn(tz);
  const [cash] = await tx.execute(sql`
    with v as (
      select o.id, o.total, o.modality, o.invoice_number,
             coalesce((select sum(e.amount - e.fee) from erp.fin_entries e where e.order_id = o.id and e.direction = 'receber' and e.status = 'liquidado'), 0) as recv,
             coalesce((select sum(e.amount) from erp.fin_entries e where e.order_id = o.id and e.direction = 'receber' and e.status = 'aberto' and e.due_on >= ${today}::date), 0) as due,
             coalesce((select sum(e.amount) from erp.fin_entries e where e.order_id = o.id and e.direction = 'receber' and e.status = 'aberto' and e.due_on < ${today}::date), 0) as late,
             (select count(*) from erp.fin_entries e where e.order_id = o.id and e.direction = 'receber' and e.status <> 'cancelado') as entries
        from erp.orders o where o.status <> 'cancelado' and ${inMonth})
    select coalesce(sum(due), 0)::text as due, coalesce(sum(late), 0)::text as late,
           coalesce(sum(case when entries = 0 and paid is null then total else 0 end), 0)::text as unbilled,
           count(*) filter (where entries = 0 and paid is null)::int as unbilled_n,
           count(*) filter (where late > 0)::int as late_n,
           (select coalesce(sum(e.amount - e.fee), 0) from erp.fin_entries e
             where e.direction = 'receber' and e.status = 'liquidado' and e.transfer_id is null and e.category is distinct from 'Aporte do sócio'
               and e.settled_on between ${start}::date and ${end}::date)::text as received_all,
           (select coalesce(sum(e.amount - e.fee), 0) from erp.fin_entries e
             where e.direction = 'receber' and e.status = 'aberto' and e.transfer_id is null and e.due_on < ${today}::date)::text as late_all
      from (select v.*, (select o.paid_at from erp.orders o where o.id = v.id) as paid from v) v`) as unknown as
      [{ due: string; late: string; unbilled: string; unbilled_n: number; late_n: number; received_all: string; late_all: string }];
  const pay = cats.filter((c) => c.direction === "pagar").map((c) => ({ category: c.category, v: parseMoney(c.v), group: groupOf(c.category) }));
  const rec = cats.filter((c) => c.direction === "receber");
  const sum = (g: string) => pay.filter((p) => p.group === g).reduce((a, p) => a + p.v, 0n);
  const byCat = (g: string) => pay.filter((p) => p.group === g && p.v > 0n).sort((a, b) => (b.v > a.v ? 1 : -1)).map((p) => ({ category: p.category, v: p.v }));
  // 08/12/2026: as vendas entram pelo preço cheio; o desconto no produto (cupons e descontos do pedido) vira dedução
  // e o desconto no frete dado por cupom vira despesa variável ("frete subsidiado"). O resultado não muda.
  const received = parseMoney(s.gross), disc = parseMoney(s.disc), dfrete = parseMoney(s.dfrete);
  const gross = received + disc + dfrete, fees = parseMoney(s.fees);
  const otherIncome = rec.filter((r) => r.category !== "Aporte do sócio").reduce((a, r) => a + parseMoney(r.v), 0n);
  const contributions = rec.filter((r) => r.category === "Aporte do sócio").reduce((a, r) => a + parseMoney(r.v), 0n);
  const testCost = parseMoney(tests);
  // bandeja de produção que falhou inteira não vira estoque: o filamento e a máquina perdidos entram aqui
  const lossCost = parseMoney(losses);
  const deductions = fees + sum("deducao") + disc;
  const net = gross + otherIncome - deductions;
  const variable = sum("variavel") + dfrete;
  const contribution = net - cogs - variable;
  const fixed = sum("fixa") + testCost + lossCost;
  const result = contribution - fixed;
  const revenue = gross + otherIncome;
  const mcPct = revenue > 0n ? Number(contribution * 10000n / revenue) / 100 : null;
  const breakEven = mcPct && mcPct > 0 ? (fixed * 10000n) / BigInt(Math.round(mcPct * 100)) : null;   // receita que cobre as fixas
  return {
    month, orders: s.n, packs, gross, received, discounts: disc, freightSubsidy: dfrete, otherIncome, fees,
    deductionsOther: [...(disc > 0n ? [{ category: "Descontos e cupons (no produto)", v: disc }] : []), ...byCat("deducao")], deductions, net, cogs,
    variable, variableCats: [...(dfrete > 0n ? [{ category: "Frete subsidiado por cupom", v: dfrete }] : []), ...byCat("variavel")], contribution, mcPct, fixed, fixedCats: [...byCat("fixa"), ...(testCost > 0n ? [{ category: "Testes e protótipos (filamento e máquina)", v: testCost }] : []),
      ...(lossCost > 0n ? [{ category: "Perdas de produção (bandejas que falharam)", v: lossCost }] : [])],
    fixedEntries: payRows.filter((e) => groupOf(e.category) === "fixa").map((e) => ({ ...e, v: parseMoney(e.v) })),
    testCost, lossCost,
    result, breakEven, avgTicket: s.n ? received / BigInt(s.n) : 0n,
    cash: { received: parseMoney(cash.received_all), due: parseMoney(cash.due), late: parseMoney(cash.late), lateOrders: cash.late_n,
      unbilled: parseMoney(cash.unbilled), unbilledOrders: cash.unbilled_n, lateAll: parseMoney(cash.late_all) },
    below: { investments: sum("investimento"), investmentCats: byCat("investimento"), withdrawals: sum("retirada"), contributions, stockPurchases: sum("estoque") },
  };
}

export type MonthResult = Awaited<ReturnType<typeof monthResultTx>>;

/** Resultado do mês e do mês anterior, mais a tendência dos últimos meses (para o gráfico). */
export async function monthResult(actor: Actor, monthIn?: string, trend = 6) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const month = monthIn && /^\d{4}-\d{2}$/.test(monthIn) ? monthIn : today.slice(0, 7);
    const cur = await monthResultTx(tx, ctx.timezone, month);
    const prev = await monthResultTx(tx, ctx.timezone, shiftMonth(month, -1));
    const series = [];
    for (let i = trend - 1; i >= 0; i--) {
      const m = shiftMonth(month, -i);
      const r = i === 0 ? cur : i === 1 ? prev : await monthResultTx(tx, ctx.timezone, m);
      series.push({ m, revenue: r.gross + r.otherIncome, result: r.result, contribution: r.contribution });
    }
    return { today, month, cur, prev, series };
  });
}

// ============================================================ cupons do site (desconto no produto e no frete)

/**
 * Quanto cada cupom deu no período (pedidos pagos): no produto (dedução da receita) e no frete (frete subsidiado).
 * Os valores vêm do próprio pedido (price_detail.cupom), gravados pelo site no momento da compra.
 */
export async function couponReport(actor: Actor, monthIn?: string) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const month = monthIn && /^\d{4}-\d{2}$/.test(monthIn) ? monthIn : today.slice(0, 7);
    const start = monthStart(month), end = monthEnd(month);
    const num = (k: string) => sql.raw(`case when (o.price_detail->'cupom'->>'${k}') ~ '^[0-9]+(\\.[0-9]+)?$' then (o.price_detail->'cupom'->>'${k}')::numeric else 0 end`);
    const rows = await tx.execute(sql`
      select o.coupon_code as code, count(*)::int as orders,
             coalesce(sum(${num("descProduto")}), 0)::text as product, coalesce(sum(${num("descFrete")}), 0)::text as freight,
             coalesce(sum(o.total), 0)::text as revenue, max(o.price_detail->'cupom'->>'rotulo') as label,
             c.kind, c.value::text as value, c.freight_pct::text as "freightPct", c.active, p.name as partner
        from erp.orders o
        left join erp.coupons c on c.code = o.coupon_code
        left join erp.partners p on p.id = coalesce(o.partner_id, c.partner_id)
       where o.coupon_code is not null and o.paid_at is not null and o.status <> 'cancelado'
         and (o.paid_at at time zone ${ctx.timezone})::date between ${start}::date and ${end}::date
       group by o.coupon_code, c.kind, c.value, c.freight_pct, c.active, p.name
       order by 3 desc`) as unknown as { code: string; orders: number; product: string; freight: string; revenue: string; label: string | null;
         kind: string | null; value: string | null; freightPct: string | null; active: boolean | null; partner: string | null }[];
    const list = rows.map((r) => ({ ...r, product: parseMoney(r.product), freight: parseMoney(r.freight), revenue: parseMoney(r.revenue),
      label: r.kind ? couponLabel({ kind: r.kind, value: r.value ?? 0, freightPct: r.freightPct ?? 0 }) : r.label ?? "—" }));
    const tot = list.reduce((a, r) => ({ orders: a.orders + r.orders, product: a.product + r.product, freight: a.freight + r.freight, revenue: a.revenue + r.revenue }),
      { orders: 0, product: 0n, freight: 0n, revenue: 0n });
    return { month, today, list, tot };
  });
}
