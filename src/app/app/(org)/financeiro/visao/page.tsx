import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { AgingBars, BalanceChart, CashFlowChart, HBars, MonthBalance, WeekCash, brl0 } from "@/app/ui/charts";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatBRL } from "@/server/lib/money";
import { accountBalances, PAYMENT_FORMS, PAY_CATEGORIES, RECEIVE_CATEGORIES } from "@/server/modules/finance/finance";
import { couponReport, financeInsights } from "@/server/modules/insights/finance-insights";
import { CHANNEL_LABEL, type OrderChannel } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { NewEntryDialog, TransferDialog } from "../entry-forms";
import { FinTabs } from "../tabs";

export const metadata = { title: "Financeiro · Visão geral" };

const r = (c: bigint) => Number(c) / 100;   // centavos → reais (só para desenhar)
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const pct = (a: bigint, b: bigint) => (b > 0n ? Math.round((Number(a - b) / Number(b)) * 100) : null);

export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string; h?: string; m?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const sp = await searchParams;
  const weeks = [4, 8, 12].includes(Number(sp.s)) ? Number(sp.s) : 8;
  const hist = [30, 90, 180].includes(Number(sp.h)) ? Number(sp.h) : 90;
  const [f, balances, cup] = await Promise.all([financeInsights(t, { weeks, historyDays: hist, month: sp.m }), accountBalances(t), couponReport(t, sp.m)]);
  const manage = can(t, "finance.manage");
  const accounts = balances.map((a) => ({ id: a.id, name: a.name }));
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ s: weeks === 8 ? undefined : String(weeks), h: hist === 90 ? undefined : String(hist),
      m: f.month === f.today.slice(0, 7) ? undefined : f.month, ...p }).filter(([, v]) => v) as [string, string][]);
    return `/app/financeiro/visao${u.size ? `?${u}` : ""}`;
  };
  const endOfMonth = f.cashNow + f.monthNow.pendingIn - f.monthNow.pendingOut;
  const neg = f.firstNegative;
  const late = f.cash[0].late!;
  const expDiff = pct(f.expenseTotal, f.expensePrev);
  const monthName = `${mLabel(f.month)}`;
  const topFee = [...f.channels].filter((c) => c.fee > 0n).sort((a, b) => b.feePct - a.feePct)[0];
  const chLabel = (c: string) => c === "sem_pedido" ? "Outros" : CHANNEL_LABEL[c as OrderChannel] ?? c;
  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1><p>Os números que ajudam a decidir: quanto tem, quanto vai ter, para onde vai e quanto sobra.</p></div>
        {manage && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <NewEntryDialog direction="pagar" today={f.today} accounts={accounts} cats={{ pagar: PAY_CATEGORIES, receber: RECEIVE_CATEGORIES }} forms={PAYMENT_FORMS} />
          <NewEntryDialog direction="receber" today={f.today} accounts={accounts} cats={{ pagar: PAY_CATEGORIES, receber: RECEIVE_CATEGORIES }} forms={PAYMENT_FORMS} />
          <TransferDialog accounts={accounts} today={f.today} />
        </div>}
      </div>
      <FinTabs on="visao" />

      <section className="fin-kpis" aria-label="Resumo">
        <Link href="/app/financeiro/contas" className={`tile ${f.cashNow < 0n ? "danger" : "ok"}`} style={{ textDecoration: "none" }}>
          <div className="label">Saldo hoje</div><div className="value sm">{formatBRL(f.cashNow)}</div><div className="hint">somando as {balances.length} contas</div></Link>
        <Link href="/app/financeiro?st=liquidados" className={`tile ${f.monthNow.result < 0n ? "danger" : "ok"}`} style={{ textDecoration: "none" }}>
          <div className="label">Resultado do mês</div><div className="value sm">{formatBRL(f.monthNow.result)}</div>
          <div className="hint">entrou {formatBRL(f.monthNow.inflow)} · saiu {formatBRL(f.monthNow.outflow)}</div></Link>
        <Link href="/app/financeiro" className={`tile ${endOfMonth < 0n ? "danger" : "ok"}`} style={{ textDecoration: "none" }}>
          <div className="label">Saldo previsto no fim do mês</div><div className="value sm">{formatBRL(endOfMonth)}</div>
          <div className="hint">+ {formatBRL(f.monthNow.pendingIn)} a entrar · − {formatBRL(f.monthNow.pendingOut)} a sair</div></Link>
        <div className={`tile ${f.lowest.balance < 0n ? "danger" : "ok"}`}>
          <div className="label">Caixa futuro · menor saldo semanal</div><div className="value sm">{formatBRL(f.lowest.balance)}</div>
          <div className="hint">o mínimo que vai ter nas próximas {weeks} semanas (semana de {ddmm(f.lowest.from)})</div></div>
      </section>

      {neg && (
        <div className="alert error" style={{ marginTop: 16 }}>
          <b>O caixa fica negativo na semana de {ddmm(neg.from)} a {ddmm(neg.to)}</b> (saldo previsto {formatBRL(neg.balance)}).
          Dá para agir antes: antecipar recebimentos, segurar compras ou renegociar vencimentos. <Link href="/app/financeiro?d=pagar">Ver contas a pagar</Link>
        </div>
      )}
      {(late.inflow > 0n || late.outflow > 0n) && (
        <div className="alert warn" style={{ marginTop: 12 }}>
          Há atrasados contando na 1ª semana: {late.inflow > 0n && <>{formatBRL(late.inflow)} a receber</>}{late.inflow > 0n && late.outflow > 0n && " e "}
          {late.outflow > 0n && <>{formatBRL(late.outflow)} a pagar</>}. <Link href="/app/financeiro?st=vencidos">Ver vencidos</Link>
        </div>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Caixa projetado</h2>
          <nav className="seg" aria-label="Horizonte">{[4, 8, 12].map((w) => <Link key={w} className={w === weeks ? "on" : ""} href={qs({ s: w === 8 ? undefined : String(w) })}>{w} semanas</Link>)}</nav></div>
        <WeekCash start={r(f.cashNow)} weeks={f.cash.map((w) => ({ label: w.from, range: `${ddmm(w.from)} a ${ddmm(w.to)}`, inflow: r(w.inflow), outflow: r(w.outflow), balance: r(w.balance) }))} />
        <p className="muted small">Saldo de hoje + o que está lançado para receber − o que está lançado para pagar, pela data de vencimento (fatura de cartão: no vencimento da fatura).
          Vendas do Mercado Pago/Livre entram na data de liberação, já sem a tarifa. Só aparece o que está lançado: despesa fixa sem lançamento não entra.</p>
        <details style={{ marginTop: 8 }}><summary>Ver em gráfico</summary>
          <div className="chart-legend" style={{ margin: "8px 0 6px" }}><span><i className="bal" />Saldo previsto no fim da semana</span><span><i className="in" />Entra</span><span><i className="out" />Sai</span></div>
          <div className="chart-scroll">
            <CashFlowChart width={900} start={r(f.cashNow)} weeks={f.cash.map((w) => ({ label: ddmm(w.from), range: `${ddmm(w.from)} a ${ddmm(w.to)}`, inflow: r(w.inflow), outflow: r(w.outflow), balance: r(w.balance) }))} />
          </div></details>
      </section>

      <div className="grid-2-even" style={{ marginTop: 16 }}>
        <section className="card">
          <div className="card-head"><h2>Entradas × saídas por mês</h2><span className="muted small">pela data do dinheiro</span></div>
          <div className="chart-legend" style={{ marginBottom: 6 }}><span><i className="mb-in" />Entrou</span><span><i className="mb-out" />Saiu</span><span><i className="mb-pend" />Previsto até o fim do mês</span></div>
          <div className="chart-scroll end">
            <MonthBalance width={520} months={f.monthly.map((m) => ({ label: mLabel(m.m), inflow: r(m.inflow), outflow: r(m.outflow), pendingIn: m.pendingIn ? r(m.pendingIn) : 0, pendingOut: m.pendingOut ? r(m.pendingOut) : 0 }))} />
          </div>
          {(() => {
            const closed = f.monthly.slice(0, -1).filter((m) => m.inflow > 0n || m.outflow > 0n);
            if (!closed.length) return <p className="muted small">Ainda não há mês fechado para comparar.</p>;
            const avgOut = closed.reduce((a, m) => a + m.outflow, 0n) / BigInt(closed.length);
            return <p className="muted small">Média de saídas dos meses fechados: <b>{formatBRL(avgOut)}</b> por mês. É o mínimo que precisa entrar para não diminuir o caixa.</p>;
          })()}
        </section>
        <section className="card">
          <div className="card-head"><h2>Saldo das contas</h2>
            <nav className="seg" aria-label="Período">{[30, 90, 180].map((h) => <Link key={h} className={h === hist ? "on" : ""} href={qs({ h: h === 90 ? undefined : String(h) })}>{h} dias</Link>)}</nav></div>
          <div className="chart-scroll end"><BalanceChart width={520} points={f.history.map((p) => ({ d: p.d, v: r(p.balance) }))} /></div>
          <p className="muted small">Saldo inicial das contas + tudo que foi baixado até cada dia. Se começa negativo, falta informar o saldo inicial em <Link href="/app/financeiro/contas">Contas</Link>.</p>
        </section>
      </div>

      <div className="row" style={{ justifyContent: "space-between", marginTop: 20, flexWrap: "wrap", gap: 10 }}>
        <h2 style={{ margin: 0 }}>O mês em detalhe</h2>
        <div className="month-nav">
          <Link className="btn btn-ghost btn-sm" href={qs({ m: shiftMonth(f.month, -1) })} aria-label="Mês anterior">‹</Link>
          <b>{monthName}</b>
          <Link className="btn btn-ghost btn-sm" href={qs({ m: shiftMonth(f.month, 1) === f.today.slice(0, 7) ? undefined : shiftMonth(f.month, 1) })} aria-label="Próximo mês">›</Link>
        </div>
      </div>
      <div className="grid-3-even" style={{ marginTop: 12 }}>
        <section className="card">
          <div className="card-head"><h2>Para onde vai o dinheiro</h2><span className="muted small">{monthName}</span></div>
          <p style={{ margin: "0 0 12px" }}><b>{formatBRL(f.expenseTotal)}</b> em despesas
            {expDiff !== null && <span className={`cmp ${expDiff > 0 ? "up" : "down"}`}> {expDiff > 0 ? "▲" : "▼"} {Math.abs(expDiff)}% vs. mês anterior</span>}</p>
          {f.expenses.length === 0 ? <p className="muted">Nenhuma despesa no mês.</p> : (
            <HBars format={(v) => brl0(v)} rows={f.expenses.slice(0, 8).map((e) => ({
              label: e.category, value: r(e.value),
              sub: e.prev > 0n ? `mês anterior ${brl0(r(e.prev))}` : e.value > e.paid ? `${brl0(r(e.value - e.paid))} ainda a pagar` : undefined,
            }))} />
          )}
          <p className="muted small" style={{ marginTop: 10 }}>Pago no mês + o que vence no mês. <Link href={`/app/financeiro?d=pagar${f.month === f.today.slice(0, 7) ? "" : `&m=${f.month}`}`}>Ver lançamentos</Link></p>
        </section>
        <section className="card">
          <div className="card-head"><h2>Quanto os canais cobram</h2><span className="muted small">{monthName}</span></div>
          {f.channels.length === 0 ? <p className="muted">Nenhuma venda no mês.</p> : <>
            <HBars format={(v) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`} rows={f.channels.map((c) => ({
              label: chLabel(c.channel), value: c.feePct, sub: `${c.n} venda(s) · bruto ${brl0(r(c.gross))} · fica ${brl0(r(c.net))}`, tone: c.feePct >= 15 ? "danger" as const : undefined }))} />
            <p className="muted small" style={{ marginTop: 10 }}>
              {topFee ? <>O canal mais caro é <b>{chLabel(topFee.channel)}</b>: de cada R$ 100 vendidos, ficam R$ {(100 - topFee.feePct).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} com você. </> : null}
              Tarifa = o que o canal desconta (Mercado Pago/Livre); frete e embalagem não entram aqui.</p>
          </>}
          <div className="eyebrow" style={{ margin: "16px 0 6px" }}>Receitas do mês</div>
          <p style={{ margin: 0 }}><b>{formatBRL(f.income.cur)}</b>{(() => { const d = pct(f.income.cur, f.income.prev); return d === null ? null
            : <span className={`cmp ${d >= 0 ? "down" : "up"}`}> {d >= 0 ? "▲" : "▼"} {Math.abs(d)}% vs. mês anterior</span>; })()}</p>
        </section>
        <section className="card">
          <div className="card-head"><h2>Vencimentos</h2><span className="muted small">em aberto hoje</span></div>
          <AgingBars rows={[
            { label: "A receber", tone: "in", parts: [
              { label: "vencido há +30 dias", value: r(f.aging.receber.late30), late: true }, { label: "vencido", value: r(f.aging.receber.late), late: true },
              { label: "próximos 7 dias", value: r(f.aging.receber.d7) }, { label: "8 a 30 dias", value: r(f.aging.receber.d30) }, { label: "depois", value: r(f.aging.receber.later) }] },
            { label: "A pagar", tone: "out", parts: [
              { label: "vencido há +30 dias", value: r(f.aging.pagar.late30), late: true }, { label: "vencido", value: r(f.aging.pagar.late), late: true },
              { label: "próximos 7 dias", value: r(f.aging.pagar.d7) }, { label: "8 a 30 dias", value: r(f.aging.pagar.d30) }, { label: "depois", value: r(f.aging.pagar.later) }] },
          ]} />
          <p className="muted small" style={{ marginTop: 10 }}>Listrado = vencido. <Link href="/app/financeiro/receber?p=vencidos">Vencidos a receber</Link> · <Link href="/app/financeiro/pagar?p=vencidos">Vencidos a pagar</Link></p>
        </section>
        <section className="card">
          <div className="card-head"><h2>Cupons do site</h2><span className="muted small">{monthName}</span></div>
          {cup.tot.orders === 0 ? <p className="muted">Nenhum pedido pago com cupom no mês.</p> : <>
            <div className="mini-kpis">
              <div><span>Pedidos com cupom</span><b>{cup.tot.orders}</b></div>
              <div><span>Desconto no produto</span><b>{formatBRL(cup.tot.product)}</b></div>
              <div><span>Desconto no frete</span><b>{formatBRL(cup.tot.freight)}</b></div>
              <div><span>Total dado</span><b>{formatBRL(cup.tot.product + cup.tot.freight)}</b></div>
            </div>
            <HBars format={(v) => brl0(v)} rows={cup.list.slice(0, 5).map((c) => ({ label: c.code, value: Number(c.product + c.freight) / 100, sub: `${c.orders} pedido(s)${c.partner ? ` · ${c.partner}` : ""}` }))} />
          </>}
          <p className="muted small" style={{ marginTop: 10 }}>Desconto no produto sai da receita; no frete, é frete que a gente pagou. <Link href={`/app/financeiro/cupons${f.month === f.today.slice(0, 7) ? "" : `?m=${f.month}`}`}>Ver por cupom</Link></p>
        </section>
      </div>
    </>
  );
}
