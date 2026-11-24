import Link from "next/link";
import { updateOrgAction } from "@/app/actions/org";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { getOrganization } from "@/server/modules/organizations/organizations";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Organização" };

const ZONES = ["America/Sao_Paulo", "America/Manaus", "America/Cuiaba", "America/Belem", "America/Fortaleza",
  "America/Recife", "America/Bahia", "America/Porto_Velho", "America/Rio_Branco", "America/Noronha"];

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "org.manage")) return <NoAccess />;
  const o = await getOrganization(t);
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Organização</div>
      <div className="page-head">
        <div><h1>Organização</h1><p>Identificação e preferências regionais. Datas são gravadas em UTC e mostradas neste fuso.</p></div>
      </div>
      <section className="card">
        <ActionForm action={updateOrgAction}>
          <Field name="name" label="Nome" required defaultValue={o.name} />
          <div className="grid grid-3">
            <SelectField name="timezone" label="Fuso horário" defaultValue={o.timezone}
              options={ZONES.map((z) => ({ value: z, label: z.replace("America/", "").replace("_", " ") }))} />
            <SelectField name="currency" label="Moeda" defaultValue="BRL" options={[{ value: "BRL", label: "Real (BRL)" }]} />
            <SelectField name="locale" label="Idioma" defaultValue="pt-BR" options={[{ value: "pt-BR", label: "Português (Brasil)" }]} />
          </div>
          <p className="muted small">Endereço interno: <code>{o.slug}</code></p>
          <div><Submit>Salvar</Submit></div>
        </ActionForm>
      </section>
    </>
  );
}

