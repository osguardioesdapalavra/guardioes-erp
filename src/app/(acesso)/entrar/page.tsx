import Link from "next/link";
import { redirect } from "next/navigation";
import { loginAction } from "@/app/actions/auth";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { getSession } from "@/server/web/session";

export const metadata = { title: "Entrar" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getSession()) redirect("/app");
  const { next = "/app" } = await searchParams;
  return (
    <>
      <h2>Entrar</h2>
      <p>Acesse a gestão da sua operação.</p>
      <ActionForm action={loginAction}>
        <input type="hidden" name="next" value={next} />
        <Field name="email" label="E-mail" type="email" autoComplete="email" required autoFocus />
        <Field name="password" label="Senha" type="password" autoComplete="current-password" required />
        <Submit pendingText="Entrando…">Entrar</Submit>
      </ActionForm>
      <div className="auth-links">
        <Link href="/recuperar-senha">Esqueci minha senha</Link>
        <Link href="/criar-conta">Criar conta da empresa</Link>
      </div>
    </>
  );
}

