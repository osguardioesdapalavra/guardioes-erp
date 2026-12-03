import Link from "next/link";
import { deliverAction, pickAction, shipAction } from "@/app/actions/dispatch";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { dispatchQueue } from "@/server/modules/sales/dispatch";
import { productionDemand } from "@/server/modules/sales/orders";
import { CHANNEL_LABEL, formatOrderNumber } from "@/server/modules/sales/format";
import { activeLabels } from "@/server/modules/sales/labels";
import { requireTenant } from "@/server/web/session";
import { LabelDialog, PrintLabelsButton, TrackingSync } from "./labels";

export const metadata = { title: "Envios" };
const br = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : null);
const place = (a: { cidade?: string; uf?: string } | null) => [a?.cidade, a?.uf].filter(Boolean).join("/") || "sem endereço";

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const [q, demand] = await Promise.all([dispatchQueue(t), productionDemand(t)]);
  const act = can(t, "shipping.manage") || can(t, "sales.manage");
  const labelsOk = can(t, "shipping.manage");
  const labels = await activeLabels(t, [...q.toPick, ...q.picked].map((x) => x.o.id));
  const waCpf = (o: { number: number; customerName: string; customerPhone: string | null }) => {
    const d = (o.customerPhone ?? "").replace(/\D/g, "");
    if (d.length < 10) return null;
    const msg = `Olá, ${o.customerName.split(" ")[0]}! Aqui é dos Guardiões da Palavra. Para gerar a etiqueta do seu pedido ${formatOrderNumber(o.number)}, os Correios pedem o CPF de quem vai receber. Pode me mandar por aqui?`;
    return `https://wa.me/55${d.replace(/^55(?=\d{10,11}$)/, "")}?text=${encodeURIComponent(msg)}`;
  };
  const byId = new Map([...q.toPick, ...q.picked].map((x) => [x.o.id, x.o]));
  const labelCell = (id: string) => {
    const l = labels.get(id);
    const ord = byId.get(id);
    if (!l && ord && !ord.customerDoc) {
      const wa = waCpf(ord);
      return <><span className="badge warn">sem CPF</span>
        {wa && <a className="sub" href={wa} target="_blank" rel="noopener noreferrer">pedir no WhatsApp</a>}
        {labelsOk && <LabelDialog orderId={id} label="Gerar etiqueta" />}</>;
    }
    if (l) return <><span className="badge ok">{l.carrier} · {l.service}</span><span className="sub mono">{l.tracking ?? "gerando rastreio…"}</span>
      {labelsOk && <LabelDialog orderId={id} label="Ver etiqueta" />}</>;
    return labelsOk ? <LabelDialog orderId={id} label="Gerar etiqueta" /> : <span className="muted small">—</span>;
  };
  const pickedWithLabel = q.picked.filter((x) => labels.has(x.o.id)).map((x) => x.o.id);
  const toLabel = q.picked.length - pickedWithLabel.length;
  const missing = demand.rows.filter((r) => Number(r.missing) > 0);
  const ready = q.toPick.filter((x) => x.ready).length;
  const lineText = (ls: { qty: number; sku: string }[]) => ls.map((l) => `${l.qty}× ${l.sku}`).join(", ");
  const who = (o: (typeof q.picked)[number]["o"]) => (
    <><Link href={`/app/pedidos/${o.id}`}><b>{formatOrderNumber(o.number)}</b></Link> · {o.customerName}
      <div className="muted small">{CHANNEL_LABEL[o.channel]}{o.lotName ? ` · ${o.lotName}` : ""} · {place(o.shippingAddress)}</div></>
  );
  return (
    <>
      <div className="page-head"><div><h1>Envios</h1>
        <p>Fila única de todos os canais, do pedido pago até a casa do cliente. Marque vários e avance de uma vez.</p></div>
        <div className="row" style={{ gap: 8 }}>
          {labelsOk && <TrackingSync hasLabels={labels.size > 0 || q.shipped.length > 0} />}
          <Link className="btn btn-ghost" href="/app/envios/separacao">Lista de separação ({q.picked.length})</Link></div></div>

      <nav className="trilho" aria-label="Do pedido pago ao cliente">
        <Link className={`trilho-step ${missing.length ? "warn" : "ok"}`} href="/app/producao">
          <span className="n">1</span><span className="t">Produzir</span>
          <span className="v">{missing.length ? `faltam ${missing.length} item(ns)` : "estoque cobre"}</span>
          {missing.length > 0 && <span className="s">{missing.slice(0, 2).map((r) => `${r.sku} ${Number(r.missing)}`).join(" · ")}</span>}</Link>
        <a className={`trilho-step ${ready ? "warn" : ""}`} href="#separar">
          <span className="n">2</span><span className="t">Separar</span><span className="v">{q.toPick.length} pedido(s)</span><span className="s">{ready} com estoque</span></a>
        <Link className={`trilho-step ${toLabel ? "warn" : ""}`} href={toLabel ? "/app/envios/etiquetas" : "#postar"}>
          <span className="n">3</span><span className="t">Etiquetas</span><span className="v">{toLabel} sem etiqueta</span><span className="s">{labels.size} com etiqueta</span></Link>
        <a className={`trilho-step ${pickedWithLabel.length ? "warn" : ""}`} href="#postar">
          <span className="n">4</span><span className="t">Postar</span><span className="v">{pickedWithLabel.length} pronto(s)</span><span className="s">levar à agência</span></a>
        <a className="trilho-step ok" href="#caminho">
          <span className="n">5</span><span className="t">A caminho</span><span className="v">{q.shipped.length} pedido(s)</span><span className="s">rastreio automático</span></a>
      </nav>

      <section className="card" style={{ marginTop: 16 }} id="separar">
        <div className="card-head"><h2>1 · A separar</h2><span className="muted small">por ordem de pagamento</span></div>
        {q.toPick.length === 0 ? <p className="muted">Nada para separar.</p> : (
          <ActionForm action={pickAction} resetOnOk>
            <div className="table-wrap"><table>
              <thead><tr>{act && <th><span className="sr-only">Marcar</span></th>}<th>Pedido</th><th>Itens</th><th>Pago em</th><th>Envio prometido</th><th>Estoque</th><th>Etiqueta</th></tr></thead>
              <tbody>{q.toPick.map(({ o, lines, ready: ok, problem }) => (
                <tr key={o.id}>
                  {act && <td><input type="checkbox" name="ids" value={o.id} defaultChecked={ok} disabled={!ok} aria-label={`Separar ${formatOrderNumber(o.number)}`} /></td>}
                  <td>{who(o)}</td><td className="small">{lineText(lines)}</td>
                  <td>{o.paidAt ? new Date(o.paidAt).toLocaleDateString("pt-BR", { timeZone: t.timezone }) : "—"}</td>
                  <td>{br(o.lotShipsOn) ?? (o.kind === "pre_venda" ? <span className="muted small">defina no lote</span> : "imediato")}</td>
                  <td>{ok ? <span className="badge ok">pronto para separar</span> : <span className="badge warn">{problem}</span>}</td>
                  <td>{labelCell(o.id)}</td>
                </tr>))}</tbody>
            </table></div>
            {act && <div className="row" style={{ marginTop: 12, gap: 12 }}>
              <Submit>Separar marcados</Submit>
              <span className="muted small">Separar reserva o estoque (peças, pacote e envelope/caixa). Pedidos sem estoque ficam desmarcados: produza ou embale antes.</span></div>}
          </ActionForm>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }} id="postar">
        <div className="card-head"><h2>2 · Separados: etiqueta e postagem</h2>
          <div className="row" style={{ gap: 8 }}>
            {labelsOk && q.picked.length > pickedWithLabel.length && <Link className="btn btn-primary btn-sm" href="/app/envios/etiquetas">Gerar etiquetas em lote ({q.picked.length - pickedWithLabel.length})</Link>}
            {labelsOk && pickedWithLabel.length > 0 && <PrintLabelsButton orderIds={pickedWithLabel} />}
            {q.picked.length > 0 && <Link className="btn btn-ghost btn-sm" href="/app/envios/separacao">Imprimir separação e endereços</Link>}</div></div>
        {q.picked.length === 0 ? <p className="muted">Nenhum pedido separado.</p> : (
          <ActionForm action={shipAction} resetOnOk>
            <div className="table-wrap"><table>
              <thead><tr>{act && <th><span className="sr-only">Marcar</span></th>}<th>Pedido</th><th>Itens</th><th>Valor</th><th>Etiqueta</th><th>Rastreio</th></tr></thead>
              <tbody>{q.picked.map(({ o, lines }) => (
                <tr key={o.id}>
                  {act && <td><input type="checkbox" name="ids" value={o.id} defaultChecked aria-label={`Enviar ${formatOrderNumber(o.number)}`} /></td>}
                  <td>{who(o)}</td><td className="small">{lineText(lines)}</td><td className="money">{formatBRL(parseMoney(o.total))}</td>
                  <td>{labelCell(o.id)}</td>
                  <td><input name={`track_${o.id}`} defaultValue={o.trackingCode ?? ""} placeholder="ex.: AB123456789BR" aria-label={`Rastreio de ${formatOrderNumber(o.number)}`} style={{ width: 190 }} /></td>
                </tr>))}</tbody>
            </table></div>
            {act && <div className="row" style={{ marginTop: 12, gap: 12 }}><Submit>Marcar como enviados</Submit>
              <span className="muted small">Enviar dá baixa no estoque reservado. O rastreio pode ser colado depois, no pedido.</span></div>}
          </ActionForm>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }} id="caminho">
        <div className="card-head"><h2>3 · A caminho</h2></div>
        {q.shipped.length === 0 ? <p className="muted">Nenhum pedido a caminho.</p> : (
          <ActionForm action={deliverAction} resetOnOk>
            <div className="table-wrap"><table>
              <thead><tr>{act && <th><span className="sr-only">Marcar</span></th>}<th>Pedido</th><th>Enviado em</th><th>Rastreio</th></tr></thead>
              <tbody>{q.shipped.map(({ o }) => (
                <tr key={o.id}>
                  {act && <td><input type="checkbox" name="ids" value={o.id} aria-label={`Entregue ${formatOrderNumber(o.number)}`} /></td>}
                  <td>{who(o)}</td><td>{o.shippedAt ? new Date(o.shippedAt).toLocaleDateString("pt-BR", { timeZone: t.timezone }) : "—"}</td>
                  <td className="mono small">{o.trackingCode ? <a href={`https://melhorrastreio.com.br/rastreio/${encodeURIComponent(o.trackingCode)}`} target="_blank" rel="noopener noreferrer">{o.trackingCode}</a> : "—"}</td>
                </tr>))}</tbody>
            </table></div>
            {act && <div style={{ marginTop: 12 }}><Submit className="btn btn-ghost">Marcar como entregues</Submit></div>}
          </ActionForm>
        )}
      </section>
    </>
  );
}
