"use server";

import { revalidatePath } from "next/cache";
import { recoveryWhatsapp, registerContact } from "@/server/modules/sales/recovery";
import { orderWhatsappSend } from "@/server/modules/sales/whatsapp-orders";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export async function recoveryWhatsappAction(id: string): Promise<{ url?: string; error?: string }> {
  try { const r = await recoveryWhatsapp(await actorOf(), id); revalidatePath("/app/recuperar"); return { url: r.url }; }
  catch (e) { const s = toFormState(e); return { error: s?.error ?? "Não deu para montar a mensagem." }; }
}

export async function registerContactAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const result = str(f, "result");
    await registerContact(await actorOf(), str(f, "id"), { result: (result || null) as "vai_pagar" | "desistiu" | "sem_resposta" | null, note: str(f, "note") });
    revalidatePath("/app/recuperar"); revalidatePath("/app", "layout");
    return { ok: true, message: "Contato registrado." };
  } catch (e) { return toFormState(e); }
}

/** Botão de WhatsApp do pedido: devolve o link do WhatsApp e grava "WhatsApp: {modelo}" no histórico. */
export async function orderWhatsappAction(orderId: string, key?: string): Promise<{ url?: string; label?: string; at?: string; error?: string }> {
  try {
    const r = await orderWhatsappSend(await actorOf(), orderId, key);
    revalidatePath("/app/pedidos"); revalidatePath(`/app/pedidos/${orderId}`);
    return { url: r.url, label: r.label, at: r.at };
  } catch (e) { const s = toFormState(e); return { error: s?.error ?? "Não deu para montar a mensagem." }; }
}
