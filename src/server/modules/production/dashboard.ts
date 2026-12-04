/**
 * Dashboard de produção: o que saiu das máquinas, quanto falhou e por quê, previsto × real, ocupação de cada máquina
 * e custo por peça boa. Só bandejas lançadas (finalizadas) de produção; testes à parte.
 */
import { sql } from "drizzle-orm";
import { periodRange, todayIn, type PeriodKey } from "@/server/lib/dates";
import { runAs, type Actor } from "@/server/modules/access/context";

const n = (v: unknown) => Number(v ?? 0);

export async function productionDashboard(actor: Actor, period: PeriodKey = "mes") {
  return runAs(actor, "production.read", async (tx, ctx) => {
    const range = periodRange(period, todayIn(ctx.timezone));
    const { start, days } = range;
    const today = range.end;   // fim do período (ontem termina ontem)
    // até um mês, barras por dia; 90 dias, por semana (segunda-feira)
    const unit = days <= 31 ? sql.raw("'day'") : sql.raw("'week'");
    const base = sql`from erp.print_jobs j where j.status = 'lancado' and j.purpose = 'producao' and j.printed_on between ${start}::date and ${today}::date`;

    const [k] = await tx.execute(sql`
      select count(*)::int as trays, coalesce(sum(j.planned), 0)::int as planned, coalesce(sum(j.good), 0)::int as good,
             coalesce(sum(j.hours), 0)::float as hours, coalesce(sum(j.grams), 0)::float as grams, coalesce(sum(j.total_cost), 0)::float as cost,
             coalesce(sum(j.total_cost * (j.planned - j.good)::numeric / nullif(j.planned, 0)), 0)::float as "lossCost",
             count(*) filter (where j.good = 0)::int as "lostTrays",
             avg(j.hours / j.planned_hours - 1) filter (where j.planned_hours is not null and j.good > 0)::float as "hoursDev",
             avg(j.grams / j.planned_grams - 1) filter (where j.planned_grams is not null and j.good > 0)::float as "gramsDev",
             count(*) filter (where j.planned_hours is not null)::int as "withPlan"
      ${base}`) as unknown as [Record<string, number>];
    const [t] = await tx.execute(sql`
      select count(*)::int as n, coalesce(sum(total_cost), 0)::float as cost from erp.print_jobs
       where status = 'lancado' and purpose = 'teste' and printed_on between ${start}::date and ${today}::date`) as unknown as [{ n: number; cost: number }];

    // dias ou semanas com peças boas e perdidas
    const weeks = await tx.execute(sql`
      with w as (select generate_series(date_trunc(${unit}, ${start}::date), date_trunc(${unit}, ${today}::date), ('1 ' || ${unit})::interval)::date as wk)
      select w.wk::text as week, coalesce(sum(j.good), 0)::int as good, coalesce(sum(j.planned - j.good), 0)::int as lost,
             coalesce(sum(j.hours), 0)::float as hours
        from w left join erp.print_jobs j on date_trunc(${unit}, j.printed_on)::date = w.wk and j.status = 'lancado' and j.purpose = 'producao'
         and j.printed_on between ${start}::date and ${today}::date
       group by w.wk order by w.wk`) as unknown as { week: string; good: number; lost: number; hours: number }[];

    const printers = await tx.execute(sql`
      select p.id, p.name, coalesce(sum(j.hours), 0)::float as hours, count(j.id)::int as trays, coalesce(sum(j.good), 0)::int as good,
             coalesce(sum(j.planned), 0)::int as planned, coalesce(sum(j.total_cost), 0)::float as cost,
             avg(j.hours / j.planned_hours - 1) filter (where j.planned_hours is not null and j.good > 0)::float as "hoursDev",
             (select count(*)::int from erp.print_jobs r where r.printer_id = p.id and r.status = 'imprimindo') as running
        from erp.printers p left join erp.print_jobs j on j.printer_id = p.id and j.status = 'lancado' and j.printed_on between ${start}::date and ${today}::date
       where p.archived_at is null group by p.id, p.name order by p.name`) as unknown as
      { id: string; name: string; hours: number; trays: number; good: number; planned: number; cost: number; hoursDev: number | null; running: number }[];
    const byWeekPrinter = await tx.execute(sql`
      select date_trunc(${unit}, j.printed_on)::date::text as week, j.printer_id as "printerId", sum(j.hours)::float as hours
        ${base} group by 1, 2`) as unknown as { week: string; printerId: string; hours: number }[];

    const perPiece = await tx.execute(sql`
      select i.id, i.name, p.name as printer, count(*)::int as trays, sum(j.planned)::int as planned, sum(j.good)::int as good,
             sum(j.total_cost)::float as cost, sum(j.hours)::float as hours,
             avg(j.hours / j.planned_hours - 1) filter (where j.planned_hours is not null and j.good > 0)::float as "hoursDev",
             avg(j.grams / j.planned_grams - 1) filter (where j.planned_grams is not null and j.good > 0)::float as "gramsDev"
        from erp.print_jobs j join erp.items i on i.id = j.item_id join erp.printers p on p.id = j.printer_id
       where j.status = 'lancado' and j.purpose = 'producao' and j.printed_on between ${start}::date and ${today}::date
       group by i.id, i.name, p.name order by sum(j.good) desc, i.name`) as unknown as
      { id: string; name: string; printer: string; trays: number; planned: number; good: number; cost: number; hours: number; hoursDev: number | null; gramsDev: number | null }[];

    const reasons = await tx.execute(sql`
      select coalesce(j.failure_reason, 'Sem motivo informado') as reason, count(*)::int as trays, sum(j.planned - j.good)::int as pieces,
             sum(j.total_cost * (j.planned - j.good)::numeric / nullif(j.planned, 0))::float as cost
        ${base} and j.good < j.planned group by 1 order by 4 desc`) as unknown as { reason: string; trays: number; pieces: number; cost: number }[];

    const recent = await tx.execute(sql`
      select j.number::int as number, j.printed_on::text as day, i.name as item, p.name as printer, j.planned, j.good, j.outcome, j.failure_reason as reason,
             j.hours::float as hours, j.planned_hours::float as "plannedHours", j.grams::float as grams, j.planned_grams::float as "plannedGrams"
        from erp.print_jobs j left join erp.items i on i.id = j.item_id join erp.printers p on p.id = j.printer_id
       where j.status = 'lancado' and j.purpose = 'producao' and j.printed_on between ${start}::date and ${today}::date and (j.good < j.planned or j.planned_hours is not null)
       order by j.number desc limit 12`) as unknown as { number: number; day: string; item: string | null; printer: string; planned: number; good: number;
        outcome: string | null; reason: string | null; hours: number; plannedHours: number | null; grams: number; plannedGrams: number | null }[];

    return {
      days, start, today, period: range, bucket: days <= 31 ? "dia" as const : "semana" as const,
      kpi: { trays: n(k.trays), planned: n(k.planned), good: n(k.good), lost: n(k.planned) - n(k.good), hours: n(k.hours), grams: n(k.grams),
        cost: n(k.cost), lossCost: n(k.lossCost), lostTrays: n(k.lostTrays), hoursDev: k.hoursDev as number | null, gramsDev: k.gramsDev as number | null,
        withPlan: n(k.withPlan), failPct: n(k.planned) ? (n(k.planned) - n(k.good)) / n(k.planned) : 0, costPerGood: n(k.good) ? n(k.cost) / n(k.good) : null },
      tests: t,
      weeks: weeks.map((w) => ({ ...w, hoursBy: Object.fromEntries(byWeekPrinter.filter((x) => x.week === w.week).map((x) => [x.printerId, x.hours])) })),
      printers: printers.map((p) => ({ ...p, use: p.hours / (days * 24), failPct: p.planned ? (p.planned - p.good) / p.planned : 0, costPerGood: p.good ? p.cost / p.good : null })),
      pieces: perPiece.map((p) => ({ ...p, failPct: p.planned ? (p.planned - p.good) / p.planned : 0, costPerGood: p.good ? p.cost / p.good : null })),
      reasons, recent,
    };
  });
}
