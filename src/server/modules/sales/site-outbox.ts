/**
 * ERP → site (09/12/2026): o que muda no ERP e o /pedidos do site precisa saber (enviado, desfazer envio, nota, arquivar).
 * Regra: pagamento vale o do site; logística vale o ERP. Status internos (em produção, pronto) não vão ao site.
 *
 * Fila na mesma transação da mudança (nunca se perde): logo depois tenta mandar; se o site estiver fora,
 * fica "pendente" e a tarefa de 5 minutos tenta de novo. O pedido mostra "site não atualizado" enquanto isso.
 * As ações do site são idempotentes (marcar enviado duas vezes dá no mesmo), então reenviar é seguro.
 */
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { siteOutbox } from "@/server/db/schema";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";

type Action = (typeof siteOutbox.$inferSelect)["action"];
const siteOrdersUrl = () => process.env.SITE_PEDIDOS_URL || "https://osguardioesdapalavra.com.br/.netlify/functions/pedidos";
/** ações que se anulam: só a última conta (enviado × reabrir, arquivar × desarquivar, nota × nota) */
const FAMILY: Record<Action, Action[]> = {
  enviado: ["enviado", "reabrir"], reabrir: ["enviado", "reabrir"], nota: ["nota"], arquivar: ["arquivar", "desarquivar"], desarquivar: ["arquivar", "desarquivar"],
};

export async function enqueueSiteTx(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId">,
  e: { externalRef: string; orderId?: string | null; action: Action; payload?: Record<string, unknown> }) {
  await tx.update(siteOutbox).set({ status: "substituido" })
    .where(and(eq(siteOutbox.externalRef, e.externalRef), eq(siteOutbox.status, "pendente"), inArray(siteOutbox.action, FAMILY[e.action])));
  await tx.insert(siteOutbox).values({ orgId: ctx.orgId, externalRef: e.externalRef, orderId: e.orderId ?? null, action: e.action,
    payload: e.payload ?? {}, createdBy: ctx.userId });
}

export type FlushResult = { sent: number; failed: number; errors: string[] };

/**
 * Manda o que está pendente (de um pedido só, ou tudo que já pode ser tentado). Nunca lança erro: falha fica na fila.
 * Sem a senha do site no ambiente, não manda nada (fica pendente e aparece na conferência).
 */
export async function flushSiteOutbox(actor: Actor, opts: { ref?: string; fetcher?: typeof fetch; force?: boolean } = {}): Promise<FlushResult> {
  const out: FlushResult = { sent: 0, failed: 0, errors: [] };
  const secret = process.env.SITE_PEDIDOS_SENHA;
  const pend = await runAs(actor, null, (tx) => tx.select().from(siteOutbox)
    .where(and(eq(siteOutbox.status, "pendente"), opts.ref ? eq(siteOutbox.externalRef, opts.ref) : undefined,
      opts.ref || opts.force ? undefined : lte(siteOutbox.nextTryAt, new Date())))
    .orderBy(asc(siteOutbox.createdAt)).limit(50));
  for (const p of pend) {
    let error: string | null = null;
    if (!secret) error = "Falta a variável SITE_PEDIDOS_SENHA no ERP.";
    else {
      try {
        const r = await (opts.fetcher ?? fetch)(siteOrdersUrl(), {
          method: "POST", headers: { "x-senha": secret, "content-type": "application/json" }, cache: "no-store",
          body: JSON.stringify({ id: p.externalRef, acao: p.action, ...p.payload }), signal: AbortSignal.timeout(8_000),
        });
        if (!r.ok) error = `O site respondeu ${r.status}${r.status === 404 ? " (pedido não encontrado no site)" : ""}.`;
      } catch (e) { error = e instanceof Error && e.name === "TimeoutError" ? "O site não respondeu a tempo." : "Não deu para falar com o site."; }
    }
    await runAs(actor, null, async (tx) => {
      // pode ter sido substituído enquanto mandava: só atualiza se ainda pendente
      if (!error) {
        await tx.update(siteOutbox).set({ status: "enviado", sentAt: new Date(), attempts: p.attempts + 1, lastError: null })
          .where(and(eq(siteOutbox.id, p.id), eq(siteOutbox.status, "pendente")));
      } else {
        const wait = Math.min(5 * (p.attempts + 1), 60);   // 5, 10, 15… até 60 min
        await tx.update(siteOutbox).set({ attempts: p.attempts + 1, lastError: error, nextTryAt: new Date(Date.now() + wait * 60_000) })
          .where(and(eq(siteOutbox.id, p.id), eq(siteOutbox.status, "pendente")));
      }
    });
    if (error) { out.failed++; out.errors.push(`${p.externalRef} (${p.action}): ${error}`); } else out.sent++;
  }
  return out;
}

/** Pendências de um pedido (para o aviso "site não atualizado"). */
export async function siteOutboxFor(actor: Actor, externalRef: string) {
  return runAs(actor, "sales.read", (tx) => tx.select().from(siteOutbox).where(eq(siteOutbox.externalRef, externalRef))
    .orderBy(desc(siteOutbox.createdAt)).limit(10));
}

/** Resumo da fila (conferência e avisos): pendentes e os mais antigos. */
export async function siteOutboxSummary(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ ref: siteOutbox.externalRef, action: siteOutbox.action, createdAt: siteOutbox.createdAt, attempts: siteOutbox.attempts,
      lastError: siteOutbox.lastError, orderId: siteOutbox.orderId })
      .from(siteOutbox).where(eq(siteOutbox.status, "pendente")).orderBy(asc(siteOutbox.createdAt)).limit(100);
    const [{ old }] = await tx.select({ old: sql<number>`count(*)::int` }).from(siteOutbox)
      .where(and(eq(siteOutbox.status, "pendente"), lte(siteOutbox.createdAt, new Date(Date.now() - 3600_000))));
    return { pending: rows, olderThanHour: old };
  });
}
