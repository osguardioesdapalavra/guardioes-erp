/** Datas da fatura do cartão (sem banco: usado também na tela). */
// ---------------------------------------------------------------- datas da fatura

export const ymd = (y: number, m: number, d: number) => {
  const first = new Date(Date.UTC(y, m, 1));
  const yy = first.getUTCFullYear(), mm = first.getUTCMonth();
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};
export const parts = (day: string) => { const [y, m, d] = day.split("-").map(Number); return { y, m: m - 1, d }; };

/** Fechamento da fatura em que cai uma compra feita em `on` (compra no dia do fechamento já vai para a próxima). */
export function closingFor(on: string, closingDay: number) {
  const { y, m } = parts(on);
  const thisMonth = ymd(y, m, closingDay);
  return on < thisMonth ? thisMonth : ymd(y, m + 1, closingDay);
}

/** Vencimento da fatura que fecha em `closingOn`: no mesmo mês se o vencimento é depois do fechamento, senão no seguinte. */
export function dueForClosing(closingOn: string, closingDay: number, dueDay: number) {
  const { y, m } = parts(closingOn);
  return ymd(y, dueDay > closingDay ? m : m + 1, dueDay);
}

/** Vencimento da fatura em que cai a parcela `i` (0 = primeira) de uma compra feita em `on`. */
export function invoiceDueFor(on: string, closingDay: number, dueDay: number, i = 0) {
  const c = parts(closingFor(on, closingDay));
  return dueForClosing(ymd(c.y, c.m + i, closingDay), closingDay, dueDay);
}

/** Fechamento da fatura que vence em `dueOn`. */
export function closingForDue(dueOn: string, closingDay: number, dueDay: number) {
  const { y, m } = parts(dueOn);
  return ymd(y, dueDay > closingDay ? m : m - 1, closingDay);
}

