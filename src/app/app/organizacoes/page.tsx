import { createOrgAction, logoutAction, switchOrgAction } from "@/app/actions/auth";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { UFS } from "@/server/lib/documentos";
import { listMyOrganizations } from "@/server/modules/organizations/organizations";
import { requireSession } from "@/server/web/session";

export const metadata = { title: "Organizações" };

/** Para quem está logado sem organização ativa: escolher uma ou criar a primeira. */
export default async function Page() {
  const s = await requireSession();
  const orgs = await listMyOrganizations(s.userId);
  return (
    <main className="content" style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="page-head">
        <div><h1>Organizações</h1><p>Olá, {s.user.name.split(" ")[0]}. Escolha onde trabalhar ou crie uma organização.</p></div>
        <form action={logoutAction}><button className="btn btn-ghost btn-sm">Sair</button></form>
      </div>
      {orgs.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Suas organizações</h2></div>
          <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {orgs.map((o) => (
              <li key={o.id} className="row" style={{ justifyContent: "space-between" }}>
                <span><b>{o.name}</b><span className="sub muted small">{o.roleName}</span></span>
                <form action={switchOrgAction}><input type="hidden" name="orgId" value={o.id} /><button className="btn btn-primary btn-sm">Entrar</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card">
        <div className="card-head"><h2>Nova organização</h2></div>
        <ActionForm action={createOrgAction}>
          <Field name="orgName" label="Nome da organização" required />
          <Field name="legalName" label="Primeira empresa: razão social" help="Opcional." />
          <div className="grid grid-2">
            <Field name="cnpj" label="CNPJ" />
            <SelectField name="uf" label="UF" options={[{ value: "", label: "—" }, ...UFS.map((u) => ({ value: u, label: u }))]} />
          </div>
          <Field name="city" label="Cidade" />
          <div><Submit>Criar organização</Submit></div>
        </ActionForm>
      </section>
    </main>
  );
}

