"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createProductionOrder, setProductionOrderStatus } from "@/server/modules/production/op";
import { assembleBoxes, undoBoxAssembly } from "@/server/modules/production/boxes";
import {
  adjustPrint, deleteProfile, finishPrint, startPrint,
  cancelPack, cancelPrint, createPrinter, recordLoss, recordPack, recordPrint, saveParams, saveProfile, updatePrinter,
} from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => {
  const t = await requireTenant();
  return { userId: t.userId, orgId: t.orgId, ip: t.ip };
};
const done = (message: string, ...paths: string[]): FormState => {
  for (const p of ["/app/producao", "/app", ...paths]) revalidatePath(p);
  return { ok: true, message, at: Date.now() };
};

export async function recordPrintAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const j = await recordPrint(await actorOf(), {
      purpose: (str(f, "purpose") || "producao") as "producao", testLabel: str(f, "testLabel"),
      printerId: str(f, "printerId"), itemId: str(f, "itemId"), unitId: str(f, "unitId"),
      filaments: f.getAll("filItem").map((itemId, i) => ({ itemId: String(itemId), grams: String(f.getAll("filGrams")[i] ?? "") })),
      printedOn: str(f, "printedOn"), hours: str(f, "hours"), planned: str(f, "planned"), good: str(f, "good"), notes: str(f, "notes"),
      productionOrderId: str(f, "productionOrderId"),
    });
    return done(j.purpose === "teste" ? `Teste #${j.number} lançado: ${Number(j.grams).toLocaleString("pt-BR")} g de filamento como desenvolvimento.`
      : `Bandeja #${j.number} lançada: ${j.good} peça(s) boa(s) no estoque.`, "/app/estoque");
  } catch (e) { return toFormState(e); }
}

export async function adjustPrintAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const j = await adjustPrint(await actorOf(), {
      id: str(f, "id"), reason: str(f, "reason"), failureReason: str(f, "failureReason"),
      printerId: str(f, "printerId"), unitId: str(f, "unitId"), printedOn: str(f, "printedOn"),
      hours: str(f, "hours"), planned: str(f, "planned"), good: str(f, "good"), notes: str(f, "notes"),
      filaments: f.getAll("filItem").map((itemId, i) => ({ itemId: String(itemId), grams: String(f.getAll("filGrams")[i] ?? "") })),
    });
    return done(`Bandeja #${j.number} ajustada. O antes e o depois ficaram na Auditoria.`, "/app/estoque");
  } catch (e) { return toFormState(e); }
}

export async function startPrintAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const j = await startPrint(await actorOf(), {
      purpose: (str(f, "purpose") || "producao") as "producao", testLabel: str(f, "testLabel"),
      printerId: str(f, "printerId"), itemId: str(f, "itemId"), unitId: str(f, "unitId"), planned: str(f, "planned"), plannedHours: str(f, "plannedHours"),
      filaments: f.getAll("filItem").map((itemId, i) => ({ itemId: String(itemId), grams: String(f.getAll("filGrams")[i] ?? "") })),
      productionOrderId: str(f, "productionOrderId"), notes: str(f, "notes"),
    });
    return done(`Bandeja #${j.number} na máquina. Quando terminar, clique em Finalizar.`, "/app/producao/apontamentos");
  } catch (e) { return toFormState(e); }
}

export async function finishPrintAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const j = await finishPrint(await actorOf(), {
      id: str(f, "id"), outcome: str(f, "outcome") as "ok", good: str(f, "good") || "0", hours: str(f, "hours"), failureReason: str(f, "failureReason"),
      finishedOn: str(f, "finishedOn"), notes: str(f, "notes"),
      filaments: f.getAll("filItem").map((itemId, i) => ({ itemId: String(itemId), grams: String(f.getAll("filGrams")[i] ?? "") })),
    });
    return done(j.good === 0 ? `Bandeja #${j.number} registrada como perda.` : `Bandeja #${j.number} finalizada: ${j.good} peça(s) boa(s) no estoque.`, "/app/estoque");
  } catch (e) { return toFormState(e); }
}

export async function recordPackAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const ids = f.getAll("pickItem").map(String), qs = f.getAll("pickQty").map(String);
    const j = await recordPack(await actorOf(), {
      outputItemId: str(f, "outputItemId"), unitId: str(f, "unitId"), packedOn: str(f, "packedOn"), qty: str(f, "qty"), minutes: str(f, "minutes"),
      picks: ids.map((itemId, i) => ({ itemId, qty: qs[i] || "0" })), notes: str(f, "notes"),
    });
    return done(`Embalagem #${j.number} lançada: ${j.qty} pacote(s) no estoque.`, "/app/estoque");
  } catch (e) { return toFormState(e); }
}

export async function lossAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const stage = str(f, "stage") === "embalagem" ? "embalagem" : "acabamento";
    const m = await recordLoss(await actorOf(), { stage, itemId: str(f, "itemId"), unitId: str(f, "unitId"), qty: str(f, "qty"), reason: str(f, "reason"), notes: str(f, "notes") });
    return done(`Baixa feita: ${-Number(m.qty)} × ${m.name} saiu do estoque como perda ${stage === "acabamento" ? "no acabamento" : "na embalagem"}.`, "/app/producao");
  } catch (e) { return toFormState(e); }
}

