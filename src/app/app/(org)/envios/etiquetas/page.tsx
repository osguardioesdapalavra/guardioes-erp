import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { labelBatch } from "@/server/modules/sales/labels";
import { requireTenant } from "@/server/web/session";
import { BatchLabels } from "./batch";

export const metadata = { title: "Etiquetas em lote" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "shipping.manage")) return <NoAccess />;
  const b = await labelBatch(t);
  return (
    <>
      <div className="crumbs"><Link href="/app/envios">Envios</Link> / Etiquetas em lote</div>
      <div className="page-head"><div><h1>Etiquetas em lote</h1>
        <p>Todos os pedidos separados sem etiqueta: cota de uma vez, você confere o serviço de cada um, compra e imprime tudo num PDF só.</p></div></div>
      {!b.senderOk && <div className="alert warn" role="alert">Complete o remetente em <Link href="/app/expedicao">Configurações › Expedição</Link> antes de cotar.</div>}
      {b.rows.length === 0 ? <div className="card"><p className="muted" style={{ margin: 0 }}>Nenhum pedido separado sem etiqueta. Separe os pedidos em <Link href="/app/envios">Envios</Link>.</p></div>
        : <BatchLabels rows={b.rows.map((r) => ({ ...r, box: r.box ? { ...r.box } : null }))} disabled={!b.senderOk} />}
      <p className="muted small" style={{ marginTop: 12 }}>Caixa especial (ex.: Lote Fundador) ou endereço a corrigir: use “Gerar etiqueta” no próprio pedido, onde as medidas e o destinatário são editáveis.</p>
    </>
  );
}
