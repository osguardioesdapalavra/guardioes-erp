import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import type { Actor } from "@/server/modules/access/context";
import { ingestAsaasEvent, type AsaasPayment } from "@/server/modules/finance/asaas";

/**
 * Aviso do Asaas (webhook de cobranças). Só RECEBE: grava a cobrança, liga ao a receber e dá baixa se foi paga.
 * Cabeçalho asaas-access-token = ASAAS_WEBHOOK_TOKEN (cadastrado pelo Daniel no Netlify e no Asaas). Token errado: 401.
 * Responde 200 rápido (o Asaas pausa a fila se o endereço falhar) e processa em seguida.
 */
export async function POST(req: Request) {
  const secret = process.env.ASAAS_WEBHOOK_TOKEN ?? "";
  if (secret.length < 32) return Response.json({ erro: "Aviso do Asaas não configurado no ERP." }, { status: 503 });
  const got = req.headers.get("asaas-access-token") ?? "";
  const a = Buffer.from(got), b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await new Promise((r) => setTimeout(r, 300));
    return Response.json({ erro: "Token inválido." }, { status: 401 });
  }
  const raw = await req.text();
  if (raw.length > 20_000) return Response.json({ erro: "Corpo grande demais." }, { status: 413 });
  let d: { event?: unknown; payment?: AsaasPayment };
  try { d = JSON.parse(raw); } catch { return Response.json({ erro: "JSON inválido." }, { status: 400 }); }
  const event = String(d.event ?? "");
  if (!event.startsWith("PAYMENT_") || !d.payment?.id) return Response.json({ ok: true, ignorado: event || "sem evento" });
  const p = d.payment;
  if (event === "PAYMENT_DELETED") p.deleted = true;
  after(async () => {
    const rows = (await getDb().execute(sql`select org_id, user_id from erp.cron_actors()`)) as unknown as { org_id: string; user_id: string }[];
    for (const r of rows) {
      const actor: Actor = { orgId: r.org_id, userId: r.user_id, ip: null };
      try { await ingestAsaasEvent(actor, p); } catch (e) { console.error("aviso do Asaas", event, p.id, e); }
    }
  });
  return Response.json({ ok: true });
}

/** Conferência (sem segredo): diz só se o aviso está configurado. */
export async function GET() {
  const ok = (process.env.ASAAS_WEBHOOK_TOKEN ?? "").length >= 32;
  return Response.json({ configurado: ok }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