export async function cancelPrintAction(_: FormState, f: FormData): Promise<FormState> {
  try { await cancelPrint(await actorOf(), str(f, "id"), str(f, "reason")); return done("Bandeja cancelada: estoque e custo refeitos.", "/app/estoque"); }
  catch (e) { return toFormState(e); }
}

export async function cancelPackAction(_: FormState, f: FormData): Promise<FormState> {
  try { await cancelPack(await actorOf(), str(f, "id"), str(f, "reason")); return done("Embalagem cancelada: materiais voltaram ao estoque.", "/app/estoque"); }
  catch (e) { return toFormState(e); }
}

export async function saveParamsAction(_: FormState, f: FormData): Promise<FormState> {
  try { await saveParams(await actorOf(), { energyKwhPrice: str(f, "energyKwhPrice"), laborHourCost: str(f, "laborHourCost"),
    laborSalary: str(f, "laborSalary"), laborChargesPct: str(f, "laborChargesPct"), laborHoursMonth: str(f, "laborHoursMonth"),
    cleanMinutes: str(f, "cleanMinutes"), packMinutes: str(f, "packMinutes") }); return done("Parâmetros salvos.", "/app/producao/fichas"); }
  catch (e) { return toFormState(e); }
}

const printerFields = (f: FormData) => ({
  name: str(f, "name"), model: str(f, "model"), unitId: str(f, "unitId"), purchasePrice: str(f, "purchasePrice"),
  lifeHours: str(f, "lifeHours"), powerWatts: str(f, "powerWatts"), maintenancePerHour: str(f, "maintenancePerHour"), notes: str(f, "notes"),
});

export async function createPrinterAction(_: FormState, f: FormData): Promise<FormState> {
  try { await createPrinter(await actorOf(), printerFields(f)); return done("Impressora cadastrada.", "/app/producao/fichas"); }
  catch (e) { return toFormState(e); }
}

export async function updatePrinterAction(_: FormState, f: FormData): Promise<FormState> {
  try { await updatePrinter(await actorOf(), str(f, "id"), printerFields(f)); return done("Impressora salva.", "/app/producao/fichas"); }
  catch (e) { return toFormState(e); }
}

export async function saveProfileAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const ids = f.getAll("filItem").map(String), grams = f.getAll("filGrams").map(String), colors = f.getAll("filColor").map(String), alts = f.getAll("filAlt").map(String);
    await saveProfile(await actorOf(), {
      id: str(f, "profileId"), isDefault: str(f, "isDefault") === "on",
      itemId: str(f, "itemId"), filamentItemId: str(f, "filamentItemId"), printerId: str(f, "printerId"), unitsPerTray: str(f, "unitsPerTray"),
      trayGrams: str(f, "trayGrams"), trayHours: str(f, "trayHours"), usualGood: str(f, "usualGood"), notes: str(f, "notes"),
      filaments: ids.length ? ids.map((id, i) => ({ itemId: id, grams: grams[i] ?? "", color: colors[i] ?? "", altItemId: alts[i] ?? "" })) : undefined,
    });
    return done("Ficha técnica salva.", "/app/producao/fichas");
  } catch (e) { return toFormState(e); }
}

export async function deleteProfileAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await deleteProfile(await actorOf(), str(f, "id"));
    return done("Ficha excluída.", "/app/producao/fichas");
  } catch (e) { return toFormState(e); }
}

export async function createOpAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try {
    id = (await createProductionOrder(await actorOf(), { itemId: str(f, "itemId"), pieces: str(f, "pieces"), printerId: str(f, "printerId"),
      dueOn: str(f, "dueOn"), notes: str(f, "notes") })).id;
  } catch (e) { return toFormState(e); }
  revalidatePath("/app/producao", "layout");
  redirect(`/app/producao/op/${id}`);
}

export async function opStatusAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const st = str(f, "status") as "concluida" | "cancelada" | "aberta";
    await setProductionOrderStatus(await actorOf(), str(f, "id"), st);
    return done(st === "concluida" ? "OP concluída." : st === "cancelada" ? "OP cancelada." : "OP reaberta.", "/app/producao");
  } catch (e) { return toFormState(e); }
}

/** Monta as próximas caixas de 15 e abre a folha para imprimir. */
export async function assembleBoxesAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try {
    const r = await assembleBoxes(await actorOf(), { count: str(f, "count"), orderId: str(f, "orderId"), notes: str(f, "notes") });
    id = r.id;
  } catch (e) { return toFormState(e); }
  revalidatePath("/app/producao");
  redirect(`/app/producao/caixas/${id}`);
}

export async function undoBoxesAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await undoBoxAssembly(await actorOf(), str(f, "id"));
  } catch (e) { return toFormState(e); }
  revalidatePath("/app/producao");
  redirect("/app/producao#embalar");
}
