import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";

/** Verificação de saúde para monitoramento: aplicação no ar e banco respondendo. */
export async function GET() {
  const started = Date.now();
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ status: "ok", db: "ok", ms: Date.now() - started }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ status: "degraded", db: "erro" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

