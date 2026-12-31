import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { formatBRL } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { crmToday, REASONS } from "@/server/modules/crm/crm";
import { requireTenant } from "@/server/web/session";
import { TaskDone, VisitDialog } from "./forms";
import { CrmTabs } from "./tabs";

export const metadata = { title: "CRM · Hoje" };

const WD = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const wd = (d: string) => WD[new Date(`${d}T12:00:00Z`).getUTCDay()];

/** Rota no Google Maps (sem chave): sai de onde a pessoa está, até 10 paradas na ordem da lista. */
function mapsRoute(addresses: string[]) {
  const stops = addresses.slice(0, 10).map((a) => `${a}, Brasil`);
  const dest = stops.at(-1)!;
  const way = stops.slice(0, -1);
  const u = new URLSearchParams({ api: "1", travelmode: "driving", destination: dest });
  if (way.length) u.set("waypoints", way.join("|"));
  return `https://www.google.com/maps/dir/?${u}`;
}

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  const manage = can(t, "crm.manage");
  const { today, items, upcoming, summary: s, noSeller } = await crmToday(t);
  const byCity = new Map<string, typeof items>();
  for (const i of items) if (i.address) { const k = i.city ? `${i.city}${i.uf ? ` - ${i.uf}` : ""}` : "Sem cidade"; byCity.set(k, [...(byCity.get(k) ?? []), i]); }
  const noAddress = items.filter((i) => !i.address).length;
  return (
    <>
      <div className="page-head">
        <div><h1>Hoje</h1><p>{wd(today).replace(/^./, (c) => c.toUpperCase())}, {br(today)} · o que fazer agora, por prioridade: o combinado, quem vai precisar repor,
          quem ainda não fez o 2º pedido, quem atrasou o próprio ritmo e os prospects parados.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn btn-ghost" href="/app/crm/prospeccao">Prospecção</Link>
          {manage && !can(t, "sales.manage") && <Link className="btn btn-ghost" href="/app/crm/pedidos">Tirar pedido</Link>}
          {manage && <Link className="btn btn-accent" href="/app/crm/prospeccao?novo=1">+ Prospect</Link>}
        </div>
      </div>
      <CrmTabs on="hoje" team={can(t, "crm.team")} />
      {noSeller && <div className="alert warn" role="status">Seu usuário ainda não está ligado a um cadastro de vendedor, então a carteira está vazia.
        Peça ao escritório para ligar você em Comercial → Vendedores.</div>}

      <section className="crm-kpis" aria-label="Resumo">
        <div className={`tile ${s.tarefa ? "warn" : ""}`}><div className="label">Combinado</div><div className="value sm">{s.tarefa}</div><div className="hint">tarefas de hoje e atrasadas</div></div>
        <div className={`tile ${s.repor ? "warn" : ""}`}><div className="label">Repor</div><div className="value sm">{s.repor}</div><div className="hint">caixa esvaziando ou recompra em 3 dias</div></div>
        <div className={`tile ${s.segundo ? "warn" : ""}`}><div className="label">2º pedido</div><div className="value sm">{s.segundo}</div><div className="hint">compraram 1 vez e ainda não voltaram</div></div>
        <div className={`tile ${s.atrasado ? "danger" : ""}`}><div className="label">Atrasou o ritmo</div><div className="value sm">{s.atrasado}</div><div className="hint">passou do intervalo normal deles</div></div>
        <div className="tile"><div className="label">Prospects</div><div className="value sm">{s.prospects}</div><div className="hint">{s.prospect} parados há 7+ dias · {s.visitsWeek} contato(s) na semana</div></div>
      </section>

      <section className="card" style={{ marginTop: 14 }}>
        <div className="card-head"><h2>Para fazer agora</h2><span className="muted small">{items.length} ponto(s)</span></div>
        {items.length === 0 ? (
          <div className="empty"><h3>Nada pendente para hoje 🙌</h3>
            <p className="muted">Bom dia para prospectar: adicione lojas da cidade da rota em <Link href="/app/crm/prospeccao">Prospecção</Link>.</p></div>
        ) : (
          <ul className="crm-list">
            {items.map((i) => (
              <li key={`${i.id}-${i.taskId ?? i.reason}`} className={`crm-item r-${i.reason}`}>
                <div className="crm-main">
                  <div className="crm-top">
                    <span className={`badge ${REASONS[i.reason].badge}`}>{REASONS[i.reason].label}{i.reason === "tarefa" && i.due && i.due < today ? ` · desde ${br(i.due)}` : ""}</span>
                    <Link href={`/app/crm/${i.id}`} className="crm-name">{i.name}</Link>
                  </div>
                  <div className="crm-detail">{i.detail}</div>
                  <div className="muted small">{[i.city, i.segment].filter(Boolean).join(" · ") || "sem cidade"}
                    {i.late > 0n && <> · <b style={{ color: "var(--danger)" }}>{formatBRL(i.late)} vencido</b></>}</div>
                </div>
                <div className="crm-actions">
                  {i.wa && <a className="btn btn-ghost btn-sm" href={i.wa} target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>}
                  {manage && <VisitDialog customerId={i.id} name={i.name} prospect={i.reason === "prospect"} />}
                  {manage && i.taskId && <TaskDone id={i.taskId} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {byCity.size > 0 && (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h2>Rota por cidade</h2><span className="muted small">abre no Google Maps saindo de onde você está, na ordem de prioridade</span></div>
          <ul className="crm-route">
            {[...byCity.entries()].sort((a, b) => b[1].length - a[1].length).map(([city, list]) => (
              <li key={city}>
                <div><b>{city}</b> <span className="muted small">{list.length} parada(s)</span>
                  <div className="muted small">{list.map((x) => x.name).join(" → ")}</div></div>
                <a className="btn btn-ghost btn-sm" href={mapsRoute(list.map((x) => x.address!))} target="_blank" rel="noopener noreferrer">🧭 Abrir rota</a>
              </li>
            ))}
          </ul>
          {noAddress > 0 && <p className="muted small">{noAddress} ponto(s) sem endereço ficam fora da rota: complete o cadastro.</p>}
        </section>
      )}

      {upcoming.length > 0 && (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card-head"><h2>Próximos 7 dias</h2><span className="muted small">tarefas já combinadas</span></div>
          <ul className="crm-list compact">
            {upcoming.map((u) => (
              <li key={u.taskId} className="crm-item">
                <div className="crm-main"><div className="crm-top"><span className="badge">{wd(u.due).slice(0, 3)} {br(u.due)}</span>
                  <Link href={`/app/crm/${u.id}`} className="crm-name">{u.name}</Link></div>
                  <div className="crm-detail">{u.detail}</div></div>
                {manage && <div className="crm-actions"><TaskDone id={u.taskId!} /></div>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
