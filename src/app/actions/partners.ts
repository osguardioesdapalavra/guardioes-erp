"use server";

import { revalidatePath } from "next/cache";
import {
  addAdjustment, attachToPayout, cancelPayout, closeMonth, deleteAdjustment, payPayout, savePartnerArk, savePartnerSettings, savePartnerTax,
} from "@/server/modules/marketing/partners";
import { addEnvoyContent, newPanelLink, saveEnvoy, setEnvoyActive, setEnvoyContentStatus, syncPayoutsToSite } from "@/server/modules/marketing/partner-site";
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
    // o Pix aparece em "Recebimentos" no Painel do Embaixador; se o site não responder, a rotina diária tenta de novo
    let site = "";
    try { const r = await syncPayoutsToSite(await actorOf()); if (r.sent) site = " Já aparece no Painel do Embaixador."; else if (r.failed) site = " O site não respondeu: o painel do Embaixador atualiza na próxima tentativa."; } catch { /* idem */ }
    done(str(f, "partnerId") || undefined);
    return { ok: true, message: `Repasse pago. As contas foram baixadas no Financeiro.${site}`, at: Date.now() };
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
      roiDaysFeed: str(f, "roiDaysFeed"), roiDaysStories: str(f, "roiDaysStories"), reportEmails: str(f, "reportEmails") } as never);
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

// ------------------------------------------------------------------ cadastro no ERP → site
export async function envoyAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId") || null;
    const r = await saveEnvoy(await actorOf(), id, { name: str(f, "name"), gender: str(f, "gender") as "o", instagram: str(f, "instagram"),
      whatsapp: str(f, "whatsapp"), email: str(f, "email"), pix: str(f, "pix"), city: str(f, "city"), notes: str(f, "notes"),
      cep: str(f, "cep"), street: str(f, "street"), number: str(f, "number"), complement: str(f, "complement"), district: str(f, "district"), uf: str(f, "uf"),
      model: str(f, "model") as "comissao", discountPct: str(f, "discountPct"), commissionPct: str(f, "commissionPct"), coupon: str(f, "coupon") });
    done(r.id);
    const no = String(r.number).padStart(2, "0");
    return { ok: true, message: id ? "Cadastro salvo no ERP e no site." : `Convocação feita: nº ${no}, cupom ${r.coupon}. Já está ativo no site.`, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function envoyActiveAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId"), active = str(f, "active") === "1";
    await setEnvoyActive(await actorOf(), id, active);
    done(id);
    return { ok: true, message: active ? "Missão retomada: o cupom voltou a funcionar no site." : "Missão pausada: o cupom parou de funcionar no site.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function panelLinkAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId");
    await newPanelLink(await actorOf(), id);
    done(id);
    return { ok: true, message: "Novo link do painel gerado. O link antigo parou de funcionar: mande o novo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function contentAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const id = str(f, "partnerId");
    await addEnvoyContent(await actorOf(), id, { kind: str(f, "kind"), date: str(f, "date"), value: str(f, "value"), link: str(f, "link"), notes: str(f, "notes") });
    done(id);
    return { ok: true, message: "Conteúdo combinado (também no painel do site).", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function contentStatusAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const status = str(f, "status") as "entregue";
    await setEnvoyContentStatus(await actorOf(), str(f, "contentId"), status, f.has("link") ? str(f, "link") : undefined);
    done(str(f, "partnerId"));
    return { ok: true, message: status === "entregue" ? "Conteúdo entregue: entra no próximo repasse." : status === "cancelado" ? "Conteúdo cancelado." : "Conteúdo voltou para combinado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
