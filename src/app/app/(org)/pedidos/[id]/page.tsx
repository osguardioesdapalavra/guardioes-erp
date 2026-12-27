import Link from "next/link";
import { notFound } from "next/navigation";
import { advanceOrderAction, cancelOrderAction, confirmDraftAction, payOrderAction } from "@/app/actions/sales";
import { orderNoteAction, retrySiteAction, undoShipmentAction } from "@/app/actions/site";
import { siteOutboxFor } from "@/server/modules/sales/site-outbox";
import { WhatsMenu } from "../whats-menu";
import { lastWhatsapp, whatsContext } from "@/server/modules/sales/whatsapp-orders";
import { TEMPLATES, whatsPlan } from "@/server/modules/sales/whatsapp";
import { confirmPortalOrderAction, refusePortalOrderAction } from "@/app/actions/portal";
import { InvoiceForm } from "./invoice-form";
import { todayIn } from "@/server/lib/dates";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { DateChips } from "@/app/ui/date-chips";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatCnpj } from "@/server/lib/documentos";
import { isDomainError } from "@/server/lib/errors";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatQty } from "@/server/lib/qty";
import { getOrder } from "@/server/modules/sales/orders";
import {
  channelLabel, formatOrderNumber, KIND_LABEL, MODALITY_LABEL, nextStatuses, statusLabel, PAYMENT_METHODS, } from "@/server/modules/sales/format";
import { StatusBadge } from "@/app/ui/status-badge";
import { ConsignmentPanel } from "./consignment-panel";
import { DocumentsPanel } from "./documents-panel";
import { hasSentDocument } from "@/server/modules/sales/documents";
import { requireTenant } from "@/server/web/session";
import { LabelDialog } from "../../envios/labels";

export const metadata = { title: "Pedido" };

