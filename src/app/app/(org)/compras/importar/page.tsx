import Link from "next/link";
import { importXmlAction } from "@/app/actions/purchasing";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { purchaseFormOptions } from "@/server/modules/purchasing/purchasing";
import { requireTenant } from "@/server/web/session";
import { ImportForm } from "./import-form";

export const metadata = { title: "Importar XML" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "purchasing.manage")) return <NoAccess />;
  const opt = await purchaseFormOptions(t);
  return (
    <>
      <div className="crumbs"><Link href="/app/compras">Compras</Link> / Importar XML</div>
      <div className="page-head"><div><h1>Importar XML de nota</h1>
        <p>A nota entra como rascunho: você liga cada produto a um item do catálogo (uma vez só por fornecedor) e lança.</p></div></div>
      <section className="card" style={{ maxWidth: 640 }}>
        {opt.units.length === 0 ? <div className="alert warn">Cadastre uma unidade em Configurações › Empresas e unidades.</div>
          : <ImportForm action={importXmlAction} units={opt.units} />}
      </section>
    </>
  );
}

