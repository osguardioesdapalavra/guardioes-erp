"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createPoint, settlePoint, shipToPoint, updatePoint } from "@/server/modules/consignment/consignment";
import { formatBRL } from "@/server/lib/money";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

const pointFields = (f: FormData) => ({
  name: str(f, "name"), contactName: str(f, "contactName"), phone: str(f, "phone"), email: str(f, "email"), doc: str(f, "doc"),
  city: str(f, "city"), uf: str(f, "uf"), cep: str(f, "cep"), street: str(f, "street"), number: str(f, "number"), complement: str(f, "complement"),
  district: str(f, "district"), unitPrice: str(f, "unitPrice"), suggestedPrice: str(f, "suggestedPrice"),
  settleRule: str(f, "settleRule") as "mensal", paymentDays: str(f, "paymentDays") || "0", notes: str(f, "notes"),
});

export async function createPointAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try { id = (await createPoint(await actorOf(), pointFields(f) as never)).id; }
  catch (e) { return toFormState(e); }
  revalidatePath("/app/consignado");
  redirect(`/app/consignado/${id}`);
}

export async function updatePointAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    await updatePoint(await actorOf(), id, pointFields(f) as never);
    revalidatePath(`/app/consignado/${id}`); revalidatePath("/app/consignado");
    return { ok: true, message: "Ponto atualizado. O novo preço vale para os próximos acertos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

/** Linhas vêm como qty_<itemId>, counted_<itemId>… — só os itens com algum número. */
const linesOf = (f: FormData, prefix: string) => [...f.keys()].filter((k) => k.startsWith(`${prefix}_`)).map((k) => k.slice(prefix.length + 1));

export async function shipAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    const lines = linesOf(f, "qty").map((itemId) => ({ itemId, qty: str(f, `qty_${itemId}`) || "0" }));
    await shipToPoint(await actorOf(), id, { fromUnitId: str(f, "fromUnitId"), lines: lines as never, note: str(f, "note") });
    revalidatePath(`/app/consignado/${id}`); revalidatePath("/app/consignado"); revalidatePath("/app/estoque");
    return { ok: true, message: "Remessa registrada: o estoque passou para o ponto.", at: Date.now() };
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
    const r = await settlePoint(await actorOf(), id, {
      settledOn: str(f, "settledOn"), homeUnitId: str(f, "homeUnitId"), lines: lines as never, notes: str(f, "notes"),
      paidNow: paid ? { paymentMethod: str(f, "paymentMethod") || "pix" } : null,
    });
    revalidatePath(`/app/consignado/${id}`); revalidatePath("/app/consignado"); revalidatePath("/app/financeiro"); revalidatePath("/app/pedidos"); revalidatePath("/app");
    return { ok: true, at: Date.now(), message: r.sold
      ? `Acerto feito: ${r.sold} vendido(s), ${formatBRL(r.total)}${paid ? " recebido" : " a receber"}. O pedido foi gerado.`
      : "Acerto registrado: nada vendido desde a última visita." };
  } catch (e) { return toFormState(e); }
}
