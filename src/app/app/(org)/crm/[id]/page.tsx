import Link from "next/link";
import { notFound } from "next/navigation";
import { NoAccess } from "@/app/ui/no-access";
import { isDomainError } from "@/server/lib/errors";
import { formatBRL } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { SITUATIONS } from "@/server/modules/commercial/carteira";
import { crmPoint, STAGES } from "@/server/modules/crm/crm";
import { requireTenant } from "@/server/web/session";
import { StageForm, TaskDialog, TaskDone, VisitDialog } from "../forms";
import { CrmTabs } from "../tabs";

export const metadata = { title: "CRM · Ponto de venda" };

const br = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}${d.slice(0, 4) !== new Date().toISOString().slice(0, 4) ? `/${d.slice(2, 4)}` : ""}` : "—");
const ICON = { pedido: "🧾", visita: "📍", tarefa: "✅" } as const;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await crmPoint(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const manage = can(t, "crm.manage");
  const { point: p, a, g } = d;
  const sit = d.isProspect ? null : d.lateRhythm ? { label: "Atrasou o ritmo", badge: "danger" } : SITUATIONS[a.situation];
  return (
    <>
      <div className="page-head">
        <div>
          <p className="muted small" style={{ margin: 0 }}><Link href="/app/crm">← Hoje</Link></p>
          <h1>{p.name}</h1>
          <p>{[p.segment, p.city && `${p.city}${p.uf ? ` - ${p.uf}` : ""}`, p.seller && `vendedor: ${p.seller}`].filter(Boolean).join(" · ") || "sem tipo e cidade"}
            {" "}{d.isProspect ? <span className="badge info">Prospect · {p.crmStage ? STAGES[p.crmStage] : "—"}</span> : sit && <span className={`badge ${sit.badge}`}>{sit.label}</span>}</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {p.wa && <a className="btn btn-ghost" href={p.wa} target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>}
          {p.phone && <a className="btn btn-ghost" href={`tel:+55${p.phone}`}>📞 Ligar</a>}
          {p.address && <a className="btn btn-ghost" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${p.address}, Brasil`)}`} target="_blank" rel="noopener noreferrer">🧭 Ir</a>}
          {manage && <VisitDialog customerId={p.id} name={p.name} className="btn btn-primary" prospect={d.isProspect} />}
        </div>
      </div>
      <CrmTabs on="ponto" team={can(t, "crm.team")} />

      {d.isProspect ? (
        <section className="crm-kpis" aria-label="Prospect">
          <div className="tile"><div className="label">Etapa</div><div className="value sm">{p.crmStage ? STAGES[p.crmStage] : "—"}</div>
            <div className="hint">ainda não comprou · o 1º pedido mínimo é 2 caixas (30 pacotinhos)</div></div>
          <div className="tile"><div className="label">Contatos</div><div className="value sm">{d.timeline.filter((e) => e.kind === "visita").length}</div>
            <div className="hint">{d.timeline.find((e) => e.kind === "visita") ? `último em ${br(d.timeline.find((e) => e.kind === "visita")!.at.slice(0, 10))}` : "nenhum ainda"}</div></div>
          {manage && <div className="tile"><StageForm id={p.id} stage={p.crmStage} /></div>}
        </section>
      ) : (
        <section className="crm-kpis" aria-label="Números do ponto">
          <div className="tile"><div className="label">Ritmo</div><div className="value sm">{a.orders >= 2 ? `a cada ~${a.gap} dias` : `${a.orders} pedido`}</div>
            <div className="hint">última compra {br(a.last)}{a.since !== null ? ` · há ${a.since} dias` : ""}</div></div>
          <div className={`tile ${a.nextOn && a.nextOn <= d.today ? "warn" : ""}`}><div className="label">Próxima reposição</div>
            <div className="value sm">{g.emptyOn ? br(g.emptyOn) : br(a.nextOn)}</div>
            <div className="hint">{g.emptyOn ? "pelo giro contado no balcão" : a.orders >= 2 ? "pelo ritmo de compra" : "estimativa de 30 dias (só 1 pedido)"}</div></div>
          <div className="tile"><div className="label">Giro no balcão</div><div className="value sm">{g.perWeek !== null ? `${g.perWeek}/semana` : "—"}</div>
            <div className="hint">{g.lastCount ? `${g.lastCount.left} pacotinhos em ${br(g.lastCount.day)}${g.onShelf !== null && g.perWeek !== null ? ` · ~${g.onShelf} hoje` : ""}` : "conte a caixa na próxima visita"}</div></div>
          <div className="tile"><div className="label">Compra por mês</div><div className="value sm">{a.perMonth} pac.</div>
            <div className="hint">nível {a.level ?? "—"} · média dos últimos 90 dias</div></div>
          <div className={`tile ${d.receivable.late > 0n ? "danger" : ""}`}><div className="label">A receber</div><div className="value sm">{formatBRL(d.receivable.open)}</div>
            <div className="hint">{d.receivable.late > 0n ? `${formatBRL(d.receivable.late)} vencido` : "nada vencido"}</div></div>
        </section>
      )}

      <div className="grid grid-2" style={{ marginTop: 14, alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h2>Próximas ações</h2>{manage && <TaskDialog customerId={p.id} today={d.today} />}</div>
          {d.openTasks.length === 0 ? <p className="muted">Nenhuma tarefa aberta. Ao registrar uma visita, escolha a próxima ação.</p> : (
            <ul className="crm-list compact">
              {d.openTasks.map((x) => (
                <li key={x.id} className="crm-item">
                  <div className="crm-main"><div className="crm-top"><span className={`badge ${x.dueOn < d.today ? "danger" : x.dueOn === d.today ? "warn" : ""}`}>{br(x.dueOn)}</span>
                    <span>{x.title}</span></div></div>
                  {manage && <div className="crm-actions"><TaskDone id={x.id} /></div>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <div className="card-head"><h2>Cadastro</h2>{can(t, "sales.read") && <Link className="btn btn-ghost btn-sm" href={`/app/clientes/${p.id}`}>Editar</Link>}</div>
          <dl className="crm-dl">
            <dt>Contato</dt><dd>{p.contactName ?? "—"}{p.phone ? ` · (${p.phone.slice(0, 2)}) ${p.phone.slice(2)}` : ""}</dd>
            <dt>Endereço</dt><dd>{p.address ?? "—"}</dd>
            <dt>Razão social</dt><dd>{p.legalName}</dd>
          </dl>
          {can(t, "sales.manage") ? <Link className="btn btn-accent btn-sm" href={`/app/pedidos/novo?cliente=${p.id}`}>Novo pedido</Link>
            : can(t, "crm.manage") && <Link className="btn btn-accent btn-sm" href={`/app/crm/pedidos?cliente=${p.id}`}>Tirar pedido</Link>}
        </section>
      </div>

      <section className="card" style={{ marginTop: 14 }}>
        <div className="card-head"><h2>Linha do tempo</h2><span className="muted small">pedidos do ERP + visitas e tarefas do CRM</span></div>
        {d.timeline.length === 0 ? <p className="muted">Nada ainda. Registre o primeiro contato.</p> : (
          <ul className="crm-timeline">
            {d.timeline.map((e, i) => (
              <li key={i} className={`ev-${e.kind}`}>
                <span className="ev-ico" aria-hidden>{ICON[e.kind]}</span>
                <div>
                  <div><b>{e.href ? <Link href={e.href}>{e.title}</Link> : e.title}</b> <span className="muted small">{br(e.at.slice(0, 10))}</span>
                    {e.status === "cancelado" && <span className="badge">cancelado</span>}</div>
                  {e.detail && <div className="small">{e.detail}</div>}
                  {e.photoId && <a href={`/api/v1/crm/fotos/${e.photoId}`} target="_blank" rel="noopener noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="ev-photo" src={`/api/v1/crm/fotos/${e.photoId}`} alt="Foto da caixa no balcão" loading="lazy" /></a>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
