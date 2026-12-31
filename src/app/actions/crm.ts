"use server";

import { revalidatePath } from "next/cache";
import { createProspect, createTask, createVendorOrder, previewVendorOrder, registerVisit, setStage, setTaskStatus, type Stage } from "@/server/modules/crm/crm";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { fileFrom } from "@/server/modules/files/attachments";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const touch = (id?: string) => {
  for (const p of ["/app/crm", "/app/crm/prospeccao", "/app/comercial/carteira"]) revalidatePath(p);
  if (id) revalidatePath(`/app/crm/${id}`);
};

export async function registerVisitAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const customerId = str(f, "customerId");
    await registerVisit(await actorOf(), {
      customerId, channel: (str(f, "channel") || "visita") as "visita", result: str(f, "result") as "pediu",
      packsLeft: str(f, "packsLeft").trim(), note: str(f, "note"), nextInDays: str(f, "nextInDays"), nextTitle: str(f, "nextTitle"),
      closeOpen: str(f, "closeOpen") === "on",
    }, await fileFrom(f, "photo"));
    touch(customerId);
    return { ok: true, message: "Visita registrada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function createTaskAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const customerId = str(f, "customerId");
    await createTask(await actorOf(), { customerId, title: str(f, "title"), dueOn: str(f, "dueOn") });
    touch(customerId);
    return { ok: true, message: "Tarefa criada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function setTaskStatusAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const t = await setTaskStatus(await actorOf(), str(f, "id"), str(f, "status") === "cancelada" ? "cancelada" : "feita");
    touch(t.customerId);
    return { ok: true, message: str(f, "status") === "cancelada" ? "Tarefa cancelada." : "Feito!", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function createProspectAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await createProspect(await actorOf(), {
      name: str(f, "name"), city: str(f, "city"), uf: str(f, "uf"), segment: str(f, "segment"), contactName: str(f, "contactName"),
      whatsapp: str(f, "whatsapp"), street: str(f, "street"), number: str(f, "number"), district: str(f, "district"), notes: str(f, "notes"),
      stage: (str(f, "stage") || "lista") as "lista",
    });
    touch();
    return { ok: true, message: "Prospect adicionado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function setStageAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    await setStage(await actorOf(), id, str(f, "stage") as Stage, str(f, "lostReason"));
    touch(id);
    return { ok: true, message: "Etapa atualizada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

type VendorLines = { customerId: string; lines: { itemId: string; qty: number }[]; notes?: string };
export async function previewVendorOrderAction(input: VendorLines) {
  try { return { ok: true as const, ...(await previewVendorOrder(await actorOf(), input)) }; }
  catch (e) { const r = toFormState(e); return { ok: false as const, error: r?.error ?? "Não foi possível calcular." }; }
}
export async function createVendorOrderAction(input: VendorLines) {
  try {
    const o = await createVendorOrder(await actorOf(), input);
    touch(input.customerId); revalidatePath("/app/crm/pedidos"); revalidatePath("/app/pedidos");
    return { ok: true as const, message: `Pedido P${String(o.number).padStart(5, "0")} enviado ao escritório: ${formatBRL(parseMoney(o.total))}.` };
  } catch (e) { const r = toFormState(e); return { ok: false as const, error: r?.error ?? "Não foi possível enviar." }; }
}