const METHODS = PAYMENT_METHODS.map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }));
const STEP_TEXT = {
  em_producao: { label: "Iniciar produção", help: "Marca que os bonecos deste pedido entraram na fila de impressão." },
  pronto: { label: "Separar para envio", help: "Reserva os pacotes e a caixa no estoque. Precisa ter pacotes prontos." },
  enviado: { label: "Marcar como enviado", help: "Baixa do estoque o que foi reservado." },
  entregue: { label: "Confirmar entrega", help: "" },
} as const;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await getOrder(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const o = d.order;
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const next = nextStatuses(o.status, o.kind, o.modality);
  const portalPending = o.channel === "portal" && o.status === "aberto" && (o.priceDetail as { portal?: { status?: string } } | null)?.portal?.status === "aguardando";
  const draft = o.modality === "faturada" && o.status === "aberto" && !portalPending;
  const bonusLines = d.lines.map((x) => x.line).filter((l) => l.bonus);
  const docsSent = o.status !== "cancelado" && (o.modality === "faturada" || o.channel === "manual" || o.channel === "revenda" || o.channel === "ponto_venda" || o.channel === "portal")
    ? await hasSentDocument(t, o.id) : false;
  const prazo = Number((o.priceDetail as { prazoDias?: number } | null)?.prazoDias ?? d.customer?.paymentDays ?? 28) || 28;
  // venda já entregue que não baixou estoque (antiga, planilha do ML): dá para cancelar o lançamento e lançar de novo
  const stockless = (o.status === "enviado" || o.status === "entregue") && !d.reservations.some((x) => x.r.status === "consumida");
  const canCancel = next.includes("cancelado") || stockless;
  const canSteps = {
    em_producao: can(t, "production.plan") || can(t, "sales.manage"),
    pronto: can(t, "shipping.manage") || can(t, "sales.manage"),
    enviado: can(t, "shipping.manage") || can(t, "sales.manage"),
    entregue: can(t, "shipping.manage") || can(t, "sales.manage"),
  };
  const steps = (["em_producao", "pronto", "enviado", "entregue"] as const).filter((s) => next.includes(s) && canSteps[s]);
  const a = o.shippingAddress;
  const addr = [a.logradouro && `${a.logradouro}${a.numero ? `, ${a.numero}` : ""}`, a.complemento, a.bairro,
    a.cidade && `${a.cidade}${a.uf ? `/${a.uf}` : ""}`, a.cep && `CEP ${a.cep.replace(/(\d{5})(\d{3})/, "$1-$2")}`].filter(Boolean).join(" · ");
  const phone = o.customerPhone ? o.customerPhone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3") : null;
  // pedido do site: o que o ERP mandou (ou ainda vai mandar) ao /pedidos
  const sitePend = o.channel === "site" && o.externalRef ? (await siteOutboxFor(t, o.externalRef)).filter((x) => x.status === "pendente") : [];
  const ACT: Record<string, string> = { enviado: "envio", reabrir: "desfazer envio", nota: "nota", arquivar: "arquivar", desarquivar: "desarquivar" };
  // botão de WhatsApp (mensagem da situação; marketplace, cancelado e estornado não têm)
  const [wctx, wlast] = await Promise.all([whatsContext(t, [o.id]), lastWhatsapp(t, [o.id])]);
  const wplan = whatsPlan({ status: o.status, channel: o.channel, modality: o.modality, refundedAt: o.refundedAt, customerName: o.customerName,
    phone: wctx.get(o.id)?.phone, reseller: wctx.get(o.id)?.reseller });
  const wl = wlast.get(o.id);
  const doc = o.customerDoc ? (o.customerDoc.length === 14 ? formatCnpj(o.customerDoc) : o.customerDoc.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")) : null;
  return (
    <>
      <div className="crumbs"><Link href="/app/pedidos">Pedidos</Link> / {formatOrderNumber(o.number)}</div>
      <div className="page-head">
        <div>
          <h1>{o.modality === "consignacao" ? "Consignado" : "Pedido"} {formatOrderNumber(o.number)} <StatusBadge status={o.status} modality={o.modality} invoicedOn={o.invoicedOn} priceDetail={o.priceDetail} /></h1>
          <p>{o.modality === "venda" ? KIND_LABEL[o.kind] : MODALITY_LABEL[o.modality]}{d.lot && <> · {d.lot.name}</>} · {channelLabel(o)}
            {d.parent && <> · acerto do <Link href={`/app/pedidos/${d.parent.id}`}>consignado {formatOrderNumber(d.parent.number)}</Link></>}{o.externalRef && <> · {o.externalRef}</>}{o.plateNo && <> · <b>plaquinha nº {o.plateNo}</b></>} · sai de {d.unit?.name} · criado em {fmt.format(o.createdAt)}</p>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
          {wplan.show && <WhatsMenu orderId={o.id} options={wplan.options.map((k) => ({ key: k, label: TEMPLATES[k].label }))}
            disabled={wplan.phone ? null : "sem WhatsApp"} last={wl ? { at: wl.at.toISOString(), note: wl.note } : null} />}
          {o.status === "aberto" && !portalPending && can(t, "sales.manage") && <Link className="btn btn-ghost" href={`/app/pedidos/${o.id}/editar`}>Editar</Link>}
        </div>
      </div>

      {sitePend.length > 0 && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          <b>Site não atualizado:</b> {sitePend.map((x) => ACT[x.action]).join(", ")} ainda não chegou ao /pedidos do site
          {sitePend[0].lastError && <> ({sitePend[0].lastError})</>}. O ERP tenta de novo a cada 5 minutos.
          {can(t, "sales.manage") && <ActionForm action={retrySiteAction} inline className="row" style={{ display: "inline-flex", marginLeft: 8 }}>
            <input type="hidden" name="ref" value={o.externalRef ?? ""} /><Submit className="btn btn-ghost btn-sm" pendingText="Tentando…">Tentar agora</Submit></ActionForm>}
        </div>
      )}

      {portalPending && can(t, "sales.manage") && (
        <section className="card" style={{ marginBottom: 16, borderLeft: "4px solid var(--yellow)" }}>
          <div className="card-head"><h2>Pedido do Portal do Lojista</h2></div>
          <p className="muted small">A loja fez este pedido pelo portal ({o.modality === "venda" ? "Pix" : o.modality === "faturada" ? "Faturado" : "Consignado"}). Ainda não separa estoque nem conta na meta.
            {o.modality === "venda" && " Confirmando, a loja recebe a chave Pix e o valor por e-mail. Quando o Pix cair, registre o pagamento."}
            {o.modality === "faturada" && " Confirmando, vira pedido confirmado e o pedido de venda vai por e-mail. Fature quando emitir a nota."}
            {o.modality === "consignacao" && ` Confirmando, vira remessa de consignado saindo de ${d.unit?.name ?? "a unidade do pedido"} (ou reposição, se a loja já tem consignado aberto).`}</p>
          <div className="grid grid-2">
            <ActionForm action={confirmPortalOrderAction}>
              <input type="hidden" name="id" value={o.id} />
              <input type="hidden" name="fromUnitId" value={o.unitId} />
              <div><Submit pendingText="Confirmando…">Confirmar pedido</Submit></div>
            </ActionForm>
            <details>
              <summary className="btn btn-ghost">Recusar</summary>
              <ActionForm action={refusePortalOrderAction} confirm="Recusar e cancelar este pedido?">
                <input type="hidden" name="id" value={o.id} />
                <Field name="reason" label="Motivo (interno)" placeholder="Ex.: sem estoque deste modelo" />
                <Field name="message" label="Mensagem para a loja" placeholder="Ex.: Esse modelo esgotou; volta em 15 dias." />
                <div><Submit className="btn btn-ghost" pendingText="Recusando…">Recusar e avisar a loja</Submit></div>
              </ActionForm>
            </details>
          </div>
        </section>
      )}

      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>{o.modality === "consignacao" ? "Levado ao cliente (total)" : "Itens"}</h2></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Item</th><th>Qtd</th><th>Preço</th><th>Total</th></tr></thead>
            <tbody>{d.lines.map(({ line: l }) => (
              <tr key={l.id}><td>{l.description.replace(" (bonificação)", "")}{l.bonus && <> <span className="badge ok">bonificação</span></>}</td><td>{l.qty}</td>
                <td className="money">{l.bonus ? <span className="muted small">ref. {formatBRL(parseMoney(l.refPrice ?? "0"))}</span> : formatBRL(parseMoney(l.unitPrice))}</td>
                <td className="money">{formatBRL(parseMoney(l.total))}</td></tr>
            ))}</tbody>
            <tfoot>
              <tr><td colSpan={3}>Subtotal</td><td className="money">{formatBRL(parseMoney(o.subtotal))}</td></tr>
              {Number(o.discount) > 0 && <tr><td colSpan={3}>Desconto</td><td className="money">− {formatBRL(parseMoney(o.discount))}</td></tr>}
              {Number(o.shipping) > 0 && <tr><td colSpan={3}>Frete</td><td className="money">{formatBRL(parseMoney(o.shipping))}</td></tr>}
              <tr><td colSpan={3}><b>{o.modality === "consignacao" ? "Valor levado (preço negociado)" : "Total"}</b></td><td className="money"><b>{formatBRL(parseMoney(o.total))}</b></td></tr>
            </tfoot>
          </table></div>
          {bonusLines.length > 0 && <p className="muted small" style={{ marginTop: 8 }}>Bonificação: {bonusLines.reduce((a, l) => a + l.qty, 0)} item(ns),
            valor de referência {formatBRL(bonusLines.reduce((a, l) => a + parseMoney(l.refPrice ?? "0") * BigInt(l.qty), 0n))}. Sai do estoque e entra no custo; fora da meta e da comissão.</p>}
          {o.modality === "faturada" && o.paymentDueOn && !o.paidAt && <p className="muted small" style={{ marginTop: 8 }}>Faturada: vence em {o.paymentDueOn.split("-").reverse().join("/")}. Recebeu? Registre abaixo ou no Financeiro.</p>}
          {o.paidAt && <p className="muted small" style={{ marginTop: 8 }}>Pago em {fmt.format(o.paidAt)} · {o.paymentMethod}{o.paymentRef && ` · ${o.paymentRef}`}</p>}
          {o.trackingCode && <p className="muted small">Rastreio: <span className="mono">{o.trackingCode}</span></p>}
          {can(t, "shipping.manage") && ["pago", "em_producao", "pronto"].includes(o.status) && (
            <div style={{ marginTop: 8 }}><LabelDialog orderId={o.id} label="Etiqueta de envio" /></div>)}
          {o.cancelReason && <div className="alert warn" style={{ marginTop: 8 }}>Cancelado: {o.cancelReason}</div>}
        </section>

        <section className="card">
          <div className="card-head"><h2>Cliente</h2></div>
          <p><b>{o.customerId ? <Link href={`/app/clientes/${o.customerId}`}>{o.customerName}</Link> : o.customerName}</b>
            {d.customer?.segment && <span className="muted small"> · {d.customer.segment}</span>}</p>
          <p className="muted">{[o.customerEmail, phone, doc].filter(Boolean).join(" · ") || "Sem contato informado."}</p>
          <p>{addr || <span className="muted">Sem endereço de entrega.</span>}</p>
          {can(t, "sales.manage") ? (
            <details style={{ marginTop: 8 }} open={!!o.notes}>
              <summary className="small"><b>Nota interna</b>{o.channel === "site" && <span className="muted"> · vai também para o /pedidos do site</span>}</summary>
              <ActionForm action={orderNoteAction} stayOpen>
                <input type="hidden" name="id" value={o.id} />
                <textarea name="note" defaultValue={o.notes ?? ""} rows={2} maxLength={300} aria-label="Nota interna" />
                <div><Submit className="btn btn-ghost btn-sm">Salvar nota</Submit></div>
              </ActionForm>
            </details>
          ) : o.notes && <p className="muted small" style={{ whiteSpace: "pre-wrap" }}>{o.notes}</p>}
        </section>
      </div>

      {o.modality === "consignacao" && !portalPending && o.channel !== "portal" && <ConsignmentPanel orderId={o.id} />}
      {!portalPending && o.modality !== "cortesia" && o.status !== "cancelado" && (o.modality !== "venda" || o.channel === "manual" || o.channel === "revenda" || o.channel === "ponto_venda" || o.channel === "portal") &&
        <DocumentsPanel orderId={o.id} modality={o.modality} email={d.customer?.email ?? o.customerEmail} phone={d.customer?.whatsapp ?? d.customer?.phone ?? o.customerPhone} />}

      {!portalPending && (next.length > 0 || stockless || (o.modality === "faturada" && !o.paidAt && o.status !== "cancelado")) && o.modality !== "consignacao" && (
        <div className="grid grid-3" style={{ marginTop: 16 }}>
          {draft && can(t, "sales.manage") && (
            <section className="card">
              <div className="card-head"><h2>Rascunho</h2></div>
              <p className="muted small">Ainda não é pedido: não conta na meta nem separa estoque. Confira (ou edite) e confirme quando o cliente fechar.</p>
              <ActionForm action={confirmDraftAction}>
                <input type="hidden" name="id" value={o.id} />
                <label className="check"><input type="checkbox" name="sendDoc" defaultChecked={!!(d.customer?.email ?? o.customerEmail)} /> Enviar pedido de venda ao cliente</label>
                <div className="row" style={{ gap: 8 }}><Submit>Confirmar pedido</Submit>
                  <Link className="btn btn-ghost" href={`/app/pedidos/${o.id}/editar`}>Editar</Link></div>
              </ActionForm>
            </section>
          )}
          {o.modality === "faturada" && !draft && o.status !== "cancelado" && !o.paidAt && can(t, "sales.manage") && (
            <section className="card">
              <div className="card-head"><h2>{o.invoicedOn ? "Faturado" : "Faturar"}</h2></div>
              {o.invoicedOn
                ? <p className="small">NF <b>{o.invoiceNumber}</b> de {o.invoicedOn.split("-").reverse().join("/")} · vence {o.paymentDueOn?.split("-").reverse().join("/") ?? "—"}.</p>
                : <p className="muted small">Emitiu a nota e o boleto no Asaas? Registre aqui: o vencimento vira a receber no Financeiro.</p>}
              {bonusLines.length > 0 && <div className="alert warn small">Este pedido tem bonificação: emita também a <b>nota de remessa em bonificação</b> (CFOP 5910 dentro de SC, 6910 fora),
                com {bonusLines.map((l) => `${l.qty} × ${l.description.replace(" (bonificação)", "")} a ${formatBRL(parseMoney(l.refPrice ?? "0"))}`).join("; ")}. Confirme o CFOP com o contador.</div>}
              {o.invoicedOn
                ? <details><summary className="small">Corrigir</summary><InvoiceForm orderId={o.id} today={todayIn(t.timezone)} days={prazo}
                    initial={{ number: o.invoiceNumber ?? "", on: o.invoicedOn, due: o.paymentDueOn }} /></details>
                : <InvoiceForm orderId={o.id} today={todayIn(t.timezone)} days={prazo} />}
            </section>
          )}
          {(next.includes("pago") || (o.modality === "faturada" && !draft && !o.paidAt && o.status !== "cancelado")) && can(t, "sales.manage") && (
            <section className="card">
              <div className="card-head"><h2>Registrar pagamento</h2></div>
              <ActionForm action={payOrderAction}>
                <input type="hidden" name="id" value={o.id} />
                <div className="big-total">{formatBRL(parseMoney(o.total))}</div>
                <DateChips name="paidOn" label="Quando entrou" today={todayIn(t.timezone)} max={todayIn(t.timezone)} tone="green" />
                <SelectField name="paymentMethod" label="Forma" options={METHODS} />
                <Field name="paymentRef" label="Referência / comprovante" placeholder="Ex.: ID do Mercado Pago" help="Com referência, registrar de novo não duplica." />
                {o.lotId && <label className="check"><input type="checkbox" name="overCapacity" /> Registrar acima do limite do lote (pagamento já recebido)</label>}
                <div><Submit className="btn btn-green">Confirmar pagamento</Submit></div>
              </ActionForm>
            </section>
          )}
          {steps.map((s) => (
            <section className="card" key={s}>
              <div className="card-head"><h2>{STEP_TEXT[s].label}</h2></div>
              <ActionForm action={advanceOrderAction}>
                <input type="hidden" name="id" value={o.id} />
                <input type="hidden" name="to" value={s} />
                {STEP_TEXT[s].help && <p className="muted small">{STEP_TEXT[s].help}</p>}
                {s === "enviado" && <Field name="trackingCode" label="Código de rastreio" placeholder="Ex.: BR123456789BR" />}
                <Field name="note" label="Observação (opcional)" />
                <div><Submit>{STEP_TEXT[s].label}</Submit></div>
              </ActionForm>
            </section>
          ))}
          {o.status === "enviado" && canSteps.enviado && (
            <section className="card">
              <div className="card-head"><h2>Desfazer envio</h2></div>
              <p className="muted small">Marcou enviado por engano? O pedido volta para Pronto e o que saiu do estoque no envio volta.{o.channel === "site" && " No site, volta para pago."}</p>
              <ActionForm action={undoShipmentAction} confirm="Desfazer o envio deste pedido?">
                <input type="hidden" name="id" value={o.id} />
                <Field name="reason" label="Motivo (opcional)" />
                <div><Submit className="btn btn-ghost">Desfazer envio</Submit></div>
              </ActionForm>
            </section>
          )}
          {canCancel && can(t, "sales.cancel") && (
            <section className="card">
              <div className="card-head"><h2>{stockless ? "Cancelar lançamento" : "Cancelar"}</h2></div>
              {stockless && <p className="muted small">Lançou errado? Cancele com o motivo e lance de novo. O estoque não muda (esta venda não baixou estoque).</p>}
              <ActionForm action={cancelOrderAction} confirm="Cancelar este pedido? As reservas de estoque serão liberadas.">
                <input type="hidden" name="id" value={o.id} />
                <Field name="reason" label="Motivo (interno)" required />
                {(o.customerEmail || d.customer?.email) && (
                  <>
                    <label className="check"><input type="checkbox" name="notify" defaultChecked={docsSent} /> Avisar o cliente por e-mail</label>
                    <Field name="customerMessage" label="Mensagem ao cliente (opcional)" placeholder="Ex.: Conforme combinado por telefone…" />
                  </>
                )}
                {o.paidAt && <p className="muted small">Pedido pago: o estorno é feito no meio de pagamento.</p>}
                <div><Submit className="btn btn-danger">Cancelar pedido</Submit></div>
              </ActionForm>
            </section>
          )}
        </div>
      )}

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        {o.modality !== "consignacao" && <section className="card">
          <div className="card-head"><h2>Estoque do pedido</h2></div>
          {d.reservations.length === 0 ? (
            <p className="muted">{o.kind === "pre_venda" ? "Pré-venda não reserva estoque até a separação." : "Sem reservas."}</p>
          ) : (
            <table>
              <thead><tr><th>Item</th><th>Qtd</th><th>Situação</th></tr></thead>
              <tbody>{d.reservations.map(({ r, sku, unit }) => (
                <tr key={r.id}><td className="mono">{sku}</td><td>{formatQty(r.qty, unit)}</td>
                  <td><span className={`badge ${r.status === "ativa" ? "info" : r.status === "consumida" ? "ok" : ""}`}>{r.status === "ativa" ? "Reservado" : r.status === "consumida" ? "Baixado" : "Liberado"}</span></td></tr>
              ))}</tbody>
            </table>
          )}
        </section>}
        <section className="card">
          <div className="card-head"><h2>Histórico</h2></div>
          <ol className="stack" style={{ paddingLeft: 18 }}>
            {d.events.map(({ e, actorName }) => (
              <li key={e.id}>
                <b>{statusLabel(e.toStatus, o.modality)}</b> <span className="muted small">· {fmt.format(e.at)}{actorName && ` · ${actorName}`}</span>
                {e.note && <div className="muted small">{e.note}</div>}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
