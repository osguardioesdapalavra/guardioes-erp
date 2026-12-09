import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { Actor } from "@/server/modules/access/context";
import { syncFromSite } from "@/server/modules/sales/site-import";

/**
 * Aviso do site na hora (pedido novo, pagamento ou estorno): só dispara a importação daquele pedido.
 * POST {"id":"GP-XXXXX","evento":"novo"|"pagamento"|"estorno","ts":"<ISO>"}
 * Cabeçalho x-assinatura: sha256=<hex do HMAC-SHA256 do corpo cru com SITE_WEBHOOK_SECRET>.
 * Recusa assinatura errada (401) e ts com mais de 5 min de diferença (400). Responde 202 e importa em seguida.
 * Repetir o mesmo aviso não duplica nada (a importação é idempotente). Se o aviso falhar, a tarefa de 5 min cobre.
 */
export async function POST(req: Request) {
  const secret = process.env.SITE_WEBHOOK_SECRET;
  if (!secret || secret.length < 16) return Response.json({ erro: "Aviso não configurado no ERP." }, { status: 503 });
  const raw = await req.text();
  if (raw.length > 4000) return Response.json({ erro: "Corpo grande demais." }, { status: 413 });
  const got = (req.headers.get("x-assinatura") ?? "").replace(/^sha256=/, "").trim().toLowerCase();
  const want = createHmac("sha256", secret).update(raw).digest("hex");
  if (!/^[0-9a-f]{64}$/.test(got) || !timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(want, "hex"))) {
    await new Promise((r) => setTimeout(r, 300));
    return Response.json({ erro: "Assinatura inválida." }, { status: 401 });
  }
  let d: { id?: unknown; evento?: unknown; ts?: unknown };
  try { d = JSON.parse(raw); } catch { return Response.json({ erro: "JSON inválido." }, { status: 400 }); }
  const id = String(d.id ?? "");
  if (!/^[A-Za-z0-9-]{3,40}$/.test(id)) return Response.json({ erro: "id inválido." }, { status: 400 });
  if (!["novo", "pagamento", "estorno"].includes(String(d.evento))) return Response.json({ erro: "evento inválido." }, { status: 400 });
  const ts = Date.parse(String(d.ts ?? ""));
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60_000) return Response.json({ erro: "Aviso fora do prazo (ts)." }, { status: 400 });
  after(async () => {
    const rows = (await getDb().execute(sql`select org_id, user_id from erp.cron_actors()`)) as unknown as { org_id: string; user_id: string }[];
    for (const r of rows) {
      const actor: Actor = { orgId: r.org_id, userId: r.user_id, ip: null };
      try { await syncFromSite(actor, undefined, { light: true, only: id }); } catch (e) { console.error("aviso do site", id, e); }
    }
  });
  return Response.json({ ok: true }, { status: 202 });
}

/** Conferência rápida (sem segredo): diz só se o aviso está configurado. GET não importa nada. */
export async function GET() {
  const s = process.env.SITE_WEBHOOK_SECRET;
  const configurado = !!s && s.length >= 16;
  return Response.json({ configurado, aviso: configurado ? "Pronto para receber POST assinado." : "Falta SITE_WEBHOOK_SECRET (16+ caracteres)." },
    { status: configurado ? 200 : 503, headers: { "cache-control": "no-store" } });
}
