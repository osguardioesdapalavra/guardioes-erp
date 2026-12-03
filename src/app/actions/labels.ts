"use server";

import { revalidatePath } from "next/cache";
import { isDomainError } from "@/server/lib/errors";
import {
  buyBatch, buyLabel, cancelLabel, labelDraft, printLabels, quoteBatch, quoteLabel, saveLabelSettings, syncLabelStatuses, walletBalance,
  type buyBatchSchema,
  type buySchema, type quoteSchema,
} from "@/server/modules/sales/labels";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";
import type { z } from "zod";

type Res<T> = { ok: true; data: T } | { ok: false; error: string; fields?: Record<string, string> };

async function run<T>(fn: (actor: { userId: string; orgId: string; ip: string | null }) => Promise<T>): Promise<Res<T>> {
  try {
    const t = await requireTenant();
    return { ok: true, data: await fn({ userId: t.userId, orgId: t.orgId, ip: t.ip ?? null }) };
  } catch (e) {
    if (isDomainError(e)) return { ok: false, error: e.message, fields: e.fields };
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_")) throw e;
    console.error("[etiqueta]", e);
    return { ok: false, error: "Algo deu errado do nosso lado. Tente de novo." };
  }
}

const refresh = (orderId?: string) => {
  revalidatePath("/app/envios"); revalidatePath("/app/envios/etiquetas");
  if (orderId) revalidatePath(`/app/pedidos/${orderId}`);
};

export async function labelDraftAction(orderId: string) {
  const r = await run((a) => labelDraft(a, orderId));
  if (!r.ok) return r;
  // só o que a janela precisa (datas viram texto)
  const d = r.data;
  return { ok: true as const, data: { ...d, active: d.active ? { service: d.active.service, carrier: d.active.carrier, price: d.active.price, tracking: d.active.tracking } : null,
    history: d.history.map((h) => ({ id: h.id, service: h.service, carrier: h.carrier, price: h.price, status: h.status, tracking: h.tracking, createdAt: h.createdAt.toISOString() })) } };
}

export async function quoteLabelAction(input: z.input<typeof quoteSchema>) {
  const r = await run((a) => quoteLabel(a, input));
  refresh(input.orderId);   // o destinatário conferido pode ter mudado (CPF, endereço)
  return r;
}

export async function buyLabelAction(input: z.input<typeof buySchema>) {
  const r = await run(async (a) => {
    const b = await buyLabel(a, input);
    let url: string | null = null, printError: string | null = null;
    try { url = (await printLabels(a, [input.orderId])).url; } catch (e) { printError = e instanceof Error ? e.message : "falha ao imprimir"; }
    return { tracking: b.shipment.tracking, price: b.shipment.price, service: b.shipment.service, url, printError, generateError: b.generateError };
  });
  refresh(input.orderId);
  return r;
}

export async function printLabelsAction(orderIds: string[]) {
  const r = await run((a) => printLabels(a, orderIds));
  refresh();
  return r;
}

export async function cancelLabelAction(orderId: string, reason: string) {
  const r = await run((a) => cancelLabel(a, { orderId, reason }));
  refresh(orderId);
  return r;
}

export async function saveLabelSettingsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const t = await requireTenant();
    const n = (k: string) => f.getAll(k).map(String);
    const names = n("boxName");
    const boxes = names.map((name, i) => ({ name, maxPacks: n("boxMax")[i], width: n("boxW")[i], length: n("boxL")[i], height: n("boxH")[i], weightG: n("boxG")[i] }))
      .filter((b) => b.name.trim());
    await saveLabelSettings({ userId: t.userId, orgId: t.orgId, ip: t.ip }, {
      sender: { name: str(f, "name"), document: str(f, "document"), stateRegister: str(f, "stateRegister"), phone: str(f, "phone"), email: str(f, "email"),
        cep: str(f, "cep"), logradouro: str(f, "logradouro"), numero: str(f, "numero"), complemento: str(f, "complemento"), bairro: str(f, "bairro"),
        cidade: str(f, "cidade"), uf: str(f, "uf") },
      boxes: boxes as never, notifyCustomer: f.get("notifyCustomer") === "on",
    });
    revalidatePath("/app/expedicao");
    return { ok: true, message: "Remetente e embalagens salvos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

/** Rastreios: ao abrir Envios (só o que não foi consultado há 30 min) ou no botão (força). */
export async function syncLabelsAction(force = false) {
  const r = await run((a) => syncLabelStatuses(a, fetch, { maxAgeMin: force ? 0 : 30 }));
  if (r.ok && (r.data.shipped.length || r.data.delivered.length)) refresh();
  return r;
}

export async function quoteBatchAction(orderIds: string[]) {
  return run(async (a) => ({ quotes: await quoteBatch(a, orderIds), balance: await walletBalance(a).catch(() => null) }));
}

export async function buyBatchAction(items: z.input<typeof buyBatchSchema>) {
  const r = await run((a) => buyBatch(a, items));
  refresh();
  revalidatePath("/app/envios/etiquetas");
  return r;
}
