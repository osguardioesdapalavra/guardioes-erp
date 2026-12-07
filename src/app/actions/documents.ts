"use server";

import { revalidatePath } from "next/cache";
import { acceptDocument, generateDocument, markDocumentSent, sendDocument, type DocKind } from "@/server/modules/sales/documents";
import { requestMeta, requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export type SendState = (NonNullable<FormState> & { manual?: { to: string; subject: string; text: string; url: string } }) | undefined;

/** gera o documento e já envia ao e-mail do cliente (ou devolve o texto para enviar por conta própria) */
export async function generateDocumentAction(_: SendState, f: FormData): Promise<SendState> {
  try {
    const actor = await actorOf();
    const orderId = str(f, "orderId");
    const kind = str(f, "kind") as DocKind;
    const doc = await generateDocument(actor, orderId, {
      kind, settlementId: str(f, "settlementId") || null,
      terms: { payment: str(f, "payment"), delivery: str(f, "delivery"), freight: str(f, "freight"), validity: str(f, "validity"), notes: str(f, "notes") },
    });
    revalidatePath(`/app/pedidos/${orderId}`);
    const to = str(f, "to");
    if (!to) return { ok: true, message: "Documento gerado. Use o link para enviar.", at: Date.now() };
    const r = await sendDocument(actor, doc.id, { to });
    if (r.sent) return { ok: true, message: `Enviado para ${r.to}.`, at: Date.now() };
    return { ok: true, message: "Documento gerado.", manual: { to: r.to, subject: r.subject, text: r.text, url: r.url }, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function resendDocumentAction(_: SendState, f: FormData): Promise<SendState> {
  try {
    const r = await sendDocument(await actorOf(), str(f, "documentId"), { to: str(f, "to") });
    revalidatePath(`/app/pedidos/${str(f, "orderId")}`);
    if (r.sent) return { ok: true, message: `Enviado para ${r.to}.`, at: Date.now() };
    return { ok: true, message: "Pronto para enviar.", manual: { to: r.to, subject: r.subject, text: r.text, url: r.url }, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function markSentAction(documentId: string, orderId: string, to: string) {
  await markDocumentSent(await actorOf(), documentId, to);
  revalidatePath(`/app/pedidos/${orderId}`);
}

/** aceite do cliente pelo link (sem login) */
export async function acceptDocumentAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const token = str(f, "token");
    await acceptDocument(token, { name: str(f, "name"), doc: str(f, "doc"), agree: (f.get("agree") === "on") as true }, await requestMeta());
    revalidatePath(`/d/${token}`);
    return { ok: true, message: "Obrigado! Seu aceite foi registrado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
