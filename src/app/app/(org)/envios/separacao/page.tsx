import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatQty } from "@/server/lib/qty";
import { pickList } from "@/server/modules/sales/dispatch";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { PrintButton } from "./print-button";

export const metadata = { title: "Lista de separação" };

/** Folha para imprimir: o que pegar (somado) e um bloco por pedido com endereço, para conferir e etiquetar. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { orders, totals } = await pickList(t);
  const today = new Date().toLocaleDateString("pt-BR", { timeZone: t.timezone });
  return (
    <>
      <div className="crumbs no-print"><Link href="/app/envios">Envios</Link> / Lista de separação</div>
      <div className="page-head"><div><h1>Separação · {today}</h1><p>{orders.length} pedido(s) separado(s).</p></div>
        <div className="no-print"><PrintButton /></div></div>
      {orders.length === 0 ? <div className="empty"><h3>Nada separado</h3><p>Separe pedidos na fila de envios.</p></div> : (
        <>
          <section className="card">
            <h2>Pegar na prateleira</h2>
            <table><thead><tr><th>Item</th><th>Quantidade</th><th>✔</th></tr></thead>
              <tbody>{totals.map((r) => <tr key={r.sku}><td><span className="mono">{r.sku}</span> · {r.name}</td><td><b>{formatQty(r.qty, r.unit)}</b></td><td>☐</td></tr>)}</tbody></table>
          </section>
          <div className="print-grid">
            {orders.map(({ o, lines }) => {
              const a = o.shippingAddress ?? {};
              return (
                <section className="card print-label" key={o.id}>
                  <div className="row" style={{ justifyContent: "space-between" }}><b>{formatOrderNumber(o.number)}</b><span>☐ conferido</span></div>
                  <p style={{ margin: "6px 0" }}><b>{o.customerName}</b>{o.customerPhone ? ` · ${o.customerPhone}` : ""}<br />
                    {[a.logradouro, a.numero].filter(Boolean).join(", ")}{a.complemento ? ` · ${a.complemento}` : ""}<br />
                    {[a.bairro, a.cidade, a.uf].filter(Boolean).join(" · ")}{a.cep ? ` · CEP ${a.cep}` : ""}</p>
                  <p className="small muted" style={{ margin: 0 }}>{lines.map((l) => `${l.qty}× ${l.sku}`).join(" · ")}</p>
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

