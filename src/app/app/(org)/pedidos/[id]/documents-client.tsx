"use client";

import { useActionState, useEffect, useState } from "react";
import { generateDocumentAction, markSentAction, resendDocumentAction, type SendState } from "@/app/actions/documents";
import { toast } from "@/app/ui/toast";

type Terms = { payment: string; delivery: string; freight: string; validity: string };

/** depois de gerar: sem provedor de e-mail, oferece WhatsApp / e-mail próprio / copiar link */
function Manual({ m, documentId, orderId, phone }: { m: NonNullable<NonNullable<SendState>["manual"]>; documentId?: string; orderId: string; phone?: string | null }) {
  const wa = phone ? phone.replace(/\D/g, "") : "";
  const waUrl = wa ? `https://api.whatsapp.com/send?phone=${wa.startsWith("55") ? wa : `55${wa}`}&text=${encodeURIComponent(m.text)}` : `https://api.whatsapp.com/send?text=${encodeURIComponent(m.text)}`;
  const mail = `mailto:${m.to}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.text)}`;
  const mark = (to: string) => { if (documentId) void markSentAction(documentId, orderId, to); };
  return (
    <div className="doc-manual">
      <p className="small">O envio automático de e-mail ainda não está ligado. Envie por aqui (a mensagem já vai pronta com o link):</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <a className="btn btn-accent btn-sm" href={waUrl} target="_blank" rel="noreferrer" onClick={() => mark("WhatsApp")}>WhatsApp</a>
        <a className="btn btn-sm" href={mail} onClick={() => mark(m.to)}>Abrir no meu e-mail</a>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard.writeText(m.url); toast("Link copiado."); }}>Copiar link</button>
      </div>
    </div>
  );
}

export function GenerateForm({ orderId, kind, settlementId, email, phone, terms, label }: {
  orderId: string; kind: string; settlementId?: string; email?: string | null; phone?: string | null; terms?: Terms; label: string;
}) {
  const [state, dispatch, pending] = useActionState(generateDocumentAction, undefined);
  useEffect(() => { if (state?.ok && !state.manual) toast(state.message ?? "Feito."); }, [state]);
  if (state?.ok && state.manual) return <Manual m={state.manual} orderId={orderId} phone={phone} />;
  if (state?.ok) return <p className="alert ok">{state.message}</p>;
  return (
    <form action={dispatch} className="form">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="kind" value={kind} />
      {settlementId && <input type="hidden" name="settlementId" value={settlementId} />}
      {state?.error && <div className="alert error" role="alert">{state.error}</div>}
      {terms && (
        <>
          <div className="field"><label htmlFor={`pay-${orderId}`}>Pagamento</label><input id={`pay-${orderId}`} name="payment" defaultValue={terms.payment} maxLength={200} /></div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor={`del-${orderId}`}>Entrega</label><input id={`del-${orderId}`} name="delivery" defaultValue={terms.delivery} maxLength={200} /></div>
            <div className="field"><label htmlFor={`fre-${orderId}`}>Frete</label><input id={`fre-${orderId}`} name="freight" defaultValue={terms.freight} maxLength={120} /></div>
          </div>
          <div className="field"><label htmlFor={`val-${orderId}`}>Validade</label><input id={`val-${orderId}`} name="validity" defaultValue={terms.validity} maxLength={120} /></div>
        </>
      )}
      <div className="field"><label htmlFor={`obs-${orderId}-${kind}`}>Observações (opcional)</label><textarea id={`obs-${orderId}-${kind}`} name="notes" rows={2} maxLength={1000} /></div>
      <div className="field"><label htmlFor={`to-${orderId}-${kind}`}>Enviar para o e-mail</label>
        <input id={`to-${orderId}-${kind}`} name="to" type="email" defaultValue={email ?? ""} placeholder="deixe vazio para só gerar o link" />
        {!email && <div className="help">O cliente não tem e-mail no cadastro.</div>}</div>
      <button className="btn btn-primary" disabled={pending}>{pending ? "Gerando…" : label}</button>
    </form>
  );
}

export function ResendForm({ documentId, orderId, email, phone }: { documentId: string; orderId: string; email?: string | null; phone?: string | null }) {
  const [state, dispatch, pending] = useActionState(resendDocumentAction, undefined);
  useEffect(() => { if (state?.ok && !state.manual) toast(state.message ?? "Enviado."); }, [state]);
  if (state?.ok && state.manual) return <Manual m={state.manual} documentId={documentId} orderId={orderId} phone={phone} />;
  return (
    <form action={dispatch} className="row" style={{ gap: 6, flexWrap: "wrap" }}>
      <input type="hidden" name="documentId" value={documentId} />
      <input type="hidden" name="orderId" value={orderId} />
      <input name="to" type="email" aria-label="E-mail" defaultValue={email ?? ""} placeholder="e-mail do cliente" style={{ minWidth: 200 }} />
      <button className="btn btn-sm" disabled={pending}>{pending ? "Enviando…" : "Enviar"}</button>
      {state?.error && <span className="alert error small">{state.error}</span>}
    </form>
  );
}

export function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard.writeText(url); setDone(true); toast("Link copiado."); }}>{done ? "Copiado" : "Copiar link"}</button>;
}
