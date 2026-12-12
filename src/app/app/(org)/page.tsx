import Link from "next/link";
import { financeOverview } from "@/server/modules/finance/finance";
import { after } from "next/server";
import { shouldAutoSync, syncFromSite } from "@/server/modules/sales/site-import";
import { CashFlowChart, CurveChart, GoalBar, HBars, InOutChart, SplitBar, brl0, fmtNum } from "@/app/ui/charts";
import { financeInsights } from "@/server/modules/insights/finance-insights";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatBRL } from "@/server/lib/money";
import { loadDashboard, weekTable, type Pace } from "@/server/modules/insights/dashboard";
import { openConsignments } from "@/server/modules/consignment/consignment";
import { commercialMonth, dashboardGoal } from "@/server/modules/commercial/commercial";
import { myNotices } from "@/server/modules/workspace/notices";
import { todaySummary } from "@/server/modules/workspace/today";
import { myShortcuts } from "@/server/modules/workspace/prefs";
import { saveShortcutsAction } from "@/app/actions/workspace";
import { ActionForm, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { dailyOf, METRICS, monthEnd } from "@/server/modules/commercial/metrics";
import { orgOverview } from "@/server/modules/organizations/organizations";
import { productionDemand } from "@/server/modules/sales/orders";
import { CHANNEL_FILTER_LABEL, type ChannelFilter } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Painel" };

const STATUS: Record<Pace["status"], [string, string]> = {
  acima: ["Acima do ritmo", "ok"], no_ritmo: ["No ritmo", "ok"], abaixo: ["Abaixo", "danger"],
  nao_comecou: ["Ainda não abriu", "info"], encerrado: ["Encerrado", "info"],
};
const CH_COLORS = ["var(--navy-2)", "#8b6fe0", "#e59a3a", "var(--green)", "var(--pink)", "#8a91a8"];
const pct = (a: bigint, b: bigint) => (b > 0n ? Math.round(Number((a * 1000n) / b) / 10) - 100 : null);

export default async function Painel() {
  const t = await requireTenant();
  const salesOk = can(t, "sales.read");
  // importação automática dos pedidos do site (se ligada): roda depois da resposta, não atrasa o painel
  if (can(t, "sales.manage")) {
    const actor = { userId: t.userId, orgId: t.orgId, ip: t.ip };
    after(async () => { try { if (await shouldAutoSync(actor)) await syncFromSite(actor); } catch { /* aparece na tela de pedidos */ } });
  }
  const finOk = can(t, "finance.read");
  const [d, ov, demand, fin, fi, com, notices, td, sc, cons] = await Promise.all([
    loadDashboard(t), orgOverview(t), salesOk ? productionDemand(t) : Promise.resolve({ orders: 0, rows: [] }),
    finOk ? financeOverview(t).then((x) => x.totals) : Promise.resolve(null),
    finOk ? financeInsights(t, { weeks: 8, months: 4, historyDays: 30 }) : Promise.resolve(null),
    salesOk ? commercialMonth(t) : Promise.resolve(null),
    myNotices(t), todaySummary(t), myShortcuts(t),
    salesOk ? openConsignments(t) : Promise.resolve(null),
  ]);
  const rs = (c: bigint) => Number(c) / 100;
  const MON = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const first = t.session.user.name.split(" ")[0];
  const s = d.sales;
  // meta do mês da empresa (Comercial › Metas): a marcada "no painel", senão a de pacotes
  const goal = com ? dashboardGoal(com.goals) : null;
  const p: Pace | null = goal?.pace ?? null;
  const metric = goal?.goal.metric ?? "pacotes";
  const money = METRICS[metric].money;
  const show = (v: number) => (money ? brl0(v / 100) : fmtNum(v));
  const mStart = d.monthStart, mEnd = monthEnd(d.monthStart.slice(0, 7));
  const daily = com ? dailyOf(com.rows, metric).map((x) => ({ d: x.d, n: money ? x.n / 100 : x.n, v: x.v })) : [];
  const weeks = com ? weekTable({ start: mStart, end: mEnd, today: d.today, target: goal ? (money ? goal.target / 100 : goal.target) : null,
    daily: dailyOf(com.rows, metric === "faturamento" ? "faturamento" : "pacotes").map((x) => ({ d: x.d, n: metric === "faturamento" ? Math.round(x.n / 100) : x.n })),
    itemDaily: com.itemDaily }) : null;
  const todayMonth = new Date().toLocaleDateString("en-CA", { timeZone: t.timezone }).slice(0, 7);
  const missingRows = demand.rows.filter((r) => Number(r.missing) > 0).sort((a, b) => Number(b.missing) - Number(a.missing));
  const growth = com ? pct(com.totals.faturamento, com.prev.faturamento) : null;
  const monthName = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(new Date(`${d.monthStart}T12:00:00Z`));

  // Pendências = os avisos não lidos da pessoa (os mesmos do sininho), mais o alerta de caixa da previsão
  const alerts: { tone: "danger" | "warn" | "ok"; title: string; text: string; href: string; cta: string }[] =
    notices.filter((n) => !n.read).map((n) => ({ tone: n.urgent ? "danger" : "warn", title: n.title, text: n.text, href: n.href, cta: n.cta }));
  if (fi?.firstNegative) alerts.unshift({ tone: "danger", title: `Caixa fica negativo na semana de ${ddmm(fi.firstNegative.from)}`,
    text: `Saldo previsto ${formatBRL(fi.firstNegative.balance)}. Antecipe recebimentos ou segure pagamentos.`, href: "/app/financeiro/visao", cta: "Ver" });
  const soldToday = com ? com.rows.filter((r) => r.day === d.today) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Olá, {first}.</h1>
          <p>Como está o negócio hoje, {ddmm(d.today)}. Tudo aqui vem dos registros do sistema.</p>
        </div>
      </div>

      {sc.chosen.length > 0 && (
        <section className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 14, flexWrap: "wrap" }} aria-label="Atalhos">
          <nav className="shortcuts">{sc.chosen.map((a) => <Link key={a.key} href={a.href}>{a.label}</Link>)}</nav>
          <Modal trigger="Editar atalhos" triggerClass="btn btn-ghost btn-sm" title="Seus atalhos" size="md">
            <ActionForm action={saveShortcutsAction}>
              <p className="muted small">Escolha até 12. Cada pessoa tem os seus; só aparecem os do que o seu acesso permite.</p>
              <div className="checks">{sc.options.map((o) => (
                <label key={o.key} className="check"><input type="checkbox" name="shortcut" value={o.key} defaultChecked={sc.chosen.some((c) => c.key === o.key)} /> {o.label}</label>
              ))}</div>
              <div><Submit>Salvar atalhos</Submit></div>
            </ActionForm>
          </Modal>
        </section>
      )}

      <section className="card" style={{ marginBottom: 16 }} aria-label="Resumo de hoje">
        <div className="card-head"><h2>Resumo de hoje</h2><Link className="muted small" href="/app/avisos">{alerts.length ? `${alerts.length} aviso(s)` : "Avisos"}</Link></div>
        <div className="today">
          {td.orders && <div className="box"><h3><Link href="/app/pedidos">Pedidos</Link></h3><ul>
            <li><span><i className="dot g" />Novos hoje</span><b>{td.orders.novos}</b></li>
            <li><span><i className="dot b" />Em andamento</span><b>{td.orders.andamento}</b></li>
            <li><span><i className="dot y" />Prontos para enviar</span><b>{td.orders.enviar}</b></li>
            <li><span><i className="dot r" />Cancelados hoje</span><b>{td.orders.cancelados}</b></li></ul></div>}
          {com && <div className="box"><h3><Link href="/app/comercial">Vendido hoje</Link></h3><ul>
            <li><span>Pacotes</span><b>{fmtNum(soldToday.reduce((a, r) => a + r.packs, 0))}</b></li>
            <li><span>Faturamento</span><b>{formatBRL(soldToday.reduce((a, r) => a + r.net, 0n))}</b></li>
            <li><span>Pedidos confirmados</span><b>{soldToday.length}</b></li></ul></div>}
          {td.money && <div className="box"><h3><Link href="/app/financeiro">Dinheiro de hoje</Link></h3><ul>
            <li><span><i className="dot g" />A receber hoje</span><b>{formatBRL(td.money.rec)}</b></li>
            {td.money.recLate > 0n && <li><span><i className="dot r" />Recebimento vencido</span><b>{formatBRL(td.money.recLate)}</b></li>}
            <li><span><i className="dot y" />A pagar hoje</span><b>{formatBRL(td.money.pay)}</b></li>
            {td.money.payLate > 0n && <li><span><i className="dot r" />Conta vencida</span><b>{formatBRL(td.money.payLate)}</b></li>}</ul></div>}
          {td.prod && <div className="box"><h3><Link href="/app/producao">Produção de hoje</Link></h3><ul>
            <li><span><i className="dot g" />Peças boas</span><b>{td.prod.good}</b></li>
            <li><span><i className="dot b" />Bandejas</span><b>{td.prod.trays}{td.prod.printing ? ` (${td.prod.printing} imprimindo)` : ""}</b></li>
            <li><span><i className="dot r" />Falhas</span><b>{td.prod.failed}</b></li></ul></div>}
        </div>
      </section>

      {s && com && (
        <section className="card dash-hero" aria-label="Meta do mês">
          {goal && p ? (
            <div>
              <div className="eyebrow">{METRICS[metric].label} · meta de {monthName}</div>
              <div className="dash-big"><b>{show(p.done)}</b><span>de {show(p.target)}</span></div>
              <GoalBar done={p.done} target={p.target} expected={p.expectedToday} label={`alvo hoje ${show(p.expectedToday)}`} />
              <div className="dash-foot">
                <span>{ddmm(mStart)} a {ddmm(mEnd)} · dia {p.elapsed} de {p.totalDays} · {p.goalPct}% da meta</span>
                <span className={`badge ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span>
              </div>
              <p className="muted small" style={{ marginTop: 10 }}>{fmtNum(com.totals.pacotes)} pacotes · {formatBRL(com.totals.faturamento)} · {com.totals.pedidos} pedido(s) no mês
                {s.month.open > 0 ? ` · + ${s.month.open} aguardando pagamento` : ""}. <Link href="/app/comercial">Ver o Comercial</Link></p>
            </div>
          ) : (
            <div>
              <div className="eyebrow">Pacotes vendidos em {monthName}</div>
              <div className="dash-big"><b>{fmtNum(com.totals.pacotes)}</b><span>pacotes</span></div>
              <p className="muted">{formatBRL(com.totals.faturamento)} em {com.totals.pedidos} pedido(s).{" "}
                {can(t, "sales.manage") ? <Link href="/app/comercial/metas">Defina a meta do mês</Link> : "Sem meta definida"} para acompanhar o ritmo aqui.</p>
            </div>
          )}
          {cons && cons.packs > 0 && (
            <div className="dash-consign">
              <p><b>Em consignação:</b> {fmtNum(cons.packs)} pacote(s) em {cons.list.length} lojista(s) · {formatBRL(cons.value)} se vender tudo.
                <span className="muted"> Não conta na meta nem no a receber: o que o lojista vender entra no acerto.</span></p>
              <ul>{cons.list.map((c) => (
                <li key={c.id}><Link href={`/app/pedidos/${c.id}`}>{c.name}</Link> · {c.packs} pacote(s) · {formatBRL(c.value)}
                  {c.days !== null ? ` · enviado há ${c.days} dia(s)` : ""}
                  {c.nextOn ? <span className={c.late ? "badge danger" : "muted"}>{c.late ? ` acerto atrasado (${ddmm(c.nextOn)})` : ` · próximo acerto ${ddmm(c.nextOn)}`}</span> : null}</li>))}</ul>
            </div>
          )}
          <div className="tiles">
            {p ? <>
              <div className="tile"><div className="label">Alvo de hoje</div><div className="value">{show(p.expectedToday)}</div><div className="hint">{METRICS[metric].unit === "R$" ? "acumulado até hoje" : `${METRICS[metric].unit} até hoje`}</div></div>
              <div className={`tile ${p.gap < 0 ? "danger" : "ok"}`}><div className="label">Gap</div><div className="value">{p.gap > 0 ? "+" : ""}{show(p.gap)}</div><div className="hint">realizado − alvo</div></div>
              <div className={`tile ${p.pacePct !== null && p.pacePct < 95 ? "danger" : "ok"}`}><div className="label">% do ritmo</div><div className="value">{p.pacePct ?? "—"}{p.pacePct !== null && "%"}</div><div className="hint">{p.pacePct === null ? "cedo para medir · " : ""}{p.goalPct}% da meta do mês</div></div>
              <div className="tile"><div className="label">Faltam</div><div className="value">{show(p.missing)}</div><div className="hint">{p.remaining} dia(s) até o fim do mês</div></div>
              <div className="tile"><div className="label">Por dia</div><div className="value">{p.perDay === null ? "—" : show(p.perDay)}</div><div className="hint">amanhã precisa ter {show(p.tomorrow)}</div></div>
              <div className="tile warn"><div className="label">Previsão</div><div className="value">{p.forecast === null ? "—" : show(p.forecast)}</div><div className="hint">no ritmo atual</div></div>
            </> : <>
              <div className="tile"><div className="label">Pedidos</div><div className="value">{com.totals.pedidos}</div><div className="hint">vendas confirmadas no mês</div></div>
              <div className="tile"><div className="label">Ticket médio</div><div className="value">{formatBRL(com.totals.ticket)}</div><div className="hint">por pedido</div></div>
              <div className={`tile ${growth !== null && growth < 0 ? "danger" : "ok"}`}><div className="label">x mês anterior</div>
                <div className="value">{growth === null ? "—" : `${growth > 0 ? "+" : ""}${growth}%`}</div><div className="hint">até o mesmo dia</div></div>
            </>}
          </div>
        </section>
      )}

      {s && com && (
        <div className="grid-curve" style={{ marginTop: 16 }}>
          <section className="card">
            <div className="card-head"><h2>Curva do mês</h2>
              <div className="chart-legend"><span><i />{METRICS[metric].short} acumulado</span>{goal && <span><i className="dash" />Meta do mês</span>}</div></div>
            <div className="chart-scroll">
              <CurveChart start={mStart} end={mEnd} today={d.today} target={goal ? (money ? goal.target / 100 : goal.target) : null} daily={daily}
                unit={money ? "reais" : METRICS[metric].unit} />
            </div>
            {(() => {
              const fmtD = (n: number) => (money ? brl0(n) : fmtNum(n));
              const todayN = daily.find((x) => x.d === d.today)?.n ?? 0;
              const best = daily.reduce((a, x) => (x.n > a.n ? x : a), { d: "", n: 0 });
              const days = Number(d.today.slice(8, 10));
              const total = daily.reduce((a, x) => a + x.n, 0);
              return <div className="curve-sum">
                <div className="tile"><div className="label">Hoje</div><div className="value">{fmtD(todayN)}</div></div>
                <div className="tile"><div className="label">Média por dia</div><div className="value">{days ? fmtD(total / days) : "—"}</div></div>
                <div className="tile"><div className="label">Melhor dia</div><div className="value">{best.n ? fmtD(best.n) : "—"}</div><div className="hint">{best.d ? ddmm(best.d) : ""}</div></div>
                <div className="tile" style={{ flexGrow: 1.6 }}><div className="label">Faturado no mês</div><div className="value">{formatBRL(com.totals.faturamento)}</div></div>
              </div>;
            })()}
          </section>
          <section className="card">
            <div className="card-head"><h2>Pendências</h2><span className="muted small">{alerts.length ? `${alerts.length} pedem ação` : ""}</span></div>
            {alerts.length === 0 ? <div className="empty"><h3>Nada pendente</h3><p>Pedidos, estoque e compras em dia.</p></div> : (
              <ul className="alerts">{alerts.slice(0, 6).map((a, i) => (
                <li key={i} className={a.tone}><div><b>{a.title}</b><small>{a.text}</small></div>
                  <Link className="btn btn-ghost btn-sm" href={a.href}>{a.cta}</Link></li>))}</ul>
            )}
          </section>
        </div>
      )}

      {fi && (
        <div className="grid-curve" style={{ marginTop: 16 }}>
          <section className="card">
            <div className="card-head"><h2>Caixa das próximas 8 semanas</h2><Link className="muted small" href="/app/financeiro/visao">Ver financeiro</Link></div>
            <div className="chart-legend" style={{ marginBottom: 6 }}><span><i className="bal" />Saldo previsto</span><span><i className="in" />Entra</span><span><i className="out" />Sai</span></div>
            <div className="chart-scroll">
              <CashFlowChart width={640} start={rs(fi.cashNow)} weeks={fi.cash.map((w) => ({ label: ddmm(w.from), range: `${ddmm(w.from)} a ${ddmm(w.to)}`, inflow: rs(w.inflow), outflow: rs(w.outflow), balance: rs(w.balance) }))} />
            </div>
            <div className="curve-sum">
              <div className={`tile ${fi.cashNow < 0n ? "danger" : ""}`}><div className="label">Saldo hoje</div><div className="value sm">{formatBRL(fi.cashNow)}</div></div>
              <div className={`tile ${fi.monthNow.result < 0n ? "danger" : "ok"}`}><div className="label">Resultado do mês</div><div className="value sm">{formatBRL(fi.monthNow.result)}</div>
                <div className="hint">entrou − saiu</div></div>
              <div className={`tile ${fi.lowest.balance < 0n ? "danger" : "warn"}`}><div className="label">Menor saldo previsto</div><div className="value sm">{formatBRL(fi.lowest.balance)}</div>
                <div className="hint">semana de {ddmm(fi.lowest.from)}</div></div>
            </div>
          </section>
          <section className="card">
            <div className="card-head"><h2>Entradas × saídas</h2><span className="muted small">últimos 4 meses</span></div>
            <div className="chart-legend" style={{ marginBottom: 6 }}><span><i className="in" />Entrou</span><span><i className="out" />Saiu</span><span><i className="pend" />Previsto</span></div>
            <div className="chart-scroll end"><InOutChart width={460} months={fi.monthly.map((m) => ({ label: `${MON[Number(m.m.slice(5, 7)) - 1]}/${m.m.slice(2, 4)}`, inflow: rs(m.inflow), outflow: rs(m.outflow),
              pendingIn: m.pendingIn ? rs(m.pendingIn) : 0, pendingOut: m.pendingOut ? rs(m.pendingOut) : 0 }))} /></div>
            <div className="eyebrow" style={{ margin: "12px 0 8px" }}>Maiores despesas do mês</div>
            {fi.expenses.length === 0 ? <p className="muted small">Nenhuma despesa no mês.</p>
              : <HBars format={(v) => brl0(v)} rows={fi.expenses.slice(0, 4).map((e) => ({ label: e.category, value: rs(e.value) }))} />}
          </section>
        </div>
      )}


      {weeks && weeks.weeks.length > 1 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Ritmo semana a semana</h2>
            <span className="muted small">Itens vendidos por semana. Semanas passadas: acumulado <sub>/alvo</sub>. Seguintes: quanto o acumulado precisa ter.</span></div>
          <div className="table-wrap"><table className="weeks">
            <thead><tr><th>Produto</th>{weeks.weeks.map((w) => <th key={w.from} className={w.current ? "now" : undefined}>{ddmm(w.from)}<small>a {ddmm(w.to)}</small></th>)}<th>Total</th></tr></thead>
            <tbody>
              {weeks.items.map((it) => (
                <tr key={it.name}><td>{it.name}</td>
                  {it.cells.map((c, i) => <td key={i} className={weeks.weeks[i].current ? "now" : undefined}>{weeks.weeks[i].past || weeks.weeks[i].current ? c : ""}</td>)}
                  <td><b>{it.total}</b></td></tr>))}
              <tr className="total"><td>{metric === "faturamento" ? "Faturamento (R$)" : "Pacotes vendidos"}</td>
                {weeks.weeks.map((w) => (
                  <td key={w.from} className={w.current ? "now" : undefined}>{w.past || w.current
                    ? <span className={`wk ${w.target === null ? "" : w.acc >= w.target ? "ok" : "bad"}`}>{w.acc}{w.target !== null && <sub>/{w.target}</sub>}</span>
                    : <b>{w.target ?? ""}</b>}</td>))}
                <td><b>{weeks.weeks.at(-1)?.target ?? ""}</b></td></tr>
            </tbody>
          </table></div>
        </section>
      )}

      {s && (
        <div className="grid-3-even" style={{ marginTop: 16 }}>
          <section className="card">
            <div className="card-head"><h2>Mais vendidos</h2><span className="muted small">{monthName}</span></div>
            {s.mix.length === 0 ? <p className="muted">Nenhum pedido pago no mês ainda.</p>
              : <HBars rows={s.mix.map((m) => ({ label: m.name, value: m.qty, sub: formatBRL(m.v) }))} />}
            {com && com.byChannel.length > 0 && <div style={{ marginTop: 18 }}><div className="eyebrow" style={{ marginBottom: 8 }}>Canais</div>
              <SplitBar parts={com.byChannel.map((c, i) => ({ label: CHANNEL_FILTER_LABEL[c.key as ChannelFilter] ?? c.key, value: c.pedidos, color: CH_COLORS[i % CH_COLORS.length], display: formatBRL(c.faturamento) }))} /></div>}
          </section>
          <section className="card">
            <div className="card-head"><h2>Pagamentos</h2><span className="muted small">{monthName}</span></div>
            <div className="tiles" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <Link href={`/app/pedidos?pagos=${todayMonth}`} className="tile ok"><div className="label">Pagos no mês</div><div className="value">{s.month.paid}</div><div className="hint">{formatBRL(s.month.revenue)}</div></Link>
              <Link href="/app/pedidos?status=aberto" className="tile warn"><div className="label">Aguardando</div><div className="value">{s.month.open}</div><div className="hint">{formatBRL(s.month.openValue)}</div></Link>
              <div className="tile"><div className="label">Ticket médio</div><div className="value sm">{formatBRL(s.month.ticket)}</div>
                <div className="hint">{growth === null ? "sem mês anterior" : `${growth > 0 ? "+" : ""}${growth}% vs. mês anterior`}</div></div>
              <div className={`tile ${s.month.canceled ? "danger" : ""}`}><div className="label">Cancelados</div><div className="value">{s.month.canceled}</div><div className="hint">no mês</div></div>
            </div>
          </section>
          <section className="card">
            <div className="card-head"><h2>Produção</h2><Link className="muted small" href="/app/producao">{monthName}</Link></div>
            {d.production && (
              <div className="tiles" style={{ gridTemplateColumns: "1fr 1fr", marginBottom: 14 }}>
                <div className="tile ok"><div className="label">Peças boas</div><div className="value">{d.production.good}</div>
                  <div className="hint">{d.production.trays} bandeja(s) · {fmtNum(d.production.hours)} h</div></div>
                <div className={`tile ${d.production.failPct !== null && d.production.failPct > 10 ? "danger" : ""}`}><div className="label">Falha</div>
                  <div className="value">{d.production.failPct === null ? "—" : `${fmtNum(d.production.failPct)}%`}</div>
                  <div className="hint">{d.production.planned - d.production.good} de {d.production.planned} peças</div></div>
                <div className="tile"><div className="label">Custo por peça</div><div className="value sm">{d.production.perGood === null ? "—" : formatBRL(d.production.perGood)}</div>
                  <div className="hint">bandeja ÷ peças boas</div></div>
                <div className="tile warn"><div className="label">Pacotes</div><div className="value">{d.production.packed}</div>
                  <div className="hint">{fmtNum(d.production.packsFree)} pronto(s) livre(s){d.production.perPack !== null ? ` · ${formatBRL(d.production.perPack)} cada` : ""}</div></div>
              </div>
            )}
            <div className="eyebrow" style={{ marginBottom: 8 }}>Fila da pré-venda · {demand.orders} pedido(s)</div>
            {demand.rows.length === 0 ? <p className="muted small">Nenhum pedido pago esperando produção.</p>
              : missingRows.length === 0 ? <ul className="alerts"><li className="ok"><div><b>Estoque cobre a fila</b><small>Todos os itens dos pedidos pagos estão livres no estoque.</small></div></li></ul>
              : <HBars rows={missingRows.slice(0, 5).map((r) => ({ label: r.sku, value: Number(r.missing), sub: `precisa ${fmtNum(Number(r.needed))}`, tone: "danger" as const }))} />}
          </section>
        </div>
      )}

      <section className="grid grid-4" aria-label="Números do mês" style={{ marginTop: 16 }}>
        {s && <Link href="/app/pedidos?status=enviado" className="stat" style={{ textDecoration: "none" }}>
          <div className="label">Enviados no mês</div><div className="value">{s.month.shipped}</div><div className="hint">{s.month.ready} separado(s) esperando</div></Link>}
        {d.stock && <Link href="/app/estoque" className="stat" style={{ textDecoration: "none" }}>
          <div className="label">Valor em estoque</div><div className="value money">{formatBRL(d.stock.value)}</div>
          <div className="hint">{d.stock.withoutCost ? `${d.stock.withoutCost} item(ns) ainda sem custo` : "pelo custo médio"}</div></Link>}
        {d.purchases && <Link href="/app/compras" className="stat" style={{ textDecoration: "none" }}>
          <div className="label">Compras no mês</div><div className="value money">{formatBRL(d.purchases.monthSpent)}</div>
          <div className="hint">{d.purchases.monthCount} nota(s) lançada(s)</div></Link>}
        {fin ? <Link href="/app/financeiro" className="stat" style={{ textDecoration: "none" }}>
          <div className="label">A receber</div><div className="value money">{formatBRL(fin.recOpen)}</div>
          <div className="hint">{fin.recLateN ? `${formatBRL(fin.recLate)} vencido` : `${formatBRL(fin.rec30)} nos próximos 30 dias`} · saldo {formatBRL(fin.cash)}</div></Link>
        : <Link href="/app/catalogo" className="stat" style={{ textDecoration: "none" }}>
          <div className="label">Itens no catálogo</div><div className="value">{ov.itens}</div><div className="hint">{ov.membros} pessoa(s) na equipe</div></Link>}
      </section>

      {(ov.empresas === 0 || ov.membros === 1) && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Primeiros passos</h2></div>
          <div className="stack">
            {ov.empresas === 0 && (
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Cadastre a empresa (CNPJ) que vende e fabrica.</span>
                {can(t, "company.manage") && <Link className="btn btn-accent btn-sm" href="/app/empresas/nova">Cadastrar empresa</Link>}
              </div>
            )}
            {ov.membros === 1 && can(t, "team.manage") && (
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Convide quem vai operar com você (cada um com o papel certo).</span>
                <Link className="btn btn-ghost btn-sm" href="/app/equipe">Convidar equipe</Link>
              </div>
            )}
          </div>
        </section>
      )}

      {d.margin && d.margin.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Margem por produto</h2><span className="badge info">antes de taxas, frete e impostos</span></div>
          <div className="margins">
            {d.margin.map((k) => (
              <div key={k.sku} className="margin-row">
                <div className="margin-name"><b>{k.name}</b><small>{formatBRL(k.price)}{k.estimated ? " · com custo de referência" : ""}</small></div>
                {k.cost === null ? <div className="muted small">Falta custo: {k.missing.join(", ")}</div> : <>
                  <div className="margin-bar" role="img" aria-label={`custo ${formatBRL(k.cost)}, margem ${formatBRL(k.margin!)}`}>
                    <span className="cost" style={{ flexGrow: Number(k.cost) }}>{formatBRL(k.cost)}</span>
                    <span className="gain" style={{ flexGrow: Math.max(0, Number(k.margin)) }}>{formatBRL(k.margin!)}</span>
                  </div>
                  <b className={`margin-pct ${k.marginPct !== null && k.marginPct < 0 ? "bad" : ""}`}>{k.marginPct === null ? "—" : `${fmtNum(k.marginPct)}%`}</b>
                </>}
              </div>
            ))}
          </div>
          <p className="muted small" style={{ marginTop: 10 }}>Custo = custo médio de compra (revenda) ou a composição: pacote = sachê + ficha + Guardião; kit = pacotes; cada produto vendido sozinho leva a embalagem de envio do pedido (Configurações › Expedição). Taxa do Mercado Pago, etiqueta e
            impostos entram na Etapa 4 (financeiro).</p>
        </section>
      )}
    </>
  );
}
