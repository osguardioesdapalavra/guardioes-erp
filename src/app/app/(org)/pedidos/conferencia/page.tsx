import Link from "next/link";
import { retrySiteAction, runCheckAction } from "@/app/actions/site";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { lastSiteChecks, type SiteCheck } from "@/server/modules/sales/site-check";
import { siteOutboxSummary } from "@/server/modules/sales/site-outbox";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Conferência site × ERP" };

const LISTS: { k: keyof SiteCheck; label: string; help: string }[] = [
  { k: "onlySite", label: "Pagos no site e fora do ERP", help: "A importação não trouxe (veja os avisos da importação em Pedidos › Importar vendas)." },
  { k: "onlyErp", label: "No ERP e não pagos no site", help: "Estornado no site ou importado por engano." },
  { k: "shippedSiteOnly", label: "Enviados no site e não no ERP", help: "Marcado no /pedidos: o ERP copia sozinho; se ficou aqui, faltou estoque para baixar." },
  { k: "shippedErpOnly", label: "Enviados no ERP e não no site", help: "O site ainda não recebeu o envio (fila) ou alguém desfez no /pedidos." },
  { k: "trackingDiff", label: "Rastreio diferente", help: "O rastreio do ERP vale; marque enviado de novo com o código certo se precisar." },
];

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const [checks, queue] = await Promise.all([lastSiteChecks(t, 15), siteOutboxSummary(t)]);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const last = checks[0];
  const c = last?.data as SiteCheck | undefined;
  const manage = can(t, "sales.manage");
  const Row = ({ label, s, e }: { label: string; s: number; e: number }) => (
    <div className="tile"><div className="label">{label}</div>
      <div className="value sm" style={{ color: s === e ? "var(--ok)" : "var(--danger)" }}>{s} · {e}</div>
      <div className="hint">site · ERP {s === e ? "✓" : "≠"}</div></div>
  );
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / Conferência</div>
      <div className="page-head">
        <div><h1>Conferência site × ERP</h1>
          <p>Durante a transição o ERP confere sozinho a cada 5 minutos se os pedidos pagos e enviados são os mesmos no site e aqui. Se algo não bater, aparece em vermelho no sino.</p></div>
        {manage && <ActionForm action={runCheckAction}><Submit pendingText="Conferindo…">Conferir agora</Submit></ActionForm>}
      </div>
      {!c ? <section className="card"><div className="empty"><h3>Ainda não conferido</h3><p>Clique em Conferir agora.</p></div></section> : (
        <>
          <div className={`alert ${c.ok ? "ok" : "error"}`} style={{ marginBottom: 12 }}>
            {c.ok ? "Tudo batendo entre o site e o ERP." : "Há diferenças entre o site e o ERP: veja abaixo."} <span className="muted small">Conferido em {fmt.format(last.checkedAt)}.</span>
          </div>
          <section className="fin-kpis" aria-label="Números">
            <Row label="Pedidos pagos" s={c.site.paid} e={c.erp.paid} />
            <Row label="Enviados" s={c.site.shipped} e={c.erp.shipped} />
            <div className="tile"><div className="label">A enviar no ERP</div><div className="value sm">{c.erp.toShip}</div><div className="hint">{c.erp.packsToShip} pacotes</div></div>
            <div className="tile"><div className="label">Fila para o site</div><div className="value sm" style={{ color: c.outboxOld ? "var(--danger)" : undefined }}>{c.outboxPending}</div>
              <div className="hint">{c.outboxOld ? `${c.outboxOld} há mais de 1 h` : "pendentes"}</div></div>
          </section>
          {LISTS.map(({ k, label, help }) => {
            const refs = c[k] as string[];
            return refs.length ? (
              <section className="card" key={k} style={{ marginTop: 12 }}>
                <div className="card-head"><h2>{label} <span className="badge danger">{refs.length}</span></h2></div>
                <p className="muted small">{help}</p>
                <p className="mono">{refs.map((r, i) => <span key={r}>{i ? ", " : ""}<Link href={`/app/pedidos?q=${r}`}>{r}</Link></span>)}</p>
              </section>
            ) : null;
          })}
        </>
      )}
      {queue.pending.length > 0 && (
        <section className="card" style={{ marginTop: 12 }}>
          <div className="card-head"><h2>Fila ERP → site</h2>
            {manage && <ActionForm action={retrySiteAction}><Submit className="btn btn-ghost btn-sm" pendingText="Mandando…">Mandar agora</Submit></ActionForm>}</div>
          <div className="table-wrap"><table>
            <thead><tr><th>Pedido</th><th>O quê</th><th>Desde</th><th className="num">Tentativas</th><th>Último erro</th></tr></thead>
            <tbody>{queue.pending.map((x, i) => (
              <tr key={i}><td className="mono">{x.orderId ? <Link href={`/app/pedidos/${x.orderId}`}>{x.ref}</Link> : x.ref}</td><td>{x.action}</td>
                <td>{fmt.format(x.createdAt)}</td><td className="num">{x.attempts}</td><td className="small">{x.lastError ?? "—"}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
      {checks.length > 1 && (
        <section className="card" style={{ marginTop: 12 }}>
          <div className="card-head"><h2>Histórico</h2></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Quando</th><th>Resultado</th><th className="num">Pagos site · ERP</th><th className="num">Enviados site · ERP</th></tr></thead>
            <tbody>{checks.map((x) => { const d = x.data as SiteCheck; return (
              <tr key={x.id}><td>{fmt.format(x.checkedAt)}</td><td><span className={`badge ${x.ok ? "ok" : "danger"}`}>{x.ok ? "batendo" : "diferença"}</span></td>
                <td className="num">{d.site.paid} · {d.erp.paid}</td><td className="num">{d.site.shipped} · {d.erp.shipped}</td></tr>
            ); })}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}
