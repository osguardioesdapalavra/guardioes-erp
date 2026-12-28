import Link from "next/link";
import { GoalBar, HBars, SplitBar, fmtNum } from "@/app/ui/charts";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL } from "@/server/lib/money";
import { commercialMonth } from "@/server/modules/commercial/commercial";
import { CHANNEL_FILTER_LABEL, type ChannelFilter } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { ComTabs, MonthNav, monthLabel } from "./tabs";

export const metadata = { title: "Comercial" };
const CH_COLORS = ["var(--navy-2)", "#8b6fe0", "#e59a3a", "var(--green)", "var(--pink)", "#8a91a8", "#3aa6b9"];
const vs = (a: number, b: number) => (b > 0 ? Math.round((a / b - 1) * 100) : null);
const STATUS: Record<string, [string, string]> = { acima: ["Acima do ritmo", "ok"], no_ritmo: ["No ritmo", "ok"], abaixo: ["Abaixo do ritmo", "danger"],
  nao_comecou: ["Não começou", "info"], encerrado: ["Encerrado", "info"] };

export default async function Page({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const d = await commercialMonth(t, sp.mes);
  const fmt = (money: boolean, v: number) => (money ? formatBRL(BigInt(Math.round(v))) : fmtNum(v));
  const T = d.totals, P = d.prev;
  const cmp = (a: number, b: number) => { const x = vs(a, b); return x === null ? "sem mês anterior" : `${x > 0 ? "+" : ""}${x}% vs. ${monthLabel(d.prevMonth).split(" ")[0]}`; };
  return (
    <>
      <div className="page-head">
        <div><h1>Comercial</h1><p>Metas, vendedores, canais e pontos de venda. Conta a venda confirmada: paga, faturada ou vendida no acerto do consignado.</p></div>
        <MonthNav month={d.month} current={d.today.slice(0, 7)} base="/app/comercial" />
      </div>
      <ComTabs on="visao" month={sp.mes} />

      <section className="grid grid-4" aria-label="Totais do mês">
        <div className="stat"><div className="label">Pacotes vendidos</div><div className="value">{fmtNum(T.pacotes)}</div><div className="hint">{cmp(T.pacotes, P.pacotes)}</div></div>
        <div className="stat"><div className="label">Faturamento</div><div className="value money">{formatBRL(T.faturamento)}</div><div className="hint">{cmp(Number(T.faturamento), Number(P.faturamento))}</div></div>
        <div className="stat"><div className="label">Pedidos · ticket médio</div><div className="value">{T.pedidos}</div><div className="hint">{formatBRL(T.ticket)} por pedido</div></div>
        <div className="stat"><div className="label">Clientes que compraram</div><div className="value">{T.clientes}</div><div className="hint">{T.novos} novo(s) · {d.points.active} de {d.points.total} pontos de venda</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Metas de {monthLabel(d.month)}</h2>
          {can(t, "sales.manage") && <Link className="btn btn-ghost btn-sm" href="/app/comercial/metas">Configurar metas</Link>}</div>
        {d.goals.length === 0 ? (
          <div className="empty"><h3>Nenhuma meta para este mês</h3><p>Defina a meta da empresa (ex.: pacotes vendidos no mês) e, se quiser, por vendedor, canal ou ponto de venda.</p>
            {can(t, "sales.manage") && <Link className="btn btn-accent" href="/app/comercial/metas">Criar a primeira meta</Link>}</div>
        ) : (
          <div className="goal-grid">
            {d.goals.map((g) => (
              <div key={g.goal.id} className="goal-card">
                <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                  <b>{g.label}</b>
                  {g.pace ? <span className={`badge ${STATUS[g.pace.status][1]}`}>{STATUS[g.pace.status][0]}</span>
                    : <span className={`badge ${g.done >= g.target ? "ok" : "warn"}`}>{g.pct}%</span>}
                </div>
                <div className="goal-num"><b>{fmt(g.money, g.done)}</b><span> de {fmt(g.money, g.target)}</span></div>
                <GoalBar done={g.done} target={g.target} expected={g.pace && d.isCurrent ? g.pace.expectedToday : undefined}
                  label={g.pace && d.isCurrent ? `hoje ${fmt(g.money, g.pace.expectedToday)}` : undefined} />
                {g.pace && <div className="muted small" style={{ marginTop: 6 }}>{g.pct}% da meta
                  {d.isCurrent && g.pace.perDay !== null ? ` · precisa ${fmt(g.money, g.pace.perDay)} por dia` : ""}
                  {d.isCurrent && g.pace.forecast !== null ? ` · previsão ${fmt(g.money, g.pace.forecast)}` : ""}</div>}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Vendedores</h2><Link className="muted small" href="/app/comercial/vendedores">Cadastro</Link></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Vendedor</th><th>Pacotes</th><th>Faturamento</th><th>Pedidos</th><th>Clientes</th><th>Meta</th><th>Comissão {d.isCurrent ? "prevista" : ""}</th></tr></thead>
          <tbody>{d.bySeller.map((s) => (
            <tr key={s.key || "none"}>
              <td><b>{s.name}</b>{s.seller && <div className="muted small">{s.seller.kind === "externo" ? "Externo" : "Interno"}{s.seller.region ? ` · ${s.seller.region}` : ""}</div>}</td>
              <td>{fmtNum(s.pacotes)}</td><td className="money">{formatBRL(s.faturamento)}</td><td>{s.pedidos}</td><td>{s.clientes}{s.novos ? <span className="muted small"> ({s.novos} novo)</span> : null}</td>
              <td>{s.goal ? <><b>{s.goal.pct}%</b> <span className="muted small">de {fmt(s.goal.money, s.goal.target)} {s.goal.money ? "" : "pac."}</span></> : <span className="muted">—</span>}</td>
              <td className="money">{s.seller ? `${formatBRL(s.commission)}` : "—"}{s.seller && Number(s.seller.commissionPct) > 0 && <span className="muted small"> ({s.seller.commissionPct.replace(".", ",")}%)</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card">
          <div className="card-head"><h2>Canais</h2></div>
          {d.byChannel.length === 0 ? <p className="muted">Nenhuma venda no mês.</p> : <>
            <SplitBar parts={d.byChannel.map((c, i) => ({ label: CHANNEL_FILTER_LABEL[c.key as ChannelFilter] ?? c.key, value: Number(c.faturamento), color: CH_COLORS[i % CH_COLORS.length], display: formatBRL(c.faturamento) }))} />
            <table style={{ marginTop: 12 }}><thead><tr><th>Canal</th><th>Pacotes</th><th>Pedidos</th><th>Faturamento</th></tr></thead>
              <tbody>{d.byChannel.map((c) => <tr key={c.key}><td><Link href={`/app/pedidos?canal=${c.key}`}>{CHANNEL_FILTER_LABEL[c.key as ChannelFilter] ?? c.key}</Link></td>
                <td>{fmtNum(c.pacotes)}</td><td>{c.pedidos}</td><td className="money">{formatBRL(c.faturamento)}</td></tr>)}
</tbody></table>
          </>}
        </section>
        <section className="card">
          <div className="card-head"><h2>Segmentos</h2></div>
          {d.bySegment.length === 0 ? <p className="muted">Nenhuma venda no mês.</p>
            : <HBars rows={d.bySegment.map((s) => ({ label: s.key, value: s.pacotes, sub: `${formatBRL(s.faturamento)} · ${s.clientes} cliente(s)` }))} />}
        </section>
      </div>

      <section className="card saida" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Saída de pacotes</h2><span className="muted small">não é venda: tudo o que saiu do estoque no mês</span></div>
        <div className="fin-kpis" style={{ marginTop: 0 }}>
          <div className="tile"><div className="label">Vendidos</div><div className="value sm">{fmtNum(d.outflow.vendidos)}</div>
            <div className="hint">{d.outflow.vendidosTotal !== d.outflow.vendidos ? `${fmtNum(d.outflow.vendidosTotal - d.outflow.vendidos)} de acerto já contados no consignado` : "os mesmos de Pacotes vendidos"}</div></div>
          <div className="tile"><div className="label">Brindes</div><div className="value sm">{fmtNum(d.outflow.brindes.pacotes)}</div>
            <div className="hint">cortesias e bonificações · R$ 0,00</div></div>
          <div className="tile"><div className="label">Consignado entregue</div><div className="value sm">{fmtNum(d.outflow.consignado.pacotes)}</div>
            <div className="hint">ainda a acertar · <Link href="/app/consignados">ver consignados</Link></div></div>
          <div className="tile accent"><div className="label">Total que saiu</div><div className="value sm">{fmtNum(d.outflow.total)}</div>
            <div className="hint">pacotinhos que foram embora</div></div>
        </div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card">
          <div className="card-head"><h2>Maiores clientes do mês</h2><Link className="muted small" href="/app/clientes">Todos os clientes</Link></div>
          {d.byCustomer.length === 0 ? <p className="muted">Nenhuma venda no mês.</p> : (
            <table><thead><tr><th>Cliente</th><th>Pacotes</th><th>Faturamento</th></tr></thead>
              <tbody>{d.byCustomer.map((c) => <tr key={c.key}><td>{c.customer ? <Link href={`/app/clientes/${c.key}`}>{c.name}</Link> : c.name}
                {c.customer?.segment && <div className="muted small">{c.customer.segment}</div>}</td><td>{fmtNum(c.pacotes)}</td><td className="money">{formatBRL(c.faturamento)}</td></tr>)}</tbody></table>
          )}
        </section>
        <section className="card">
          <div className="card-head"><h2>Pontos de venda sem compra no mês</h2><span className="muted small">{d.points.active} de {d.points.total} compraram</span></div>
          {d.points.total === 0 ? <p className="muted">Nenhum revendedor ou ponto de consignado cadastrado ainda. Em Clientes, marque como compra “Faturada” ou “Consignação”.</p>
            : d.points.idle.length === 0 ? <ul className="alerts"><li className="ok"><div><b>Todos compraram</b><small>Positivação de 100% no mês.</small></div></li></ul>
            : <ul className="plain">{d.points.idle.slice(0, 12).map((p) => <li key={p.id}><Link href={`/app/clientes/${p.id}`}>{p.name}</Link>
                {p.city && <span className="muted small"> · {p.city}{p.uf ? `/${p.uf}` : ""}</span>}</li>)}</ul>}
        </section>
      </div>
    </>
  );
}
