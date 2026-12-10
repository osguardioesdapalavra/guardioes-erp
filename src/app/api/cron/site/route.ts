import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { Actor } from "@/server/modules/access/context";
import { cronKeyOk } from "@/server/modules/marketing/monthly";
import { runSiteCheck } from "@/server/modules/sales/site-check";
import { origemPrefetch } from "@/server/modules/insights/origem";
import { syncFromSite, type SitePayload } from "@/server/modules/sales/site-import";

/**
 * A cada 5 minutos (netlify/functions/sincronizar-site.mjs): traz pedidos novos e pagamentos do site, manda ao site o que
 * ficou na fila (envio, desfazer, nota) e confere site × ERP. Sem a senha da tarefa: 404.
 */
export async function POST(req: Request) {
  if (!cronKeyOk(req.headers.get("x-cron"))) return new Response("Not found", { status: 404 });
  if (!process.env.SITE_PEDIDOS_SENHA) return Response.json({ ok: false, error: "sem SITE_PEDIDOS_SENHA" });
  const rows = (await getDb().execute(sql`select org_id, user_id from erp.cron_actors()`)) as unknown as { org_id: string; user_id: string }[];
  const report: Record<string, unknown>[] = [];
  for (const r of rows) {
    const actor: Actor = { orgId: r.org_id, userId: r.user_id, ip: null };
    let payload: SitePayload | undefined;
    try {
      const res = await syncFromSite(actor, undefined, { light: true, onPayload: (p) => { payload = p; } });
      const check = payload ? await runSiteCheck(actor, { payload }).catch(() => null) : null;
      // painel Coleção Origem: período de 30 dias sempre fresco (cache de 10 min) e um teste de conexão por dia
      const origem = process.env.SITE_WEBHOOK_SECRET ? await origemPrefetch(actor).catch(() => null) : null;
      report.push({ org: r.org_id, created: res.created, problems: res.problems.slice(0, 5), outbox: res.outbox, ok: check?.ok ?? null, origem: origem?.error ?? (origem ? "ok" : null) });
    } catch (e) { report.push({ org: r.org_id, error: e instanceof Error ? e.message.slice(0, 160) : "erro" }); }
  }
  return Response.json({ ok: true, report }, { headers: { "cache-control": "no-store" } });
}
