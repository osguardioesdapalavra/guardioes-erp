"use server";

import { revalidatePath } from "next/cache";
import { archiveScenario, saveScenario } from "@/server/modules/pricing/pricing";
import type { Scenario } from "@/server/modules/pricing/calc";
import { requireTenant } from "@/server/web/session";
import { toFormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };

export async function saveScenarioAction(input: { id?: string | null; name: string; data: Scenario; main?: boolean }) {
  try {
    const r = await saveScenario(await actorOf(), input);
    revalidatePath("/app/financeiro/preco");
    return { ok: true as const, id: r.id };
  } catch (e) { const s = toFormState(e); return { ok: false as const, error: s?.error ?? "Não foi possível salvar." }; }
}

export async function archiveScenarioAction(id: string) {
  try {
    await archiveScenario(await actorOf(), id);
    revalidatePath("/app/financeiro/preco");
    return { ok: true as const };
  } catch (e) { const s = toFormState(e); return { ok: false as const, error: s?.error ?? "Não foi possível excluir." }; }
}
