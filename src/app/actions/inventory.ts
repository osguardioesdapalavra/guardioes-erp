"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createItem, setComponents, setItemArchived, updateItem, type ItemInput } from "@/server/modules/catalog/catalog";
import {
  consumeReservation, countStock, countStockBatch, moveStock, releaseReservation, transferStock,
} from "@/server/modules/inventory/inventory";
import { DomainError } from "@/server/lib/errors";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => {
  const t = await requireTenant();
  return { userId: t.userId, orgId: t.orgId, ip: t.ip };
};

/** Atributos no formulário: uma linha "chave: valor" por atributo. */
function parseAttributes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [i, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    const at = line.indexOf(":");
    if (at < 1) throw new DomainError("validation", `Atributo na linha ${i + 1}: use o formato "chave: valor".`, { attributes: "Formato chave: valor." });
    out[line.slice(0, at).trim().toLowerCase().replace(/\s+/g, "_")] = line.slice(at + 1).trim();
  }
  return out;
}

function itemFields(f: FormData): ItemInput {
  return {
    sku: str(f, "sku"), name: str(f, "name"), description: str(f, "description"),
    kind: str(f, "kind") as ItemInput["kind"], unit: (str(f, "unit") || "un") as ItemInput["unit"],
    category: str(f, "category"), brand: str(f, "brand"), sellable: f.get("sellable") === "on",
    price: str(f, "price"), costRef: str(f, "costRef"), minStock: str(f, "minStock"),
    ncm: str(f, "ncm"), gtin: str(f, "gtin"), attributes: parseAttributes(str(f, "attributes")),
    ...(f.has("portalForm") ? { portalVisible: f.get("portalVisible") === "on", portalBlurb: str(f, "portalBlurb"), suggestedRetail: str(f, "suggestedRetail") } : {}),
  };
}

export async function createItemAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try { id = (await createItem(await actorOf(), itemFields(f)))!.id; } catch (e) { return toFormState(e); }
  redirect(`/app/catalogo/${id}`);
}

export async function updateItemAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateItem(await actorOf(), str(f, "id"), itemFields(f));
    revalidatePath(`/app/catalogo/${str(f, "id")}`);
    return { ok: true, message: "Item salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function archiveItemAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await setItemArchived(await actorOf(), str(f, "id"), str(f, "archived") === "1");
    revalidatePath(`/app/catalogo/${str(f, "id")}`);
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function componentsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const ids = f.getAll("componentId").map(String), qtys = f.getAll("componentQty").map(String);
    const list = ids.map((componentId, i) => ({ componentId, qty: qtys[i] })).filter((c) => c.componentId && c.qty.trim());
    await setComponents(await actorOf(), str(f, "id"), list);
    revalidatePath(`/app/catalogo/${str(f, "id")}`);
    return { ok: true, message: "Composição salva.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function moveAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await moveStock(await actorOf(), {
      itemId: str(f, "itemId"), unitId: str(f, "unitId"), kind: str(f, "kind") as "entrada",
      qty: str(f, "qty"), reason: str(f, "reason"), unitCost: str(f, "unitCost"), refType: str(f, "refType"), refId: str(f, "refId"),
    });
    revalidatePath("/app/estoque");
    return { ok: true, message: "Movimento registrado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function transferAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await transferStock(await actorOf(), {
      itemId: str(f, "itemId"), fromUnitId: str(f, "fromUnitId"), toUnitId: str(f, "toUnitId"), qty: str(f, "qty"), reason: str(f, "reason"),
    });
    revalidatePath("/app/estoque");
    return { ok: true, message: "Transferência registrada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function countAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const m = await countStock(await actorOf(), { itemId: str(f, "itemId"), unitId: str(f, "unitId"), counted: str(f, "counted"), reason: str(f, "reason") });
    revalidatePath("/app/estoque");
    return { ok: true, at: Date.now(), message: m ? "Contagem registrada e diferença lançada." : "Contagem confere com o sistema. Nada a ajustar." };
  } catch (e) { return toFormState(e); }
}

export async function reservationAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const actor = await actorOf();
    if (str(f, "op") === "consumir") await consumeReservation(actor, str(f, "id"));
    else await releaseReservation(actor, str(f, "id"));
    revalidatePath("/app/estoque");
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function countBatchAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const ids = f.getAll("itemId").map(String);
    const lines = ids.map((itemId) => ({ itemId, counted: str(f, `counted_${itemId}`), unitCost: str(f, `cost_${itemId}`) }));
    const r = await countStockBatch(await actorOf(), { unitId: str(f, "unitId"), reason: str(f, "reason"), lines });
    for (const p of ["/app/estoque", "/app/estoque/contagem", "/app", "/app/envios", "/app/producao"]) revalidatePath(p);
    return { ok: true, at: Date.now(), message: r.length ? `Contagem lançada: ${r.length} item(ns) ajustado(s).` : "Tudo confere com o sistema. Nada a ajustar." };
  } catch (e) { return toFormState(e); }
}
