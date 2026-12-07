import Link from "next/link";
import { markNoticesAction } from "@/app/actions/workspace";
import { ActionForm, Submit } from "@/app/ui/forms";
import { myNotices } from "@/server/modules/workspace/notices";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Avisos" };
const TABS = [["nao-lidos", "Não lidos"], ["urgentes", "Urgentes"], ["lidos", "Lidos"]] as const;

/** Avisos: o que pede atenção. Cada pessoa marca os seus como lidos; quando a situação muda, o aviso volta. */
export default async function Page({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const t = await requireTenant();
  const sp = await searchParams;
  const ver = TABS.some(([k]) => k === sp.ver) ? sp.ver! : "nao-lidos";
  const all = await myNotices(t);
  const list = ver === "lidos" ? all.filter((n) => n.read) : ver === "urgentes" ? all.filter((n) => n.urgent && !n.read) : all.filter((n) => !n.read);
  const count = { "nao-lidos": all.filter((n) => !n.read).length, urgentes: all.filter((n) => n.urgent && !n.read).length, lidos: all.filter((n) => n.read).length };
  return (
    <>
      <div className="page-head">
        <div><h1>Avisos</h1><p>Tudo o que pede atenção: pedidos parados, contas vencendo, acertos atrasados, estoque baixo. Você só vê o que é da sua área.</p></div>
        {ver !== "lidos" && list.length > 0 && (
          <ActionForm action={markNoticesAction}>{list.map((n) => <input key={n.key} type="hidden" name="key" value={n.key} />)}
            <Submit className="btn btn-ghost">Marcar todos como lidos</Submit></ActionForm>
        )}
      </div>
      <nav className="tabs" aria-label="Avisos" style={{ marginBottom: 16 }}>
        {TABS.map(([k, label]) => <Link key={k} href={`/app/avisos?ver=${k}`} className={ver === k ? "on" : ""} aria-current={ver === k ? "page" : undefined}>
          {label}{count[k] ? ` (${count[k]})` : ""}</Link>)}
      </nav>
      <section className="card">
        {list.length === 0 ? <div className="empty"><h3>{ver === "lidos" ? "Nada lido ainda" : "Tudo em dia"}</h3><p>{ver === "lidos" ? "Os avisos que você marcar aparecem aqui." : "Nenhum aviso pedindo atenção agora."}</p></div> : (
          <ul className="notices">{list.map((n) => (
            <li key={n.key} className={n.urgent ? "urgent" : ""}>
              <div><span className="badge">{n.area}</span>{n.urgent && <span className="badge danger" style={{ marginLeft: 6 }}>urgente</span>}
                <b>{n.title}</b><small>{n.text}</small></div>
              <div className="row" style={{ gap: 6 }}>
                <Link className="btn btn-primary btn-sm" href={n.href}>{n.cta}</Link>
                <ActionForm action={markNoticesAction}><input type="hidden" name="key" value={n.key} />{n.read && <input type="hidden" name="read" value="0" />}
                  <Submit className="btn btn-ghost btn-sm">{n.read ? "Marcar como não lido" : "Marcar como lido"}</Submit></ActionForm>
              </div>
            </li>
          ))}</ul>
        )}
      </section>
    </>
  );
}
