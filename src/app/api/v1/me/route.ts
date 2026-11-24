import { inScope } from "@/server/db/client";
import { loadTenant } from "@/server/modules/access/context";
import { apiActor, apiError, json } from "@/server/web/api";

export async function GET(req: Request) {
  try {
    const actor = await apiActor(req);
    const ctx = await inScope(actor, (tx) => loadTenant(tx, actor));
    if (!ctx) return json({ error: { code: "forbidden", message: "Sem acesso à organização ativa." } }, 403);
    return json({ data: { userId: ctx.userId, orgId: ctx.orgId, role: ctx.roleKey, permissions: [...ctx.permissions].sort() } });
  } catch (e) { return apiError(e); }
}

