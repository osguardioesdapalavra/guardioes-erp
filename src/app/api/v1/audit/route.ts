import { runAs } from "@/server/modules/access/context";
import { listAudit } from "@/server/modules/audit/audit";
import { apiActor, apiError, json } from "@/server/web/api";

/** Paginação por cursor: ?antes=<id>&limite=50 */
export async function GET(req: Request) {
  try {
    const actor = await apiActor(req);
    const u = new URL(req.url);
    const before = Number(u.searchParams.get("antes")) || undefined;
    const limit = Number(u.searchParams.get("limite")) || 50;
    const page = await runAs(actor, "audit.read", (tx) => listAudit(tx, { before, limit }));
    return json({ data: page.rows, nextCursor: page.nextCursor });
  } catch (e) { return apiError(e); }
}

