import Link from "next/link";
import { resetAction } from "@/app/actions/auth";
import { ActionForm, Field, Submit } from "@/app/ui/forms";

export const metadata = { title: "Nova senha" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  return (
    <>
      <h2>Criar nova senha</h2>
      <p>Depois de salvar, todas as sessões abertas serão encerradas.</p>
      <ActionForm action={resetAction}>
        <input type="hidden" name="token" value={token} />
        <Field name="password" label="Nova senha" type="password" autoComplete="new-password" required
          help="Mínimo de 10 caracteres, com letras e números." />
        <Field name="password2" label="Repita a nova senha" type="password" autoComplete="new-password" required />
        <Submit>Salvar nova senha</Submit>
      </ActionForm>
      <div className="auth-links"><Link href="/entrar">Ir para Entrar</Link></div>
    </>
  );
}

