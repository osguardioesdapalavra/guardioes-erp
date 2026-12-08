"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  approveApplication, confirmPortalRequest, invitePortalUser, markInReview, portalWhatsapp, rejectApplication, saveCustomerPortal, setPortalUserStatus,
} from "@/server/modules/portal/portal";
import { cancelOrder } from "@/server/modules/sales/orders";
import { notifyCanceled } from "@/server/modules/sales/documents";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const on = (f: FormData, k: string) => str(f, k) === "on";

export async function approveApplicationAction(_: FormState, f: FormData): Promise<FormState> {
  let customerId: string;
  try {
    ({ customerId } = await approveApplication(await actorOf(), str(f, "id"), {
      priceTableId: str(f, "priceTableId") || null, creditApproved: on(f, "creditApproved"), consignApproved: on(f, "consignApproved"),
      minOrderPacks: str(f, "minOrderPacks") || "30", paymentDays: str(f, "paymentDays") || null, note: str(f, "note"),
    }));
    revalidatePath("/app/comercial/revendedores"); revalidatePath("/app");
  } catch (e) { return toFormState(e); }
  redirect(`/app/clientes/${customerId}?aprovado=1`);
}

export async function rejectApplicationAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await rejectApplication(await actorOf(), str(f, "id"), { note: str(f, "note"), notify: on(f, "notify"), message: str(f, "message") });
    revalidatePath("/app/comercial/revendedores"); revalidatePath("/app");
  } catch (e) { return toFormState(e); }
  redirect("/app/comercial/revendedores");
}

export async function reviewApplicationAction(_: FormState, f: FormData): Promise<FormState> {
  try { await markInReview(await actorOf(), str(f, "id")); revalidatePath("/app/comercial/revendedores"); return { ok: true, message: "Marcado como em análise.", at: Date.now() }; }
  catch (e) { return toFormState(e); }
}

export async function saveCustomerPortalAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const r = await saveCustomerPortal(await actorOf(), id, {
      portalEnabled: on(f, "portalEnabled"), creditApproved: on(f, "creditApproved"), consignApproved: on(f, "consignApproved"), portalPdv: on(f, "portalPdv"),
      minOrderPacks: str(f, "minOrderPacks") || "30", creditLimit: str(f, "creditLimit") || null,
    });
    revalidatePath(`/app/clientes/${id}`);
    return { ok: true, message: r.invited ? `Portal liberado. Os dados de acesso foram enviados para ${r.invited}.` : "Condições do portal salvas.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function invitePortalUserAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const r = await invitePortalUser(await actorOf(), id, { name: str(f, "name"), email: str(f, "email") });
    revalidatePath(`/app/clientes/${id}`);
    return { ok: true, message: `Link enviado por e-mail. Se preferir mandar pelo WhatsApp: ${r.link}`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function portalUserStatusAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const status = str(f, "status") === "bloqueado" ? "bloqueado" : "ativo";
    await setPortalUserStatus(await actorOf(), str(f, "userId"), status);
    revalidatePath(`/app/clientes/${str(f, "id")}`);
    return { ok: true, message: status === "bloqueado" ? "Acesso bloqueado." : "Acesso liberado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function confirmPortalOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const r = await confirmPortalRequest(await actorOf(), id, { fromUnitId: str(f, "fromUnitId") || null });
    revalidatePath(`/app/pedidos/${id}`); revalidatePath("/app/pedidos"); revalidatePath("/app");
    if (r.remessaId) redirect(`/app/pedidos/${r.remessaId}`);
    return { ok: true, message: "Pedido confirmado. O lojista foi avisado por e-mail.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function refusePortalOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const reason = str(f, "reason").trim() || "Pedido do portal recusado.";
    const actor = await actorOf();
    await cancelOrder(actor, id, reason);
    await notifyCanceled(actor, id, str(f, "message") || reason);
    revalidatePath(`/app/pedidos/${id}`); revalidatePath("/app/pedidos"); revalidatePath("/app");
    return { ok: true, message: "Pedido recusado. O lojista foi avisado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

/** devolve o endereço do WhatsApp com a mensagem pronta (o botão abre em outra aba) */
export async function portalWhatsappAction(customerId: string, portalUserId: string): Promise<{ phone?: string; text?: string; error?: string }> {
  try { return await portalWhatsapp(await actorOf(), customerId, portalUserId); }
  catch (e) { const s = toFormState(e); return { error: s?.error ?? "Não deu para montar a mensagem." }; }
}
