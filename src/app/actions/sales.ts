"use server";

import { autoSendDocument, notifyCanceled } from "@/server/modules/sales/documents";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  confirmDraft, invoiceOrder, advanceOrder, cancelOrder, createLot, createOrder, markPaid, updateLot, updateOrder, type OrderInput,
} from "@/server/modules/sales/orders";
import type { OrderStatus } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";
import { createConsignmentAction } from "./consignment";

const actorOf = async () => {
  const t = await requireTenant();
  return { userId: t.userId, orgId: t.orgId, ip: t.ip };
};

/** Linhas do formulário: listas paralelas lineItem[] e lineQty[]; linhas vazias são ignoradas. */
function lines(f: FormData) {
  const ids = f.getAll("lineItem").map(String), qtys = f.getAll("lineQty").map(String), prices = f.getAll("linePrice").map(String);
  const bonus = f.getAll("lineBonus").map(String);
  return ids.map((itemId, i) => ({ itemId, qty: qtys[i], unitPrice: prices[i] ?? "", bonus: bonus[i] === "1" })).filter((l) => l.itemId)
    .map((l) => ({ itemId: l.itemId, qty: Number(l.qty || "1"), unitPrice: l.bonus ? "" : l.unitPrice, bonus: l.bonus }));
}

function orderFields(f: FormData): OrderInput {
  return {
    kind: str(f, "kind") as OrderInput["kind"],
    modality: (str(f, "modality") || "venda") as OrderInput["modality"],
    customerId: str(f, "customerId"), sellerId: str(f, "sellerId"), priceTableId: str(f, "priceTableId"), courtesyReason: str(f, "courtesyReason"),
    channel: (str(f, "channel") || "manual") as OrderInput["channel"],
    lotId: str(f, "kind") === "pre_venda" ? str(f, "lotId") || null : null, unitId: str(f, "unitId"),
    customerName: str(f, "customerName"), customerEmail: str(f, "customerEmail"), customerPhone: str(f, "customerPhone"),
    customerDoc: str(f, "customerDoc"),
    shippingAddress: {
      cep: str(f, "cep"), logradouro: str(f, "logradouro"), numero: str(f, "numero"), complemento: str(f, "complemento"),
      bairro: str(f, "bairro"), cidade: str(f, "cidade"), uf: str(f, "uf"),
    },
    lines: lines(f), discount: str(f, "discount"), shipping: str(f, "shipping"),
    externalRef: str(f, "externalRef"), notes: str(f, "notes"),
    soldOn: str(f, "soldOn"),
    payment: f.get("paid") === "on"
      ? { paymentMethod: str(f, "paymentMethod"), paidOn: str(f, "paidOn"), paymentRef: str(f, "paymentRef") } : null,
    alreadyDelivered: f.get("alreadyDelivered") === "on",
    takeStock: f.get("alreadyDelivered") === "on" && f.get("oldSale") !== "on",
    paymentDueOn: f.get("paid") === "on" && str(f, "modality") !== "faturada" ? "" : str(f, "paymentDueOn"),
    paymentDays: str(f, "paymentDays") || null,
    draft: str(f, "draft") === "1",
  } as OrderInput;
}

export async function createOrderAction(state: FormState, f: FormData): Promise<FormState> {
  if (str(f, "modality") === "consignacao") return createConsignmentAction(state, f);
  let id: string;
  try {
    const actor = await actorOf();
    id = (await createOrder(actor, orderFields(f)))!.id;
    if (f.get("sendDoc") === "on" && str(f, "draft") !== "1") await autoSendDocument(actor, id, "pedido");
  } catch (e) { return toFormState(e); }
  redirect(`/app/pedidos/${id}`);
}

export async function confirmDraftAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const actor = await actorOf();
    const id = str(f, "id");
    await confirmDraft(actor, id);
    const sent = f.get("sendDoc") === "on" ? await autoSendDocument(actor, id, "pedido") : null;
    revalidatePath(`/app/pedidos/${id}`); revalidatePath("/app/pedidos");
    return { ok: true, message: `Pedido confirmado.${sent ? ` Pedido de venda enviado para ${sent}.` : ""}`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function invoiceOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    await invoiceOrder(await actorOf(), id, { invoiceNumber: str(f, "invoiceNumber"), invoicedOn: str(f, "invoicedOn"), dueOn: str(f, "dueOn") });
    for (const p of [`/app/pedidos/${id}`, "/app/pedidos", "/app/financeiro", "/app"]) revalidatePath(p);
    return { ok: true, message: "Faturado: o a receber já está no Financeiro.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function updateOrderAction(_: FormState, f: FormData): Promise<FormState> {
  const id = str(f, "id");
  try { await updateOrder(await actorOf(), id, orderFields(f)); } catch (e) { return toFormState(e); }
  redirect(`/app/pedidos/${id}`);
}

export async function payOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const r = await markPaid(await actorOf(), str(f, "id"), {
      paymentMethod: str(f, "paymentMethod"), paymentRef: str(f, "paymentRef"), paidOn: str(f, "paidOn"), note: str(f, "note"),
      overCapacity: f.get("overCapacity") === "on",
    });
    revalidatePath(`/app/pedidos/${str(f, "id")}`);
    return { ok: true, message: r.repeated ? "Esse pagamento já estava registrado." : "Pagamento registrado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function advanceOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await advanceOrder(await actorOf(), str(f, "id"), str(f, "to") as OrderStatus, { note: str(f, "note"), trackingCode: str(f, "trackingCode") });
    revalidatePath(`/app/pedidos/${str(f, "id")}`);
    return { ok: true, message: "Status atualizado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function cancelOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const actor = await actorOf();
    await cancelOrder(actor, str(f, "id"), str(f, "reason"));
    const sent = f.get("notify") === "on" ? await notifyCanceled(actor, str(f, "id"), str(f, "customerMessage")) : null;
    revalidatePath(`/app/pedidos/${str(f, "id")}`);
    return { ok: true, message: `Pedido cancelado e reservas liberadas.${sent ? ` Cliente avisado em ${sent}.` : ""}`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

function lotFields(f: FormData) {
  return { name: str(f, "name"), capacity: str(f, "capacity"), opensOn: str(f, "opensOn"), closesOn: str(f, "closesOn"), shipsOn: str(f, "shipsOn"), notes: str(f, "notes") };
}

export async function createLotAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await createLot(await actorOf(), lotFields(f));
    revalidatePath("/app/pedidos/lotes");
    return { ok: true, message: "Lote criado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function updateLotAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateLot(await actorOf(), str(f, "id"), { ...lotFields(f), closed: f.get("closed") === "on" });
    revalidatePath("/app/pedidos/lotes");
    return { ok: true, message: "Lote salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
