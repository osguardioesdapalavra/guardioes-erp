"use server";

import { revalidatePath } from "next/cache";
import { deliverOrders, pickOrders, shipOrders } from "@/server/modules/sales/dispatch";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const ids = (f: FormData) => f.getAll("ids").filter((v): v is string => typeof v === "string");

function report(verb: string, r: { ok: string[]; failed: { number: string; reason: string }[] }): FormState {
  for (const p of ["/app/envios", "/app/pedidos", "/app/estoque", "/app"]) revalidatePath(p);
  const ok = r.ok.length ? `${r.ok.length} pedido(s) ${verb}: ${r.ok.join(", ")}.` : "";
  const bad = r.failed.length ? ` Ficaram de fora: ${r.failed.map((x) => `${x.number} (${x.reason})`).join("; ")}` : "";
  return r.ok.length ? { ok: true, message: ok + bad, at: Date.now() } : { error: `Nada ${verb}.${bad}`, at: Date.now() };
}

export async function pickAction(_: FormState, f: FormData): Promise<FormState> {
  try { return report("separado(s)", await pickOrders(await actorOf(), ids(f))); } catch (e) { return toFormState(e); }
}

export async function shipAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const rows = ids(f).map((id) => ({ id, tracking: str(f, `track_${id}`) }));
    return report("enviado(s)", await shipOrders(await actorOf(), rows));
  } catch (e) { return toFormState(e); }
}

export async function deliverAction(_: FormState, f: FormData): Promise<FormState> {
  try { return report("entregue(s)", await deliverOrders(await actorOf(), ids(f))); } catch (e) { return toFormState(e); }
}

