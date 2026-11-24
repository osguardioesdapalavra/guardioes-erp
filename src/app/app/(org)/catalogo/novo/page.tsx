import Link from "next/link";
import { createItemAction } from "@/app/actions/inventory";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";
import { ItemFields } from "../item-form";

export const metadata = { title: "Novo item" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "catalog.manage")) return <NoAccess />;
  return (
    <>
      <div className="crumbs"><Link href="/app/catalogo">Catálogo</Link> / Novo item</div>
      <div className="page-head"><h1>Novo item</h1></div>
      <section className="card">
        <ActionForm action={createItemAction}>
          <ItemFields />
          <div className="row"><Submit>Cadastrar item</Submit><Link className="btn btn-ghost" href="/app/catalogo">Cancelar</Link></div>
        </ActionForm>
      </section>
    </>
  );
}

