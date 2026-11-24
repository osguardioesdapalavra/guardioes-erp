import Link from "next/link";
import { redirect } from "next/navigation";
import { signupAction } from "@/app/actions/auth";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { getSession } from "@/server/web/session";
import { UFS } from "@/server/lib/documentos";

export const metadata = { title: "Criar conta" };

export default async function Page() {
  if (await getSession()) redirect("/app");
  return (
    <>
      <h2>Criar conta</h2>
      <p>Você será o Administrador da organização. Depois convida a equipe.</p>
      <ActionForm action={signupAction}>
        <fieldset className="stack">
          <legend>Você</legend>
          <Field name="name" label="Seu nome" autoComplete="name" required />
          <Field name="email" label="E-mail" type="email" autoComplete="email" required />
          <Field name="password" label="Senha" type="password" autoComplete="new-password" required
            help="Mínimo de 10 caracteres, com letras e números." />
          <Field name="password2" label="Repita a senha" type="password" autoComplete="new-password" required />
        </fieldset>
        <fieldset className="stack">
          <legend>Organização</legend>
          <Field name="orgName" label="Nome da organização" required placeholder="Ex.: Guardiões da Palavra"
            help="O grupo que reúne suas empresas (CNPJs), unidades e equipe." />
          <Field name="legalName" label="Primeira empresa: razão social" help="Opcional agora. Pode cadastrar depois." />
          <div className="grid grid-2">
            <Field name="cnpj" label="CNPJ" inputMode="text" placeholder="00.000.000/0000-00" help="Aceita o CNPJ alfanumérico." />
            <SelectField name="uf" label="UF" options={[{ value: "", label: "—" }, ...UFS.map((u) => ({ value: u, label: u }))]} />
          </div>
          <Field name="city" label="Cidade" />
        </fieldset>
        <Submit pendingText="Criando…">Criar conta e organização</Submit>
      </ActionForm>
      <div className="auth-links"><Link href="/entrar">Já tenho conta</Link></div>
    </>
  );
}

