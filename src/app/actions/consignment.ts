"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CONTACT_KINDS, createConsignment, recordContact, restockConsignment, settleConsignment } from "@/server/modules/consignment/consignment";
import { createCustomer } from "@/server/modules/customers/customers";
import { autoSendDocument } from "@/server/modules/sales/documents";
import { formatBRL } from "@/server/lib/money";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

/** Linhas do formulário de pedido: listas paralelas lineItem[] e lineQty[]. */
const orderLines = (f: FormData) => {
  const ids = f.getAll("lineItem").map(String), qtys = f.getAll("lineQty").map(String);
  return ids.map((itemId, i) => ({ itemId, qty: Number(qtys[i] || "0") })).filter((l) => l.itemId && l.qty > 0);
};
/** Linhas da tela do consignado: qty_<itemId>, counted_<itemId>… */
const linesOf = (f: FormData, prefix: string) => [...f.keys()].filter((k) => k.startsWith(`${prefix}_`)).map((k) => k.slice(prefix.length + 1));

const touch = (id?: string) => {
  if (id) revalidatePath(`/app/pedidos/${id}`);
  for (const p of ["/app/pedidos", "/app/clientes", "/app/estoque", "/app/financeiro", "/app"]) revalidatePath(p);
};

export async function createConsignmentAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try {
    const actor = await actorOf();
    let customerId = str(f, "customerId");
    if (!customerId) {   // cliente novo digitado no pedido: cadastra antes (consignação precisa do cadastro)
      const doc = str(f, "customerDoc").replace(/[^0-9A-Za-z]/g, "");
      customerId = (await createCustomer(actor, {
        person: doc.length === 14 ? "pj" : "pf", name: str(f, "customerName"), doc, email: str(f, "customerEmail"), phone: str(f, "customerPhone"),
        cep: str(f, "cep"), street: str(f, "logradouro"), number: str(f, "numero"), complement: str(f, "complemento"), district: str(f, "bairro"),
        city: str(f, "cidade"), uf: str(f, "uf"), segment: "Ponto de venda", defaultModality: "consignacao",
      })).id;
    }
    id = (await createConsignment(actor, {
      customerId, sellerId: str(f, "sellerId"), fromUnitId: str(f, "unitId"), lines: orderLines(f), packPrice: str(f, "packPrice"),
      suggestedPrice: str(f, "suggestedPrice"), paymentDays: str(f, "paymentDays") || "0", settleRule: (str(f, "settleRule") || "mensal") as "mensal",
      soldOn: str(f, "soldOn"), notes: str(f, "notes"),
    } as never)).id;
    await autoSendDocument(actor, id, "romaneio");
  } catch (e) { return toFormState(e); }
  touch();
  redirect(`/app/pedidos/${id}`);
}

export async function restockAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const lines = linesOf(f, "qty").map((itemId) => ({ itemId, qty: str(f, `qty_${itemId}`) || "0" })).filter((l) => Number(l.qty) > 0);
    if (!lines.length) return { error: "Informe quantos pacotinhos vão.", at: Date.now() };
    const actor = await actorOf();
    await restockConsignment(actor, id, { fromUnitId: str(f, "fromUnitId"), lines: lines as never, note: str(f, "note") });
    const sent = await autoSendDocument(actor, id, "romaneio");
    touch(id);
    return { ok: true, message: `Reposição registrada: o estoque passou para o cliente.${sent ? ` Romaneio enviado para ${sent}.` : ""}`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function settleAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const lines = linesOf(f, "counted").map((itemId) => ({
      itemId, counted: str(f, `counted_${itemId}`), returned: str(f, `returned_${itemId}`) || "0", restock: str(f, `restock_${itemId}`) || "0",
    }));
    if (lines.some((l) => l.counted.trim() === "")) return { error: "Preencha quanto sobrou de cada item (0 se acabou).", at: Date.now() };
    const paid = str(f, "paidNow") === "on";
    const actor = await actorOf();
    const r = await settleConsignment(actor, id, {
      settledOn: str(f, "settledOn"), homeUnitId: str(f, "homeUnitId"), lines: lines as never, notes: str(f, "notes"),
      paidNow: paid ? { paymentMethod: str(f, "paymentMethod") || "pix" } : null, close: str(f, "close") === "on",
    });
    const sent = await autoSendDocument(actor, id, "acerto", { settlementId: r.settlementId });
    touch(id);
    const parts = [r.sold ? `${r.sold} vendido(s), ${formatBRL(r.total)}${paid ? " recebido" : " a receber"}` : "nada vendido desde a última visita",
      r.closed ? "consignação encerrada" : `${r.left} ficam no cliente`];
    return { ok: true, at: Date.now(), message: `Acerto feito: ${parts.join("; ")}.${sent ? ` Romaneio enviado para ${sent}.` : ""}` };
  } catch (e) { return toFormState(e); }
}

/** Anota ligação, WhatsApp ou visita (painel dos consignados e ficha do cliente). */
export async function recordContactAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const c = await recordContact(await actorOf(), { customerId: str(f, "customerId"), kind: str(f, "kind") as never, contactedOn: str(f, "contactedOn"),
      note: str(f, "note"), nextOn: str(f, "nextOn") });
    revalidatePath("/app/consignados"); revalidatePath(`/app/clientes/${c.customerId}`);
    return { ok: true, message: `${CONTACT_KINDS[c.kind as keyof typeof CONTACT_KINDS]} anotada: ${c.customerName}.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}
