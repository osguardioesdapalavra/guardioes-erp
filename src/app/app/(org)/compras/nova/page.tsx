import Link from "next/link";
import { createPurchaseAction } from "@/app/actions/purchasing";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { purchaseFormOptions } from "@/server/modules/purchasing/purchasing";
import { requireTenant } from "@/server/web/session";
import { PurchaseForm } from "./purchase-form";

export const metadata = { title: "Nova compra" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "purchasing.manage")) return <NoAccess />;
  const opt = await purchaseFormOptions(t);
  return (
    <>
      <div className="crumbs"><Link href="/app/compras">Compras</Link> / Nota sem XML</div>
      <div className="page-head"><div><h1>Compra sem XML</h1><p>Para compra sem nota ou quando o XML não está à mão. Vira rascunho; você confere e lança.</p></div></div>
      {opt.units.length === 0 ? <div className="alert warn">Cadastre uma unidade em Configurações › Empresas e unidades.</div>
        : <PurchaseForm action={createPurchaseAction} items={opt.items} units={opt.units} suppliers={opt.suppliers} />}
    </>
  );
}

