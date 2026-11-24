import Link from "next/link";
import { createPointAction } from "@/app/actions/consignment";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";
import { PointFields } from "../point-fields";

export const metadata = { title: "Novo ponto de venda" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.manage")) return <NoAccess />;
  return (
    <>
      <div className="crumbs"><Link href="/app/consignado">Consignado</Link> / Novo ponto</div>
      <div className="page-head"><div><h1>Novo ponto de venda</h1>
        <p>O ponto ganha um estoque próprio. O que você deixar lá continua sendo seu até o acerto.</p></div></div>
      <section className="card" style={{ maxWidth: 760 }}>
        <ActionForm action={createPointAction}><PointFields /><div><Submit>Cadastrar ponto</Submit></div></ActionForm>
      </section>
    </>
  );
}

