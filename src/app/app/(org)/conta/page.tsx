import Link from "next/link";
import { changePasswordAction, revokeSessionAction } from "@/app/actions/auth";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { listSessions } from "@/server/modules/identity/identity";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Minha conta" };

function device(ua: string | null) {
  if (!ua) return "Dispositivo desconhecido";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Outro";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "Navegador";
  return `${br} · ${os}`;
}

export default async function Page() {
  const t = await requireTenant();
  const sessions = await listSessions(t.userId);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Minha conta</div>
      <div className="page-head"><div><h1>Minha conta</h1><p>{t.session.user.name} · {t.session.user.email}</p></div></div>
      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>Trocar senha</h2></div>
          <ActionForm action={changePasswordAction} resetOnOk>
            <Field name="current" label="Senha atual" type="password" autoComplete="current-password" required />
            <Field name="password" label="Nova senha" type="password" autoComplete="new-password" required
              help="Mínimo de 10 caracteres, com letras e números." />
            <Field name="password2" label="Repita a nova senha" type="password" autoComplete="new-password" required />
            <div><Submit>Trocar senha</Submit></div>
          </ActionForm>
        </section>
        <section className="card">
          <div className="card-head"><h2>Sessões abertas</h2></div>
          <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {sessions.map((s) => (
              <li key={s.id} className="row" style={{ justifyContent: "space-between" }}>
                <span>
                  <b>{device(s.userAgent)}</b>{s.id === t.session.sessionId && <span className="badge ok" style={{ marginLeft: 6 }}>esta</span>}
                  <span className="sub muted small">último uso {fmt.format(s.lastSeenAt)}{s.ip ? ` · ${s.ip}` : ""}</span>
                </span>
                {s.id !== t.session.sessionId && (
                  <form action={revokeSessionAction}>
                    <input type="hidden" name="sessionId" value={s.id} />
                    <button className="btn btn-ghost btn-sm">Encerrar</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          <p className="muted small" style={{ marginTop: 12 }}>Verificação em duas etapas (2FA) chega na próxima entrega.</p>
        </section>
      </div>
    </>
  );
}

