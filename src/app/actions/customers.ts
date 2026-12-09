"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createCustomer, updateCustomer, type CustomerInput } from "@/server/modules/customers/customers";
import { savePriceTable } from "@/server/modules/sales/pricing";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

const fields = (f: FormData): CustomerInput => ({
  person: (str(f, "person") || "pf") as "pf", name: str(f, "name"), tradeName: str(f, "tradeName"), doc: str(f, "doc"), ie: str(f, "ie"),
  ieStatus: (str(f, "ieStatus") || "nao_contribuinte") as "isento", segment: str(f, "segment"), contactName: str(f, "contactName"),
  phone: str(f, "phone"), whatsapp: str(f, "whatsapp"), email: str(f, "email"),
  cep: str(f, "cep"), street: str(f, "street"), number: str(f, "number"), complement: str(f, "complement"), district: str(f, "district"),
  city: str(f, "city"), uf: str(f, "uf"), ibge: str(f, "ibge"),
  priceTableId: str(f, "priceTableId"), sellerId: str(f, "sellerId"), defaultModality: (str(f, "defaultModality") || "venda") as "venda", reseller: f.get("tipo") ? f.get("tipo") === "lojista" : undefined,
  paymentDays: str(f, "paymentDays") || "0", settleRule: (str(f, "settleRule") || "mensal") as "mensal",
  consignPrice: str(f, "consignPrice"), suggestedPrice: str(f, "suggestedPrice"), notes: str(f, "notes"),
});

export async function createCustomerAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try { id = (await createCustomer(await actorOf(), fields(f))).id; } catch (e) { return toFormState(e); }
  revalidatePath("/app/clientes");
  redirect(`/app/clientes/${id}`);
}

export async function updateCustomerAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    await updateCustomer(await actorOf(), id, fields(f));
    revalidatePath(`/app/clientes/${id}`); revalidatePath("/app/clientes");
    return { ok: true, message: "Cliente salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function savePriceTableAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const mins = f.getAll("tierMin").map(String), prices = f.getAll("tierPrice").map(String);
    const tiers = mins.map((m, i) => ({ minQty: m, price: prices[i] ?? "" })).filter((t) => t.minQty.trim() || t.price.trim());
    await savePriceTable(await actorOf(), str(f, "id") || null, {
      name: str(f, "name"), mode: (str(f, "mode") || "faixas") as "faixas", tiers: tiers as never, isDefault: str(f, "isDefault") === "on", notes: str(f, "notes"),
    });
    revalidatePath("/app/configuracoes/precos");
    return { ok: true, message: "Tabela de preço salva. Vale para os próximos pedidos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
