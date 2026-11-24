import Link from "next/link";
import { acceptInviteAction } from "@/app/actions/auth";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { findInvitation } from "@/server/modules/access/team";
import { getSession } from "@/server/web/session";

export const metadata = { title: "Convite" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  const inv = await findInvitation(token);
  if (!inv || !inv.valid) {
    return (
      <>
        <h2>Convite indisponível</h2>
        <p>Este convite não existe, expirou, foi cancelado ou já foi usado. Peça um novo a quem convidou você.</p>
        <div className="auth-links"><Link href="/entrar">Ir para Entrar</Link></div>
      </>
    );
  }
  const session = await getSession();
  const sameUser = session && session.user.email.toLowerCase() === inv.email.toLowerCase();
  return (
    <>
      <h2>Entrar em {inv.orgName}</h2>
      <p>Convite para <b>{inv.email}</b> como <b>{inv.roleName}</b>.</p>
      {session && !sameUser ? (
        <div className="alert warn">
          Você está conectado como {session.user.email}. Este convite é para {inv.email}: saia e entre com essa conta.
        </div>
      ) : (
        <ActionForm action={acceptInviteAction}>
          <input type="hidden" name="token" value={token} />
          {!session && (
            <>
              <p className="muted small">Crie seu acesso. Se você já tem conta com esse e-mail, <Link href={`/entrar?next=${encodeURIComponent(`/convite?token=${token}`)}`}>entre primeiro</Link>.</p>
              <Field name="name" label="Seu nome" autoComplete="name" required />
              <Field name="password" label="Crie uma senha" type="password" autoComplete="new-password" required
                help="Mínimo de 10 caracteres, com letras e números." />
            </>
          )}
          <Submit pendingText="Entrando…">Aceitar convite</Submit>
        </ActionForm>
      )}
    </>
  );
}

