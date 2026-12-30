"use server";

import { revalidatePath } from "next/cache";
import { linkAsaasPayment, syncAsaas } from "@/server/modules/finance/asaas";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const done = (message: string): FormState => {
  revalidatePath("/app/financeiro", "layout"); revalidatePath("/app"); return { ok: true, message, at: Date.now() };
};

export async function syncAsaasAction(_: FormState, _f: FormData): Promise<FormState> {
  void _f;
  try {
    const r = await syncAsaas(await actorOf());
    return done(`Asaas atualizado: ${r.payments} cobrança(s) lida(s)${r.settled ? `, ${r.settled} baixa(s) no financeiro` : ""}${r.fees ? `, ${r.fees} tarifa(s) do extrato lançada(s)` : ""}.`);
  } catch (e) { return toFormState(e); }
}

export async function linkAsaasAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const entryId = str(f, "entryId");
    const n = await linkAsaasPayment(await actorOf(), { paymentId: str(f, "paymentId"), entryId });
    return done(entryId ? (n ? "Ligado e baixado: o Asaas já tinha recebido." : "Cobrança ligada à conta a receber.") : "Ligação desfeita.");
  } catch (e) { return toFormState(e); }
}
