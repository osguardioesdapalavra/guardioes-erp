import Link from "next/link";
import { forgotAction } from "@/app/actions/auth";
import { ActionForm, Field, Submit } from "@/app/ui/forms";

export const metadata = { title: "Recuperar senha" };

export default function Page() {
  return (
    <>
      <h2>Recuperar senha</h2>
      <p>Informe o e-mail da conta. Enviaremos um link de uso único, válido por 1 hora.</p>
      <ActionForm action={forgotAction}>
        <Field name="email" label="E-mail" type="email" autoComplete="email" required autoFocus />
        <Submit pendingText="Enviando…">Enviar link</Submit>
      </ActionForm>
      <div className="auth-links"><Link href="/entrar">Voltar para Entrar</Link></div>
    </>
  );
}

