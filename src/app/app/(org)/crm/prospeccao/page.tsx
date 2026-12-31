import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { crmProspects, STAGES, type Stage } from "@/server/modules/crm/crm";
import { requireTenant } from "@/server/web/session";
import { ProspectDialog, StageForm, VisitDialog } from "../forms";
import { CrmTabs } from "../tabs";

export const metadata = { title: "CRM · Prospecção" };

const COLS: Stage[] = ["lista", "contato", "amostra", "negociando"];
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default async function Page({ searchParams }: { searchParams: Promise<{ novo?: string; cidade?: string; perdidos?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  const manage = can(t, "crm.manage");
  const sp = await searchParams;
  const { list, apps, segments } = await crmProspects(t);
  const cities = [...new Set(list.map((p) => p.city).filter(Boolean) as string[])].sort();
  const city = sp.cidade && cities.includes(sp.cidade) ? sp.cidade : null;
  const rows = city ? list.filter((p) => p.city === city) : list;
  const lost = rows.filter((p) => p.crmStage === "perdido");
  return (
    <>
      <div className="page-head">
        <div><h1>Prospecção</h1><p>Lojas que ainda não compraram, por etapa. Quando fizerem o 1º pedido, saem daqui sozinhas e vão para a carteira.
          Meta do plano: 2 caixas no 1º pedido e o 2º pedido em até ~30 dias.</p></div>
        {manage && <ProspectDialog segments={segments} autoOpen={sp.novo ? 1 : false} />}
      </div>
      <CrmTabs on="prospeccao" team={can(t, "crm.team")} />

      {apps > 0 && <div className="alert warn" style={{ marginBottom: 12 }}>
        {apps} pedido(s) de cadastro pelo Portal do Lojista esperando análise. <Link href="/app/comercial/revendedores">Ver pedidos</Link></div>}

      {cities.length > 1 && (
        <div className="chips-row" style={{ marginBottom: 12 }} role="group" aria-label="Cidade">
          <Link className={`pill ${!city ? "on" : ""}`} href="/app/crm/prospeccao">Todas</Link>
          {cities.map((c) => <Link key={c} className={`pill ${city === c ? "on" : ""}`} href={`/app/crm/prospeccao?cidade=${encodeURIComponent(c)}`}>{c}</Link>)}
        </div>
      )}

      {rows.length === 0 ? (
        <section className="card"><div className="empty"><h3>Nenhum prospect ainda</h3>
          <p className="muted">Comece pelas lojas das cidades da rota: livrarias cristãs, lojas de brinquedo, papelarias, igrejas com loja e postos.</p></div></section>
      ) : (
        <div className="crm-board">
          {COLS.map((col) => {
            const cs = rows.filter((p) => p.crmStage === col);
            return (
              <section key={col} className="crm-col" aria-label={STAGES[col]}>
                <div className="crm-col-head"><b>{STAGES[col]}</b><span className="badge">{cs.length}</span></div>
                {cs.map((p) => (
                  <article key={p.id} className="crm-card">
                    <Link href={`/app/crm/${p.id}`} className="crm-name">{p.name}</Link>
                    <div className="muted small">{[p.city, p.segment].filter(Boolean).join(" · ") || "sem cidade"}</div>
                    <div className="small">{p.lastDay ? `${p.contacts} contato(s) · último ${br(p.lastDay)}${p.idle !== null && p.idle >= 7 ? ` (há ${p.idle} dias)` : ""}` : "sem contato ainda"}</div>
                    <div className="crm-actions">
                      {p.wa && <a className="btn btn-ghost btn-sm" href={p.wa} target="_blank" rel="noopener noreferrer">💬</a>}
                      {manage && <VisitDialog customerId={p.id} name={p.name} prospect className="btn btn-ghost btn-sm" />}
                    </div>
                    {manage && <details className="crm-move"><summary className="small">Mudar etapa</summary><StageForm id={p.id} stage={p.crmStage} /></details>}
                  </article>
                ))}
                {cs.length === 0 && <p className="muted small">—</p>}
              </section>
            );
          })}
        </div>
      )}

      {lost.length > 0 && (
        <section className="card" style={{ marginTop: 14 }}>
          <details open={sp.perdidos === "1"}>
            <summary><b>Perdidos ({lost.length})</b> <span className="muted small">com o motivo, para tentar de novo com novidade</span></summary>
            <ul className="crm-list compact">
              {lost.map((p) => (
                <li key={p.id} className="crm-item"><div className="crm-main"><Link href={`/app/crm/${p.id}`} className="crm-name">{p.name}</Link>
                  <div className="muted small">{[p.city, p.segment].filter(Boolean).join(" · ")} · {p.lostReason ?? "sem motivo"}</div></div></li>
              ))}
            </ul>
          </details>
        </section>
      )}
    </>
  );
}
