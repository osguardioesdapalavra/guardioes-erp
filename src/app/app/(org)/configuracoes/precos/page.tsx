import Link from "next/link";
import { savePriceTableAction } from "@/app/actions/customers";
import { Modal } from "@/app/ui/modal";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listPriceTables } from "@/server/modules/sales/pricing";
import { requireTenant } from "@/server/web/session";
import { PriceTableForm } from "./table-form";

export const metadata = { title: "Tabelas de preço" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const tables = await listPriceTables(t);
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Tabelas de preço</div>
      <div className="page-head">
        <div><h1>Tabelas de preço</h1><p>Varejo usa o catálogo. Revenda e outras usam faixas por quantidade. Mudou a negociação? Mude aqui: vale para os próximos pedidos
          (os já feitos guardam o preço). Um cliente com condição especial pode ter a própria tabela.</p></div>
        {manage && <Modal trigger="Nova tabela" triggerClass="btn btn-accent" title="Nova tabela de preço" size="md">
          <PriceTableForm action={savePriceTableAction} initial={{ name: "", mode: "faixas", tiers: [], isDefault: false, notes: "" }} />
        </Modal>}
      </div>
      <div className="grid grid-2">
        {tables.map((x) => (
          <section key={x.id} className="card">
            <div className="card-head"><h2>{x.name}{x.isDefault && <span className="badge info" style={{ marginLeft: 8 }}>padrão</span>}</h2></div>
            {x.mode === "catalogo" ? <p>Preço do catálogo de cada item.</p> : (
              <table><thead><tr><th>A partir de</th><th>Por pacotinho</th></tr></thead>
                <tbody>{x.tiers.map((r) => <tr key={r.minQty}><td>{r.minQty} pacotinhos</td><td className="money">R$ {r.price.replace(".", ",")}</td></tr>)}</tbody></table>
            )}
            {x.notes && <p className="muted small">{x.notes}</p>}
            {manage && <Modal trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={`Editar ${x.name}`} size="md">
              <PriceTableForm action={savePriceTableAction} initial={{ id: x.id, name: x.name, mode: x.mode, tiers: x.tiers, isDefault: x.isDefault, notes: x.notes ?? "" }} />
            </Modal>}
          </section>
        ))}
      </div>
    </>
  );
}
