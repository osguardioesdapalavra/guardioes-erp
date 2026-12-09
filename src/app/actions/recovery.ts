"use server";

import { revalidatePath } from "next/cache";
import { orderWhatsapp, recoveryWhatsapp, registerContact, saveTemplate } from "@/server/modules/sales/recovery";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export async function recoveryWhatsappAction(id: string): Promise<{ phone?: string; text?: string; error?: string }> {
  try { const r = await recoveryWhatsapp(await actorOf(), id); revalidatePath("/app/recuperar"); return r; }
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

export async function saveTemplateAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await saveTemplate(await actorOf(), str(f, "key"), str(f, "body"));
    revalidatePath("/app/recuperar");
    return { ok: true, message: "Mensagem salva." };
  } catch (e) { return toFormState(e); }
}

export async function orderWhatsappAction(orderId: string): Promise<{ phone?: string; text?: string; error?: string }> {
  try { return await orderWhatsapp(await actorOf(), orderId); }
  catch (e) { const s = toFormState(e); return { error: s?.error ?? "Não deu para montar a mensagem." }; }
}
