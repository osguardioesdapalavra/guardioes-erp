"use server";

import { revalidatePath } from "next/cache";
import { closeSellerCommissions, endGoal, saveGoal, saveSeller } from "@/server/modules/commercial/commercial";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const touch = () => { for (const p of ["/app/comercial", "/app/comercial/metas", "/app/comercial/vendedores", "/app/comercial/comissoes", "/app"]) revalidatePath(p); };

export async function saveSellerAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await saveSeller(await actorOf(), str(f, "id") || null, {
      name: str(f, "name"), kind: (str(f, "kind") || "interno") as "interno", email: str(f, "email"), phone: str(f, "phone"), doc: str(f, "doc"),
      region: str(f, "region"), commissionPct: str(f, "commissionPct") || "0",
      commissionTiers: [0, 1, 2].map((i) => ({ fromPacks: str(f, `tierFrom${i}`), pct: str(f, `tierPct${i}`) }))
        .filter((t) => t.fromPacks || t.pct).map((t) => ({ fromPacks: t.fromPacks.replace(/\D/g, "") || "0", pct: t.pct || "0" })),
      pixKey: str(f, "pixKey"), notes: str(f, "notes"),
      active: str(f, "active") !== "off",
      ...(f.has("userId") ? { userId: str(f, "userId") } : {}),
    });
    touch();
    return { ok: true, message: "Vendedor salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function saveGoalAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const scope = (str(f, "scope") || "empresa") as "empresa";
    await saveGoal(await actorOf(), str(f, "id") || null, {
      metric: str(f, "metric") as "pacotes", scope, scopeRef: str(f, `ref_${scope}`), target: str(f, "target"),
      fromMonth: str(f, "fromMonth"), toMonth: str(f, "toMonth") || null, onDashboard: str(f, "onDashboard") === "on", notes: str(f, "notes"),
    });
    touch();
    return { ok: true, message: "Meta salva.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function endGoalAction(_: FormState, f: FormData): Promise<FormState> {
  try { await endGoal(await actorOf(), str(f, "id")); touch(); return { ok: true, message: "Meta encerrada.", at: Date.now() }; }
  catch (e) { return toFormState(e); }
}

export async function closeCommissionsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const r = await closeSellerCommissions(await actorOf(), str(f, "month") || undefined);
    touch(); revalidatePath("/app/financeiro");
    return { ok: true, at: Date.now(), message: r.closed.length
      ? `Comissões fechadas: ${r.closed.map((c) => `${c.seller} ${formatBRL(parseMoney(c.amount))}`).join(", ")}. Estão no Financeiro, a pagar.`
      : "Nada novo para fechar neste mês." };
  } catch (e) { return toFormState(e); }
}
