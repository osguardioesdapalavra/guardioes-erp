import { closeCommissionsAction } from "@/app/actions/commercial";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { todayIn } from "@/server/lib/dates";
import { formatBRL } from "@/server/lib/money";
import { commissionsOfMonth } from "@/server/modules/commercial/commercial";
import { requireTenant } from "@/server/web/session";
import { ComTabs, MonthNav, monthLabel } from "../tabs";

export const metadata = { title: "Comissões" };

export default async function Page({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const current = todayIn(t.timezone).slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(sp.mes ?? "") && sp.mes! <= current ? sp.mes! : current;
  const rows = await commissionsOfMonth(t, month);
  const open = month < current && rows.some((r) => !r.closed && r.amount > 0n);
  const total = rows.reduce((a, r) => a + (r.closed ? BigInt(Math.round(Number(r.closed.amount) * 100)) : r.amount), 0n);
  return (
    <>
      <div className="page-head">
        <div><h1>Comissões</h1><p>% de cada vendedor sobre as vendas confirmadas do mês (sem frete), pedido a pedido; pedido grande usa a faixa do vendedor, se houver. No dia 1 o sistema fecha o mês anterior e lança no Financeiro, a pagar no dia 10.</p></div>
        <MonthNav month={month} current={current} base="/app/comercial/comissoes" />
      </div>
      <ComTabs on="comissoes" month={sp.mes} />
      <section className="card">
        <div className="card-head"><h2>{monthLabel(month)}{month === current ? " · prévia (o mês ainda não acabou)" : ""}</h2><b>{formatBRL(total)}</b></div>
        {rows.length === 0 ? <div className="empty"><h3>Nenhum vendedor com comissão</h3><p>Defina o % no cadastro do vendedor (Comercial › Vendedores).</p></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Vendedor</th><th>Pedidos</th><th>Vendas (sem frete)</th><th>%</th><th>Comissão</th><th>Situação</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.seller.id}>
                <td><b>{r.seller.name}</b></td><td>{r.closed?.orders ?? r.orders}</td>
                <td className="money">{r.closed ? formatBRL(BigInt(Math.round(Number(r.closed.base) * 100))) : formatBRL(r.base)}</td>
                <td>{(r.closed?.pct ?? r.pct).replace(".", ",")}%{!r.closed && r.tiered > 0 && <div className="muted small">{r.tiered} pedido(s) na faixa maior</div>}</td>
                <td className="money"><b>{r.closed ? formatBRL(BigInt(Math.round(Number(r.closed.amount) * 100))) : formatBRL(r.amount)}</b></td>
                <td>{r.closed ? <span className={`badge ${r.closed.status === "liquidado" ? "ok" : "warn"}`}>{r.closed.status === "liquidado" ? "Paga" : `Fechada · vence ${r.closed.due?.split("-").reverse().join("/") ?? ""}`}</span>
                  : month === current ? <span className="badge info">Prévia</span> : r.amount > 0n ? <span className="badge warn">A fechar</span> : <span className="muted">—</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {open && can(t, "finance.manage") && (
          <ActionForm action={closeCommissionsAction}><input type="hidden" name="month" value={month} />
            <p className="muted small">A rotina do dia 1 fecha sozinha. Se precisar fechar agora:</p><Submit className="btn btn-primary">Fechar comissões de {monthLabel(month)}</Submit></ActionForm>
        )}
      </section>
    </>
  );
}
