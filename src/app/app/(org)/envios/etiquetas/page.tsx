import Link from "next/link";
import { formatOrderNumber } from "@/server/modules/sales/format";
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
      {b.marketplace.length > 0 && (
        <div className="alert warn" role="status" style={{ marginBottom: 12 }}>
          <b>{b.marketplace.length} {b.marketplace.length === 1 ? "venda de marketplace" : "vendas de marketplace"}:</b> a etiqueta sai pelo próprio canal (Mercado Envios), não por aqui.
          Gere no painel do marketplace, poste e marque como enviado no pedido:{" "}
          {b.marketplace.map((m, i) => <span key={m.id}>{i ? ", " : ""}<Link href={`/app/pedidos/${m.id}`}>{formatOrderNumber(m.number)}</Link> ({m.channel})</span>)}.
        </div>
      )}
      {b.rows.length === 0 ? <div className="card"><p className="muted" style={{ margin: 0 }}>Nenhum pedido separado sem etiqueta. Separe os pedidos em <Link href="/app/envios">Envios</Link>.</p></div>
        : <BatchLabels rows={b.rows.map((r) => ({ ...r, box: r.box ? { ...r.box } : null }))} disabled={!b.senderOk} />}
      <p className="muted small" style={{ marginTop: 12 }}>Caixa especial (ex.: Lote Fundador) ou endereço a corrigir: use “Gerar etiqueta” no próprio pedido, onde as medidas e o destinatário são editáveis.</p>
    </>
  );
}
