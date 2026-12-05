"use server";

import { revalidatePath } from "next/cache";
import {
  addAdjustment, attachToPayout, cancelPayout, closeMonth, deleteAdjustment, payPayout, savePartnerArk, savePartnerSettings, savePartnerTax,
} from "@/server/modules/marketing/partners";
import { fileFrom } from "@/server/modules/files/attachments";
import { syncFromSite } from "@/server/modules/sales/site-import";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";
import { formatBRL, parseMoney } from "@/server/lib/money";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const done = (id?: string) => {
  revalidatePath("/app/influenciadores");
  revalidatePath("/app/influenciadores/repasses");
  if (id) revalidatePath(`/app/influenciadores/${id}`);
  revalidatePath("/app/financeiro");
};

export async function syncPartnersAction(): Promise<FormState> {
  try {
    const r = await syncFromSite(await actorOf());
    done(); revalidatePath("/app/pedidos");
    if (!r.partners) return { error: r.problems.find((p) => p.startsWith("Embaixadores")) ?? r.problems[0] ?? "Não consegui importar.", at: Date.now() };
    const parts = [`${r.partners.partners} Embaixador(es)`, `${r.partners.coupons} cupom(ns)`, `${r.created.length} pedido(s) novo(s)`,
      r.commissions ? `${r.commissions} comissão(ões) nova(s)` : null, r.problems.length ? `${r.problems.length} aviso(s)` : null].filter(Boolean);
    return { ok: true, message: `Importado do site: ${parts.join(" · ")}.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function closeMonthAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const r = await closeMonth(await actorOf(), str(f, "month") || undefined);
    done();
    const m = `${r.month.slice(5, 7)}/${r.month.slice(0, 4)}`;
    if (!r.created.length) return { ok: true, message: r.carried.length ? `${m}: ninguém passou do mínimo; ${r.carried.length} saldo(s) seguem para o mês seguinte.` : `${m}: nada novo para fechar.`, at: Date.now() };
    return { ok: true, message: `${m} fechado: ${r.created.length} repasse(s) criado(s) no Contas a pagar${r.carried.length ? ` · ${r.carried.length} abaixo do mínimo ficam para o mês seguinte` : ""}.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function payPayoutAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "payoutId");
    await payPayout(await actorOf(), { payoutId: id, settledOn: str(f, "settledOn"), accountId: str(f, "accountId"),
      paymentMethod: (str(f, "paymentMethod") || "Pix") as "Pix", paymentDetail: str(f, "paymentDetail"), docNumber: str(f, "docNumber") },
      { doc: await fileFrom(f, "doc"), receipt: await fileFrom(f, "receipt") });
    done(str(f, "partnerId") || undefined);
    return { ok: true, message: "Repasse pago. As contas foram baixadas no Financeiro.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function attachAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const file = await fileFrom(f, "file");
    if (!file) return { error: "Escolha o arquivo.", fields: { file: "Escolha o arquivo." }, at: Date.now() };
    await attachToPayout(await actorOf(), str(f, "payoutId"), (str(f, "kind") || "outro") as "nf", file, str(f, "docNumber") || null);
    done(str(f, "partnerId") || undefined);
    return { ok: true, message: "Arquivo anexado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function cancelPayoutAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await cancelPayout(await actorOf(), str(f, "payoutId"));
    done(str(f, "partnerId") || undefined);
    return { ok: true, message: "Repasse cancelado: os valores voltam para o próximo fechamento.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function settingsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await savePartnerSettings(await actorOf(), { minPayout: str(f, "minPayout"), releaseDays: str(f, "releaseDays"), payDay: str(f, "payDay"),
      rpaInssPct: str(f, "rpaInssPct"), rpaIrrfPct: str(f, "rpaIrrfPct"), rpaIssPct: str(f, "rpaIssPct"),
      roiDaysFeed: str(f, "roiDaysFeed"), roiDaysStories: str(f, "roiDaysStories") } as never);
    done();
    return { ok: true, message: "Regras salvas. Valem para os próximos fechamentos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function taxAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "id");
    await savePartnerTax(await actorOf(), id, { taxDoc: str(f, "taxDoc") as "nf", taxId: str(f, "taxId"), legalName: str(f, "legalName") });
    done(id);
    return { ok: true, message: "Dados fiscais salvos.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function adjustmentAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId");
    const sign = str(f, "sign") === "-" ? "-" : "";
    const raw = str(f, "amount").replace(/^-/, "");
    await addAdjustment(await actorOf(), { partnerId: id, amount: `${sign}${raw}`, description: str(f, "description"), adjDate: str(f, "adjDate") });
    done(id);
    let v = ""; try { v = formatBRL(parseMoney(raw)); } catch { /* já validado */ }
    return { ok: true, message: `Ajuste de ${sign ? "−" : "+"}${v} lançado para o próximo fechamento.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function deleteAdjustmentAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await deleteAdjustment(await actorOf(), str(f, "id"));
    done(str(f, "partnerId") || undefined);
    return { ok: true, message: "Ajuste excluído.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function arkAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId");
    const r = await savePartnerArk(await actorOf(), id, { status: str(f, "status") as "preparando", sentOn: str(f, "sentOn"), tracking: str(f, "tracking"),
      cost: str(f, "cost"), notes: str(f, "notes") });
    done(id);
    const fin = r.finance === "criada" ? " O custo entrou no Financeiro como despesa de marketing." : r.finance === "atualizada" ? " Despesa de marketing atualizada no Financeiro."
      : r.finance === "cancelada" ? " A despesa de marketing foi cancelada no Financeiro." : "";
    return { ok: true, message: `Arca do Embaixador salva.${fin}`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}
