import Link from "next/link";
import { notFound } from "next/navigation";
import { settleAction, shipAction, updatePointAction } from "@/app/actions/consignment";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { todayIn } from "@/server/lib/dates";
import { isDomainError } from "@/server/lib/errors";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { consignmentOptions, getPoint, SETTLE_RULES } from "@/server/modules/consignment/consignment";
import { formatOrderNumber, PAYMENT_METHODS } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { PointFields } from "../point-fields";

export const metadata = { title: "Ponto de venda" };
const br = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const n = (q: string) => Math.round(Number(q));

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getPoint(t, id); } catch (e) { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; }
  const { p, stock, history } = data;
  const opts = await consignmentOptions(t);
  const manage = can(t, "sales.manage");
  const today = todayIn(t.timezone);
  const total = stock.reduce((s, r) => s + n(r.onHand), 0);
  const unitSelect = (name: string, label: string) => (
    <div className="field"><label htmlFor={name}>{label}</label>
      <select id={name} name={name}>{opts.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
  );
  return (
    <>
      <div className="crumbs"><Link href="/app/consignado">Consignado</Link> / {p.name}</div>
      <div className="page-head"><div><h1>{p.name}</h1>
        <p>{formatBRL(parseMoney(p.unitPrice))} por pacote · {SETTLE_RULES[p.settleRule as keyof typeof SETTLE_RULES]} ·{" "}
          {p.paymentDays ? `paga ${p.paymentDays} dias depois do acerto` : "paga no acerto"}
          {p.contactName ? ` · ${p.contactName}` : ""}{p.phone ? ` · ${p.phone}` : ""}</p></div></div>

      <div className="grid grid-2">
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>No ponto agora</h2><span className="muted small">{total} un · {formatBRL(parseMoney(p.unitPrice) * BigInt(total))}</span></div>
          {stock.length === 0 ? <p className="muted">Nada no ponto. Registre uma remessa.</p> : (
            <ul className="plain">{stock.map((s) => <li key={s.itemId}><span className="mono">{s.sku}</span> · {s.name}: <b>{n(s.onHand)}</b></li>)}</ul>
          )}
        </section>
        {manage && (
          <section className="card" style={{ marginTop: 0 }}>
            <div className="card-head"><h2>Remessa (levar pacotes)</h2></div>
            <ActionForm action={shipAction} resetOnOk>
              <input type="hidden" name="id" value={p.id} />
              {unitSelect("fromUnitId", "Sai de")}
              <div className="grid grid-2" style={{ gap: 12 }}>
                {opts.items.map((i) => <Field key={i.id} name={`qty_${i.id}`} label={`${i.sku} · ${i.name}`} inputMode="numeric" placeholder="0" />)}
              </div>
              <Field name="note" label="Observação (opcional)" />
              <div><Submit>Registrar remessa</Submit></div>
            </ActionForm>
          </section>
        )}
      </div>

      {manage && stock.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Acerto / visita</h2></div>
          <p className="muted small">Conte o que <b>sobrou</b> no ponto. O que sumiu foi vendido: vira pedido de {formatBRL(parseMoney(p.unitPrice))} por pacote
            e a receber {p.paymentDays ? `para ${p.paymentDays} dias` : "no ato"}. Na mesma visita, recolha o que voltar com você e reponha.</p>
          <ActionForm action={settleAction} resetOnOk>
            <input type="hidden" name="id" value={p.id} />
            <div className="table-wrap"><table>
              <thead><tr><th>Item</th><th>Estava</th><th>Sobrou (contado)</th><th>Recolher</th><th>Repor</th></tr></thead>
              <tbody>{stock.map((s) => (
                <tr key={s.itemId}><td><span className="mono">{s.sku}</span> · {s.name}</td><td>{n(s.onHand)}</td>
                  <td><input name={`counted_${s.itemId}`} inputMode="numeric" defaultValue={String(n(s.onHand))} aria-label={`Sobrou de ${s.sku}`} style={{ width: 90 }} /></td>
                  <td><input name={`returned_${s.itemId}`} inputMode="numeric" placeholder="0" aria-label={`Recolher ${s.sku}`} style={{ width: 90 }} /></td>
                  <td><input name={`restock_${s.itemId}`} inputMode="numeric" placeholder="0" aria-label={`Repor ${s.sku}`} style={{ width: 90 }} /></td></tr>
              ))}</tbody>
            </table></div>
            <div className="grid grid-3" style={{ gap: 12, marginTop: 12 }}>
              <Field name="settledOn" label="Data do acerto" type="date" defaultValue={today} max={today} required />
              {unitSelect("homeUnitId", "Recolhido volta para / reposição sai de")}
              <Field name="notes" label="Observação (opcional)" />
            </div>
            <label className="check"><input type="checkbox" name="paidNow" /> Recebi na hora</label>
            <div className="field" style={{ maxWidth: 260 }}><label htmlFor="paymentMethod">Forma (se recebeu)</label>
              <select id="paymentMethod" name="paymentMethod" defaultValue="pix">{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
            <div><Submit pendingText="Registrando…">Registrar acerto</Submit></div>
          </ActionForm>
        </section>
      )}

      <section className="card">
        <div className="card-head"><h2>Histórico de acertos</h2></div>
        {history.length === 0 ? <p className="muted">Nenhum acerto ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Data</th><th>Vendido</th><th>Total</th><th>Pedido</th><th>Pagamento</th><th>Detalhe</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.s.id}>
                <td>{br(h.s.settledOn)}</td>
                <td>{h.lines.reduce((s, l) => s + n(l.l.soldQty), 0)} un</td>
                <td className="money">{formatBRL(parseMoney(h.s.total))}</td>
                <td>{h.s.orderId && h.orderNumber ? <Link href={`/app/pedidos/${h.s.orderId}`}>{formatOrderNumber(h.orderNumber)}</Link> : "—"}</td>
                <td>{!h.s.orderId ? "—" : h.orderPaid ? <span className="badge ok">Pago</span> : <span className="badge warn">Vence {br(h.due)}</span>}</td>
                <td className="small muted">{h.lines.map((l) => `${l.sku}: estava ${n(l.l.beforeQty)}, sobrou ${n(l.l.countedQty)}${n(l.l.returnedQty) ? `, recolheu ${n(l.l.returnedQty)}` : ""}${n(l.l.restockQty) ? `, repôs ${n(l.l.restockQty)}` : ""}`).join(" · ")}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {manage && (
        <details className="card"><summary><b>Editar ponto (preço, prazo, contato)</b></summary>
          <ActionForm action={updatePointAction}><input type="hidden" name="id" value={p.id} />
            <PointFields p={{ ...p }} /><div><Submit>Salvar</Submit></div></ActionForm>
        </details>
      )}
    </>
  );
}

