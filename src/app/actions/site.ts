"use server";

import { revalidatePath } from "next/cache";
import { setAutoImport, syncFromSite } from "@/server/modules/sales/site-import";
import { importMlSales, mapChannelSku, parseMlSheet, type MlImportResult } from "@/server/modules/sales/ml-import";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export async function syncSiteAction(): Promise<FormState> {
  try {
    const r = await syncFromSite(await actorOf());
    revalidatePath("/app/pedidos");
    revalidatePath("/app");
    if (r.problems.length && !r.created.length && !r.skipped) return { error: r.problems[0], at: Date.now() };
    const parts = [`${r.created.length} pedido(s) novo(s)`, r.canceled.length ? `${r.canceled.length} cancelado(s) por estorno` : null,
      `${r.paidOnSite} pago(s) no site no total`, r.lotsCreated.length ? `lote criado: ${r.lotsCreated.join(", ")}` : null,
      r.problems.length ? `${r.problems.length} com problema (veja abaixo)` : null].filter(Boolean);
    return { ok: true, message: `Importação feita: ${parts.join(" · ")}.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function autoImportAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const on = str(f, "on") === "1";
    await setAutoImport(await actorOf(), on);
    revalidatePath("/app/pedidos");
    return { ok: true, message: on ? "Importação automática ligada: ao abrir o painel, no máximo a cada 10 minutos." : "Importação automática desligada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export type MlImportState = (NonNullable<FormState> & { result?: MlImportResult }) | undefined;

export async function importMlAction(_: MlImportState, f: FormData): Promise<MlImportState> {
  try {
    const file = f.get("file");
    if (!file || typeof file !== "object" || !("arrayBuffer" in file) || file.size === 0) {
      return { error: "Escolha o arquivo Excel baixado em Vendas do Mercado Livre.", at: Date.now() };
    }
    if (file.size > 10_000_000) return { error: "Arquivo grande demais (máximo 10 MB).", at: Date.now() };
    const sales = parseMlSheet(Buffer.from(await file.arrayBuffer()));
    const result = await importMlSales(await actorOf(), sales);
    revalidatePath("/app/pedidos");
    revalidatePath("/app");
    const parts = [`${result.created.length} venda(s) nova(s)`, result.skipped ? `${result.skipped} já estavam no ERP` : null,
      result.canceled.length ? `${result.canceled.length} cancelada(s)` : null,
      result.ignoredCanceled ? `${result.ignoredCanceled} cancelada(s) no ML ignorada(s)` : null].filter(Boolean);
    return { ok: true, at: Date.now(), result, message: `Planilha lida: ${sales.length} venda(s). ${parts.join(" · ")}.` };
  } catch (e) { return toFormState(e); }
}

export async function mapSkuAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await mapChannelSku(await actorOf(), { channel: "mercado_livre", externalSku: str(f, "sku"), itemId: str(f, "itemId"), title: str(f, "title") || null });
    revalidatePath("/app/pedidos");
    return { ok: true, message: `${str(f, "sku")} ligado. Envie a mesma planilha de novo para importar essas vendas.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

