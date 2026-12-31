import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { formatBRL } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { couponReport } from "@/server/modules/insights/finance-insights";
import { requireTenant } from "@/server/web/session";
import { FinTabs } from "../tabs";

export const metadata = { title: "Cupons" };

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mName = (m: string) => { const [y, mo] = m.split("-").map(Number); return `${MONTHS[mo - 1]} de ${y}`; };
const shift = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };

export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const { m } = await searchParams;
  const r = await couponReport(t, m);
  const href = (mm: string) => `/app/financeiro/cupons${mm === r.today.slice(0, 7) ? "" : `?m=${mm}`}`;
  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1><p>Quanto cada cupom do site deu de desconto no mês: no produto (sai da receita) e no frete (frete que a gente pagou pelo cliente).</p></div>
      </div>
      <FinTabs on="visao" />
      <p className="muted small" style={{ margin: "-6px 0 10px" }}><Link href="/app/financeiro/visao">← Visão geral</Link></p>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <div className="month-nav">
          <Link className="btn btn-ghost btn-sm" href={href(shift(r.month, -1))} aria-label="Mês anterior">‹</Link>
          <b>{mName(r.month).replace(/^./, (x) => x.toUpperCase())}</b>
          <Link className="btn btn-ghost btn-sm" href={href(shift(r.month, 1))} aria-label="Próximo mês">›</Link>
        </div>
      </div>
      <section className="fin-kpis" aria-label="Resumo dos cupons">
        <div className="tile"><div className="label">Pedidos com cupom</div><div className="value sm">{r.tot.orders}</div><div className="hint">{formatBRL(r.tot.revenue)} recebidos</div></div>
        <div className="tile"><div className="label">Desconto no produto</div><div className="value sm">{formatBRL(r.tot.product)}</div><div className="hint">dedução da receita</div></div>
        <div className="tile"><div className="label">Desconto no frete</div><div className="value sm">{formatBRL(r.tot.freight)}</div><div className="hint">frete subsidiado</div></div>
        <div className="tile"><div className="label">Total dado</div><div className="value sm">{formatBRL(r.tot.product + r.tot.freight)}</div><div className="hint">produto + frete</div></div>
      </section>
      <section className="card" style={{ marginTop: 16 }}>
        {r.list.length === 0 ? <div className="empty"><h3>Nenhum pedido pago com cupom neste mês</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Cupom</th><th>Desconto</th><th className="num">Pedidos</th><th className="num">No produto</th><th className="num">No frete</th><th className="num">Total dado</th><th className="num">Recebido</th></tr></thead>
            <tbody>{r.list.map((c) => (
              <tr key={c.code}>
                <td className="mono"><b>{c.code}</b>{c.partner && <span className="sub">Embaixador: {c.partner}</span>}{c.active === false && <span className="sub">desativado</span>}</td>
                <td>{c.label}</td>
                <td className="num">{c.orders}</td>
                <td className="num">{formatBRL(c.product)}</td>
                <td className="num">{formatBRL(c.freight)}</td>
                <td className="num"><b>{formatBRL(c.product + c.freight)}</b></td>
                <td className="num">{formatBRL(c.revenue)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
