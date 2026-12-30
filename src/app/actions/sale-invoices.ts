"use server";

import { revalidatePath } from "next/cache";
import { importSaleInvoices, linkSaleInvoice, markNoOrder, unpackNotes, type NotesReport } from "@/server/modules/sales/sale-invoices";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const refresh = () => { revalidatePath("/app/pedidos", "layout"); revalidatePath("/app/financeiro", "layout"); revalidatePath("/app"); };

export type NotesState = (NonNullable<FormState> & { report?: NotesReport }) | undefined;

export async function importNotesAction(_: NotesState, f: FormData): Promise<NotesState> {
  try {
    const files = f.getAll("files").filter((x): x is File => typeof x === "object" && x !== null && "arrayBuffer" in x && x.size > 0);
    if (!files.length) return { error: "Escolha o zip exportado do Base (ou os XML).", at: Date.now() };
    if (files.reduce((a, x) => a + x.size, 0) > 7_500_000) return { error: "Arquivos grandes demais (até 7 MB por envio).", at: Date.now() };
    const xmls = unpackNotes(await Promise.all(files.map(async (x) => ({ name: x.name, bytes: Buffer.from(await x.arrayBuffer()) }))));
    const report = await importSaleInvoices(await actorOf(), xmls);
    refresh();
    const parts = [`${report.created} nota(s) nova(s)`, report.repeated ? `${report.repeated} já estavam no ERP` : null,
      `${report.linked.length} ligada(s) a pedido`, report.canceled ? `${report.canceled} cancelada(s)` : null].filter(Boolean);
    return { ok: true, at: Date.now(), report, message: `${report.read} nota(s) lida(s): ${parts.join(" · ")}.` };
  } catch (e) { return toFormState(e); }
}

export async function linkNoteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const orderId = str(f, "orderId");
    await linkSaleInvoice(await actorOf(), { invoiceId: str(f, "invoiceId"), orderId });
    refresh();
    return { ok: true, at: Date.now(), message: orderId ? "Nota ligada ao pedido." : "Nota desligada do pedido." };
  } catch (e) { return toFormState(e); }
}

export async function noOrderAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const on = str(f, "noOrder") === "1";
    await markNoOrder(await actorOf(), str(f, "invoiceId"), on);
    refresh();
    return { ok: true, at: Date.now(), message: on ? "Nota marcada como sem pedido." : "Nota voltou para a lista." };
  } catch (e) { return toFormState(e); }
}
