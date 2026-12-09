"use server";

import { revalidatePath } from "next/cache";
import { askSiteForCpfs, setAutoImport, syncFromSite, type SitePayload } from "@/server/modules/sales/site-import";
import { setOrderNote, undoShipment } from "@/server/modules/sales/orders";
import { flushSiteOutbox } from "@/server/modules/sales/site-outbox";
import { runSiteCheck } from "@/server/modules/sales/site-check";
import { archiveCheckout } from "@/server/modules/sales/recovery";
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

// ---------------------------------------------------------------- painel único (09/12/2026)

export async function undoShipmentAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await undoShipment(await actorOf(), str(f, "id"), str(f, "reason"));
    revalidatePath(`/app/pedidos/${str(f, "id")}`); revalidatePath("/app/pedidos");
    return { ok: true, message: "Envio desfeito: o pedido voltou para Pronto e o estoque do envio voltou.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function orderNoteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await setOrderNote(await actorOf(), str(f, "id"), str(f, "note"));
    revalidatePath(`/app/pedidos/${str(f, "id")}`);
    return { ok: true, message: "Nota salva.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function retrySiteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const r = await flushSiteOutbox(await actorOf(), { ref: str(f, "ref") || undefined, force: true });
    revalidatePath("/app/pedidos", "layout");
    if (r.failed) return { error: r.errors[0] ?? "O site não respondeu.", at: Date.now() };
    return { ok: true, message: r.sent ? "Site atualizado." : "Nada pendente.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function askCpfsAction(): Promise<FormState> {
  try {
    const actor = await actorOf();
    const r = await askSiteForCpfs();
    await syncFromSite(actor, undefined, { light: true });
    revalidatePath("/app/pedidos");
    const x = r as { consultados?: number; achados?: number; faltam?: number };
    return { ok: true, message: x.consultados === undefined ? "Busca feita no Mercado Pago e pedidos atualizados."
      : `Busca feita: ${x.achados ?? 0} CPF(s) achado(s) em ${x.consultados} pedido(s)${x.faltam ? `; faltam ${x.faltam} (clique de novo)` : ""}.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function runCheckAction(): Promise<FormState> {
  try {
    const actor = await actorOf();
    let payload: SitePayload | undefined;
    await syncFromSite(actor, undefined, { light: true, onPayload: (p) => { payload = p; } });
    const c = await runSiteCheck(actor, { payload, save: "always" });
    revalidatePath("/app/pedidos/conferencia"); revalidatePath("/app", "layout");
    return c.ok ? { ok: true, message: "Tudo batendo entre o site e o ERP.", at: Date.now() } : { error: "Há diferenças: veja a lista abaixo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function archiveCheckoutAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const on = str(f, "on") === "1";
    await archiveCheckout(await actorOf(), str(f, "id"), on);
    revalidatePath("/app/recuperar"); revalidatePath("/app", "layout");
    return { ok: true, message: on ? "Arquivado (aqui e no site)." : "Desarquivado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
