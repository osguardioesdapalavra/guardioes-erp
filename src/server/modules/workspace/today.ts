/**
 * Resumo de hoje (topo do Painel, como o "Resumo diário" do Bling): pedidos do dia, o que entra e sai hoje e a produção.
 * Uma consulta por área, todas na mesma transação; cada bloco só aparece para quem tem acesso à área.
 */
import { sql } from "drizzle-orm";
import { todayIn } from "@/server/lib/dates";
import { parseMoney, type Cents } from "@/server/lib/money";
import { can, runAs, type Actor } from "@/server/modules/access/context";

export async function todaySummary(actor: Actor) {
  return runAs(actor, null, async (tx, ctx) => {
    const tz = ctx.timezone;
    const today = todayIn(tz);
    let orders: { total: number; novos: number; andamento: number; cancelados: number; enviar: number } | null = null;
    let money: { recN: number; rec: Cents; recLate: Cents; payN: number; pay: Cents; payLate: Cents } | null = null;
    let prod: { good: number; trays: number; failed: number; printing: number } | null = null;
    if (can(ctx, "sales.read")) {
      const [r] = (await tx.execute(sql`
        select count(*) filter (where (created_at at time zone ${tz})::date = ${today}::date and status <> 'cancelado' and modality <> 'consignacao')::int as novos,
               count(*) filter (where status in ('pago','em_producao','pronto') and modality <> 'consignacao')::int as andamento,
               count(*) filter (where status = 'pronto')::int as enviar,
               count(*) filter (where status = 'cancelado' and (canceled_at at time zone ${tz})::date = ${today}::date)::int as cancelados
          from erp.orders`)) as unknown as [{ novos: number; andamento: number; enviar: number; cancelados: number }];
      orders = { ...r, total: r.novos + r.cancelados };
    }
    if (can(ctx, "finance.read")) {
      const [f] = (await tx.execute(sql`
        select count(*) filter (where direction = 'receber' and due_on <= ${today}::date)::int as rec_n,
               coalesce(sum(amount) filter (where direction = 'receber' and due_on = ${today}::date), 0)::text as rec,
               coalesce(sum(amount) filter (where direction = 'receber' and due_on < ${today}::date), 0)::text as rec_late,
               count(*) filter (where direction = 'pagar' and due_on <= ${today}::date)::int as pay_n,
               coalesce(sum(amount) filter (where direction = 'pagar' and due_on = ${today}::date), 0)::text as pay,
               coalesce(sum(amount) filter (where direction = 'pagar' and due_on < ${today}::date), 0)::text as pay_late
          from erp.fin_entries where status = 'aberto'`)) as unknown as [{ rec_n: number; rec: string; rec_late: string; pay_n: number; pay: string; pay_late: string }];
      money = { recN: f.rec_n, rec: parseMoney(f.rec), recLate: parseMoney(f.rec_late), payN: f.pay_n, pay: parseMoney(f.pay), payLate: parseMoney(f.pay_late) };
    }
    if (can(ctx, "production.read")) {
      const [p] = (await tx.execute(sql`
        select coalesce(sum(good) filter (where status = 'lancado'), 0)::int as good, count(*)::int as trays,
               coalesce(sum(planned - good) filter (where status = 'lancado'), 0)::int as failed,
               count(*) filter (where status = 'imprimindo')::int as printing
          from erp.print_jobs where printed_on = ${today}::date and status <> 'cancelado'`)) as unknown as [{ good: number; trays: number; failed: number; printing: number }];
      prod = p;
    }
    return { today, orders, money, prod };
  });
}
