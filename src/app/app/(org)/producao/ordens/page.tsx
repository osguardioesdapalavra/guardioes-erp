import Link from "next/link";
import { createOpAction } from "@/app/actions/production";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listProductionOrders } from "@/server/modules/production/op";
import { productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { OpDialog } from "../forms";
import { OpTable } from "../op-table";
import { ProdTabs } from "../tabs";

export const metadata = { title: "Produção · Ordens" };

export default async function Page({ searchParams }: { searchParams: Promise<{ todas?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const all = (await searchParams).todas === "1";
  const [rows, opt] = await Promise.all([listProductionOrders(t, { open: !all, limit: 200 }), productionFormOptions(t)]);
  const withProfile = new Set(opt.profiles.map((p) => p.itemId));
  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Cada OP é uma ordem para a máquina: abra para ver o que carregar em cada cor e imprimir a folha.</p></div>
        {can(t, "production.plan") && <OpDialog action={createOpAction} printers={opt.printers} label="Nova OP" triggerClass="btn btn-primary"
          items={opt.printable.map((i) => ({ id: i.id, name: i.name, hasProfile: withProfile.has(i.id) }))} />}
      </div>
      <ProdTabs on="ordens" />
      <section className="card">
        <div className="card-head"><h2>{all ? "Todas as OPs" : "OPs abertas"}</h2>
          <nav className="seg" aria-label="Filtro"><Link className={!all ? "on" : ""} href="/app/producao/ordens">Abertas</Link><Link className={all ? "on" : ""} href="/app/producao/ordens?todas=1">Todas</Link></nav></div>
        {rows.length === 0 ? <p className="muted">{all ? "Nenhuma OP emitida ainda." : "Nenhuma OP aberta."} O plano do PCP sugere o que emitir.</p> : <OpTable rows={rows} />}
      </section>
    </>
  );
}
