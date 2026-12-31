import Link from "next/link";
import { redirect } from "next/navigation";
import { NoAccess } from "@/app/ui/no-access";
import { formatBRL } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { mySales } from "@/server/modules/crm/crm";
import { requireTenant } from "@/server/web/session";
import { CrmTabs } from "../tabs";

export const metadata = { title: "CRM · Minhas vendas" };
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const prev = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };
const next = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };

/** Vendedor: as vendas, a comissão e a meta dele no mês. Nada de ranking nem números dos outros. */
export default async function Page({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  if (can(t, "crm.team")) redirect("/app/comercial");
  const r = await mySales(t, (await searchParams).mes);
  return (
    <>
      <div className="page-head"><div><h1>Minhas vendas</h1><p>Pedidos da sua carteira no mês, sem frete (faturado conta desde que é lançado; cancelado sai). A comissão é a estimativa pela sua regra; o valor final sai no fechamento do mês.</p></div></div>
      <CrmTabs on="vendas" team={false} />
      {!r.restricted ? null : r.noSeller ? <div className="alert warn" role="status">Seu usuário ainda não está ligado a um cadastro de vendedor. Peça ao escritório para ligar você em Comercial → Vendedores.</div> : (
        <>
          <div className="row" style={{ gap: 8, margin: "4px 0 12px", alignItems: "center" }}>
            <Link className="btn btn-ghost btn-sm" href={`/app/crm/vendas?mes=${prev(r.month)}`}>←</Link>
            <b>{MESES[Number(r.month.slice(5)) - 1]} de {r.month.slice(0, 4)}</b>
            {!r.isCurrent && <Link className="btn btn-ghost btn-sm" href={`/app/crm/vendas?mes=${next(r.month)}`}>→</Link>}
          </div>
          <section className="crm-kpis" aria-label="Resumo do mês">
            <div className="tile"><div className="label">Vendido</div><div className="value sm">{formatBRL(r.faturamento)}</div><div className="hint">{r.pedidos} pedido(s)</div></div>
            <div className="tile"><div className="label">Pacotinhos</div><div className="value sm">{r.pacotes}</div><div className="hint">nos pedidos do mês</div></div>
            <div className="tile"><div className="label">Clientes</div><div className="value sm">{r.clientes}</div><div className="hint">{r.novos} novo(s) no mês</div></div>
            <div className="tile ok"><div className="label">Comissão estimada</div><div className="value sm">{formatBRL(r.commission)}</div>
              <div className="hint">{r.seller ? `${r.seller.pct.replace(".", ",")}%${(r.seller.tiers ?? []).map((x) => ` · ${x.fromPacks}+ pacotes: ${x.pct.replace(".", ",")}%`).join("")}` : ""}</div></div>
          </section>
          <section className="card" style={{ marginTop: 14 }}>
            <div className="card-head"><h2>Minhas metas</h2></div>
            {r.goals.length === 0 ? <p className="muted">Nenhuma meta sua neste mês.</p> : (
              <ul className="crm-list">{r.goals.map((g, i) => (
                <li key={i} className="crm-item"><div><b>{g.label}</b>
                  <div className="muted small">{g.money ? formatBRL(BigInt(g.done)) : g.done} de {g.money ? formatBRL(BigInt(g.target)) : g.target} · {g.pct}%</div>
                  <progress max={100} value={Math.min(100, g.pct)} style={{ width: "100%" }} aria-label={`${g.pct}% da meta`} /></div></li>
              ))}</ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
