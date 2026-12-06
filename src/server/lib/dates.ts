/** Datas de calendário como texto AAAA-MM-DD (sem fuso: o fuso entra só em todayIn). */
export const todayIn = (tz: string, at: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

const dayMs = 86_400_000;
const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const addDays = (d: string, n: number) => new Date(toUtc(d) + n * dayMs).toISOString().slice(0, 10);
/** b − a, em dias. */
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / dayMs);
export const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Períodos dos painéis: o dia de hoje, ontem, a semana (desde segunda), o mês (desde o dia 1) e os últimos 90 dias. */
export const PERIODS = [
  { key: "hoje", label: "Hoje" }, { key: "ontem", label: "Ontem" }, { key: "semana", label: "Esta semana" },
  { key: "mes", label: "Este mês" }, { key: "90d", label: "Últimos 90 dias" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const isPeriod = (v: unknown): v is PeriodKey => PERIODS.some((p) => p.key === v);

export function periodRange(key: PeriodKey, today: string) {
  const dow = (new Date(toUtc(today)).getUTCDay() + 6) % 7;   // 0 = segunda
  const [start, end] =
    key === "hoje" ? [today, today]
    : key === "ontem" ? [addDays(today, -1), addDays(today, -1)]
    : key === "semana" ? [addDays(today, -dow), today]
    : key === "mes" ? [`${today.slice(0, 8)}01`, today]
    : [addDays(today, -89), today];
  return { key, label: PERIODS.find((p) => p.key === key)!.label, start, end, days: daysBetween(start, end) + 1 };
}
