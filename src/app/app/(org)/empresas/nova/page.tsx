import Link from "next/link";
import { createCompanyAction } from "@/app/actions/org";
import { ActionForm, Submit } from "@/app/ui/forms";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";
import { NoAccess } from "@/app/ui/no-access";
import { CompanyFields } from "../company-form";

export const metadata = { title: "Nova empresa" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "company.manage")) return <NoAccess />;
  return (
    <>
      <div className="crumbs"><Link href="/app/empresas">Empresas</Link> / Nova</div>
      <div className="page-head"><h1>Nova empresa</h1></div>
      <div className="card">
        <ActionForm action={createCompanyAction}>
          <CompanyFields />
          <div className="row"><Submit>Cadastrar empresa</Submit><Link href="/app/empresas" className="btn btn-ghost">Cancelar</Link></div>
        </ActionForm>
      </div>
    </>
  );
}

