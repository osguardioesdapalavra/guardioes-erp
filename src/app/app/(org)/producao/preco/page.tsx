import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { pricingPage } from "@/server/modules/pricing/pricing";
import { requireTenant } from "@/server/web/session";
import { ProdTabs } from "../tabs";
import { Simulator } from "./simulator";

export const metadata = { title: "Produção · Formação de preço" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "costs.read")) return <NoAccess />;
  const d = await pricingPage(t);
  return (
    <>
      <div className="page-head">
        <div><h1>Produção</h1><p>Formação de preço: digite os custos, as porcentagens fazem o resto. Simular não muda nenhum dado real.</p></div>
      </div>
      <ProdTabs on="preco" />
      <Simulator real={d.scenario} facts={d.facts} canManage={can(t, "costs.manage")}
        scenarios={d.scenarios.filter((s) => s.data).map((s) => ({ id: s.id, name: s.name, isMain: s.isMain, data: s.data! }))} />
    </>
  );
}
