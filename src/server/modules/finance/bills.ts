/**
 * Contas a pagar e Contas a receber por período (pedido do Daniel em 30/12/2026).
 *
 * - Período livre ou atalhos (vencidos, hoje, próximos 7/15/30 dias, este mês, próximo mês).
 * - Vencidos sempre à parte, no topo (de qualquer data), para não esquecer.
 * - A pagar inclui as faturas de cartão em aberto pelo vencimento da fatura (as compras no cartão já são a fatura).
 * - Saldo previsto: saldo de hoje + a receber − a pagar (vencidos + período), dia a dia.
 * Só leitura: dar baixa, editar e cancelar usam as ações de sempre do Financeiro.
 */
import { sql } from "drizzle-orm";
import { addDays, todayIn } from "@/server/lib/dates";
import { parseMoney, type Cents } from "@/server/lib/money";
import { runAs, type Actor } from "@/server/modules/access/context";
import { openInvoicesTx } from "./cards";
import { syncFromOperations } from "./finance";

export const BILL_PRESETS = ["vencidos", "hoje", "7", "15", "30", "mes", "proximo", "livre"] as const;
export type BillPreset = (typeof BILL_PRESETS)[number];
export type BillFilter = { preset?: string; from?: string; to?: string; q?: string; category?: string; accountId?: string; paid?: boolean };

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const monthEnd = (d: string) => { const [y, m] = d.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/** Início e fim do período escolhido. */
export function billRange(today: string, f: BillFilter): { preset: BillPreset; from: string; to: string } {
  const preset = (BILL_PRESETS as readonly string[]).includes(f.preset ?? "") ? (f.preset as BillPreset) : "30";
  switch (preset) {
    case "vencidos": return { preset, from: today, to: addDays(today, -1) };   // só a lista de vencidos
    case "hoje": return { preset, from: today, to: today };
    case "7": case "15": case "30": return { preset, from: today, to: addDays(today, Number(preset)) };
    case "mes": return { preset, from: `${today.slice(0, 7)}-01`, to: monthEnd(today) };
    case "proximo": { const n = addDays(monthEnd(today), 1); return { preset, from: n, to: monthEnd(n) }; }
    case "livre": {
      const from = f.from && dateRe.test(f.from) ? f.from : today;
      let to = f.to && dateRe.test(f.to) ? f.to : addDays(from, 30);
      if (to < from) to = from;
      if (to > addDays(from, 732)) to = addDays(from, 732);
      return { preset, from, to };
    }
  }
}

export type BillRow = {
  id: string; direction: "receber" | "pagar"; status: "aberto" | "liquidado"; description: string; category: string; counterparty: string | null;
  amount: string; fee: string; due_on: string; settled_on: string | null; account_id: string | null; account_name: string | null;
  order_id: string | null; purchase_id: string | null; notes: string | null; payment_method: string | null; payment_detail: string | null;
  auto_settle: boolean; order_number: number | null; account_kind: string | null; card_due_on: string | null; value: Cents;
};
export type BillInvoice = { cardId: string; cardName: string; dueOn: string; open: Cents };

export async function billsBoard(actor: Actor, dir: "pagar" | "receber", f: BillFilter = {}) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const { preset, from, to } = billRange(today, f);
    const startUp = from < today ? today : from;   // antes de hoje é "vencido" e fica na lista de cima
    const conds = [sql`e.status <> 'cancelado'`, sql`e.transfer_id is null`, sql`e.card_due_on is null`];
    if (f.category) conds.push(sql`e.category = ${f.category}`);
    if (f.accountId) conds.push(sql`e.account_id = ${f.accountId}::uuid`);
    const q = f.q?.trim();
    if (q) {
      const like = `%${q}%`;
      const n = Number(q.replace(/^p0*/i, ""));
      conds.push(sql`(e.description ilike ${like} or e.counterparty ilike ${like} or e.notes ilike ${like} or e.payment_detail ilike ${like}
        ${Number.isInteger(n) && n > 0 ? sql`or o.number = ${n}` : sql``})`);
    }
    const base = sql.join(conds, sql` and `);
    const rows = await tx.execute(sql`
      select e.id, e.direction::text as direction, e.status::text as status, e.description, e.category, e.counterparty,
             e.amount::text as amount, e.fee::text as fee, e.due_on::text as due_on, e.settled_on::text as settled_on,
             e.account_id, a.name as account_name, e.order_id, e.purchase_id, e.notes, e.payment_method, e.payment_detail, e.auto_settle,
             o.number as order_number, a.kind as account_kind, e.card_due_on::text as card_due_on
        from erp.fin_entries e
        left join erp.fin_accounts a on a.id = e.account_id
        left join erp.orders o on o.id = e.order_id
       where ${base} and e.direction = ${dir}::erp.fin_direction and (
             (e.status = 'aberto' and (e.due_on < ${today}::date or e.due_on between ${startUp}::date and ${to}::date))
             ${f.paid ? sql`or (e.status = 'liquidado' and e.settled_on between ${from}::date and ${to}::date)` : sql``})
       order by e.due_on, e.created_at
       limit 2000`) as unknown as Omit<BillRow, "value">[];
    const value = (r: Omit<BillRow, "value">) => r.direction === "receber" ? parseMoney(r.amount) - parseMoney(r.fee) : parseMoney(r.amount) + parseMoney(r.fee);
    const all: BillRow[] = rows.map((r) => ({ ...r, value: value(r) }));
    const late = all.filter((r) => r.status === "aberto" && r.due_on < today);
    const upcoming = preset === "vencidos" ? [] : all.filter((r) => r.status === "aberto" && r.due_on >= today);
    const paid = all.filter((r) => r.status === "liquidado").sort((a, b) => (a.settled_on ?? "").localeCompare(b.settled_on ?? ""));

    // faturas de cartão: só no a pagar, e só sem filtro de categoria/busca (a fatura junta várias categorias)
    const invAll: BillInvoice[] = dir === "pagar" && !f.category && !q
      ? (await openInvoicesTx(tx)).filter((i) => !f.accountId || i.cardId === f.accountId).map((i) => ({ cardId: i.cardId, cardName: i.cardName, dueOn: i.dueOn, open: i.open }))
      : [];
    const invLate = invAll.filter((i) => i.dueOn < today);
    const invUp = preset === "vencidos" ? [] : invAll.filter((i) => i.dueOn >= startUp && i.dueOn <= to);

    // por dia (vencidos juntos numa linha só)
    const days = new Map<string, { n: number; v: Cents }>();
    const add = (d: string, v: Cents) => { const x = days.get(d) ?? { n: 0, v: 0n }; x.n += 1; x.v += v; days.set(d, x); };
    for (const r of upcoming) add(r.due_on, r.value);
    for (const i of invUp) add(i.dueOn, i.open);
    const byDay = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, x]) => ({ day: d, n: x.n, v: x.v }));

    // saldo previsto: saldo de hoje nas contas (sem cartão) + a receber − a pagar, vencidos + período, dia a dia
    const [cash] = await tx.execute(sql`
      select coalesce(sum(a.opening_balance), 0)::text as opening,
             (select coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end), 0)
                from erp.fin_entries e join erp.fin_accounts x on x.id = e.account_id
               where e.status = 'liquidado' and x.kind <> 'cartao' and x.archived_at is null)::text as moved
        from erp.fin_accounts a where a.kind <> 'cartao' and a.archived_at is null`) as unknown as [{ opening: string; moved: string }];
    const cashNow = parseMoney(cash.opening) + parseMoney(cash.moved);
    const other = await tx.execute(sql`
      select e.due_on::text as d, sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end)::text as v
        from erp.fin_entries e
       where e.status = 'aberto' and e.transfer_id is null and e.card_due_on is null and e.due_on <= ${to}::date
       group by 1`) as unknown as { d: string; v: string }[];
    const invToTo = dir === "pagar" ? invAll : (await openInvoicesTx(tx)).map((i) => ({ cardId: i.cardId, cardName: i.cardName, dueOn: i.dueOn, open: i.open }));
    const flow = new Map<string, Cents>();
    for (const o of other) { const d = o.d < today ? today : o.d; flow.set(d, (flow.get(d) ?? 0n) + parseMoney(o.v)); }
    for (const i of invToTo) if (i.dueOn <= to) { const d = i.dueOn < today ? today : i.dueOn; flow.set(d, (flow.get(d) ?? 0n) - i.open); }
    let run = cashNow, lowest = { day: today, balance: cashNow };
    for (const [d, v] of [...flow.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      run += v;
      if (run < lowest.balance) lowest = { day: d, balance: run };
    }
    const sum = (xs: { value?: Cents; open?: Cents }[]) => xs.reduce((a, x) => a + (x.value ?? x.open ?? 0n), 0n);
    const cats = await tx.execute(sql`select distinct category from erp.fin_entries
      where status <> 'cancelado' and transfer_id is null and direction = ${dir}::erp.fin_direction order by 1`) as unknown as { category: string }[];
    return {
      today, preset, from, to: preset === "vencidos" ? today : to, dir,
      late, upcoming, paid, invLate, invUp, byDay, categories: cats.map((c) => c.category),
      totals: {
        late: sum(late) + sum(invLate), lateN: late.length + invLate.length,
        period: sum(upcoming) + sum(invUp), periodN: upcoming.length + invUp.length,
        paid: sum(paid), paidN: paid.length,
      },
      cash: { now: cashNow, end: run, lowest },
    };
  });
}
