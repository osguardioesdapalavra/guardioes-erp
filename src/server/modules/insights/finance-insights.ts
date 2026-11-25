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
import { sql } from "drizzle-orm";
import { addDays, daysBetween, todayIn } from "@/server/lib/dates";
import { parseMoney, type Cents } from "@/server/lib/money";
import { runAs, type Actor } from "@/server/modules/access/context";
import { syncFromOperations } from "@/server/modules/finance/finance";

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
      select (select coalesce(sum(opening_balance), 0) from erp.fin_accounts where archived_at is null)::text as opening,
             (select coalesce(sum(${SIGNED}), 0) from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
               where a.archived_at is null and e.status = 'liquidado' and e.settled_on <= ${today}::date)::text as moved`) as unknown as [{ opening: string; moved: string }];
    const cashNow = parseMoney(opening) + parseMoney(moved);

    // ---------------- caixa projetado (semanas a partir de hoje)
    const horizon = addDays(today, weeks * 7 - 1);
    const open = await tx.execute(sql`
      select e.direction::text as direction, e.due_on::text as due_on, (${VAL})::text as v
        from erp.fin_entries e
       where e.status = 'aberto' and e.transfer_id is null and e.due_on <= ${horizon}::date`) as unknown as { direction: "receber" | "pagar"; due_on: string; v: string }[];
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
       where a.archived_at is null and e.status = 'liquidado' and e.settled_on < ${hStart}::date`) as unknown as [{ before: string }];
    const daily = await tx.execute(sql`
      select e.settled_on::text as d, sum(${SIGNED})::text as v from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
       where a.archived_at is null and e.status = 'liquidado' and e.settled_on between ${hStart}::date and ${today}::date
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
