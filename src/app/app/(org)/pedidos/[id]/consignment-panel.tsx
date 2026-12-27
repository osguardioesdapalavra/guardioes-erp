import Link from "next/link";
import { restockAction, settleAction } from "@/app/actions/consignment";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { DateChips } from "@/app/ui/date-chips";
import { Happen } from "@/app/ui/happen";
import { ReceivedNow } from "./received-now";
import { can } from "@/server/modules/access/context";
import { todayIn } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { consignmentDetail, consignmentOptions, SETTLE_RULES } from "@/server/modules/consignment/consignment";
import { formatOrderNumber, PAYMENT_METHODS } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";

const br = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const n = (q: string) => Math.round(Number(q));

/** Consignação dentro do pedido: o que está no cliente, acertar, repor, histórico e o que já virou venda. */
export async function ConsignmentPanel({ orderId }: { orderId: string }) {
  const t = await requireTenant();
  const [d, opts] = await Promise.all([consignmentDetail(t, orderId), consignmentOptions(t)]);
  const manage = can(t, "sales.manage") && d.o.status === "enviado";
  const today = todayIn(t.timezone);
  const price = parseMoney(d.packPrice);
  const unitSelect = (name: string, label: string) => (
    <div className="field"><label htmlFor={`${name}-${orderId}`}>{label}</label>
      <select id={`${name}-${orderId}`} name={name}>{opts.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
  );
  return (
    <>
      <div className="grid grid-4" style={{ marginTop: 16 }}>
        <div className="stat"><div className="label">No cliente agora</div><div className="value">{d.inCustomer}</div>
          <div className="hint">{formatBRL(price * BigInt(d.inCustomer))} pelo preço negociado</div></div>
        <div className="stat"><div className="label">Vendidos (acertos)</div><div className="value">{d.sold}</div>
          <div className="hint">{formatBRL(price)} por pacotinho{d.suggested ? ` · sugerido ao consumidor ${formatBRL(parseMoney(d.suggested))}` : ""}</div></div>
        <div className="stat"><div className="label">A receber</div><div className="value">{formatBRL(d.open)}</div>
          <div className="hint">{d.late > 0n ? `${formatBRL(d.late)} vencido` : `recebido ${formatBRL(d.received)}`}</div></div>
        <div className={`stat ${d.overdue ? "warn" : ""}`}><div className="label">Próximo acerto</div><div className="value">{d.nextOn ? br(d.nextOn) : "—"}</div>
          <div className="hint">{SETTLE_RULES[d.rule]} · {d.paymentDays ? `paga ${d.paymentDays} dias depois` : "paga no acerto"}{d.overdue ? " · ATRASADO" : ""}</div></div>
      </div>

      {manage && (
        <div className="row" style={{ marginTop: 16, gap: 8, flexWrap: "wrap" }}>
          {d.stock.length > 0 && (
            <Modal trigger="Acertar" triggerClass="btn btn-accent" title="Acerto / visita" size="md">
              <p className="muted small">Conte o que <b>sobrou</b> com o cliente. O que sumiu foi vendido: vira um pedido de venda a {formatBRL(price)} por pacotinho,
                {d.paymentDays ? ` a receber em ${d.paymentDays} dias` : " pago no acerto"}. Na mesma visita, recolha o que voltar com você e reponha.</p>
              <ActionForm action={settleAction}>
                <input type="hidden" name="id" value={orderId} />
                <div className="table-wrap"><table>
                  <thead><tr><th>Item</th><th>Estava</th><th>Sobrou (contado)</th><th>Recolher</th><th>Repor</th></tr></thead>
                  <tbody>{d.stock.map((s) => (
                    <tr key={s.itemId}><td><span className="mono">{s.sku}</span> · {s.name}</td><td>{n(s.onHand)}</td>
                      <td><input name={`counted_${s.itemId}`} inputMode="numeric" defaultValue={String(n(s.onHand))} aria-label={`Sobrou de ${s.sku}`} style={{ width: 90 }} /></td>
                      <td><input name={`returned_${s.itemId}`} inputMode="numeric" placeholder="0" aria-label={`Recolher ${s.sku}`} style={{ width: 90 }} /></td>
                      <td><input name={`restock_${s.itemId}`} inputMode="numeric" placeholder="0" aria-label={`Repor ${s.sku}`} style={{ width: 90 }} /></td></tr>
                  ))}</tbody>
                </table></div>
                <div style={{ marginTop: 12 }}><DateChips name="settledOn" label="Data do acerto" today={today} max={today} /></div>
                <div className="grid grid-2" style={{ gap: 12 }}>
                  {unitSelect("homeUnitId", "Recolhido volta para / reposição sai de")}
                  <Field name="notes" label="Observação (opcional)" />
                </div>
                <ReceivedNow methods={PAYMENT_METHODS} paymentDays={d.paymentDays} id={orderId} />
                <label className="check"><input type="checkbox" name="close" /> Encerrar a consignação (recolho tudo o que sobrou)</label>
                <Happen lines={[<>O que <b>sumiu</b> da contagem vira um pedido de venda a {formatBRL(price)} por pacotinho.</>,
                  <>O que você <b>recolher</b> volta para o estoque da unidade escolhida; o que <b>repor</b> sai dela e fica com o cliente.</>]} />
                <div><Submit pendingText="Registrando…">Registrar acerto</Submit></div>
              </ActionForm>
            </Modal>
          )}
          <Modal trigger="Repor (levar mais)" triggerClass="btn btn-ghost" title="Repor: levar mais ao cliente" size="md">
            <ActionForm action={restockAction}>
              <input type="hidden" name="id" value={orderId} />
              {unitSelect("fromUnitId", "Sai de")}
              <div className="grid grid-2" style={{ gap: 12 }}>
                {(d.stock.length ? d.stock : []).map((s) => <Field key={s.itemId} name={`qty_${s.itemId}`} label={`${s.sku} · ${s.name}`} inputMode="numeric" placeholder="0" />)}
                {d.stock.length === 0 && d.history.length === 0 && <p className="muted small">Nada no cliente.</p>}
              </div>
              <RestockOthers orderId={orderId} have={d.stock.map((s) => s.itemId)} />
              <Field name="note" label="Observação (opcional)" />
              <Happen lines={[<>As quantidades saem do estoque da unidade escolhida e passam a ficar com o cliente, a {formatBRL(price)} por pacotinho no próximo acerto.</>]} />
              <div><Submit>Registrar reposição</Submit></div>
            </ActionForm>
          </Modal>
        </div>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Com o cliente agora</h2></div>
        {d.stock.length === 0 ? <p className="muted">Nada com o cliente.</p> : (
          <ul className="plain">{d.stock.map((s) => <li key={s.itemId}><span className="mono">{s.sku}</span> · {s.name}: <b>{n(s.onHand)}</b></li>)}</ul>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h2>Acertos</h2></div>
        {d.history.length === 0 ? <p className="muted">Nenhum acerto ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Data</th><th>Vendido</th><th>Total</th><th>Venda</th><th>Pagamento</th><th>Detalhe</th></tr></thead>
            <tbody>{d.history.map((h) => (
              <tr key={h.s.id}>
                <td>{br(h.s.settledOn)}</td>
                <td>{h.lines.reduce((s, l) => s + n(l.l.soldQty), 0)} un</td>
                <td className="money">{formatBRL(parseMoney(h.s.total))}</td>
                <td>{h.s.orderId && h.saleNumber ? <Link href={`/app/pedidos/${h.s.orderId}`}>{formatOrderNumber(h.saleNumber)}</Link> : "—"}</td>
                <td>{!h.s.orderId ? "—" : h.salePaid ? <span className="badge ok">Pago</span> : <span className="badge warn">Vence {br(h.due)}</span>}</td>
                <td className="small muted">{h.lines.map((l) => `${l.sku}: estava ${n(l.l.beforeQty)}, sobrou ${n(l.l.countedQty)}${n(l.l.returnedQty) ? `, recolheu ${n(l.l.returnedQty)}` : ""}${n(l.l.restockQty) ? `, repôs ${n(l.l.restockQty)}` : ""}`).join(" · ")}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

/** Repor itens que não estão com o cliente (ex.: tudo vendeu): os pacotinhos do catálogo. */
async function RestockOthers({ orderId, have }: { orderId: string; have: string[] }) {
  const t = await requireTenant();
  const { stockItems } = await import("@/server/modules/consignment/consignment").then((m) => m.consignmentStockItems(t));
  const rest = stockItems.filter((i) => !have.includes(i.id));
  if (!rest.length) return null;
  return (
    <div className="grid grid-2" style={{ gap: 12 }}>
      {rest.map((i) => <Field key={`${orderId}-${i.id}`} name={`qty_${i.id}`} label={`${i.sku} · ${i.name}`} inputMode="numeric" placeholder="0" />)}
    </div>
  );
}
