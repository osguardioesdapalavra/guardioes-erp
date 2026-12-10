/**
 * Painel Coleção Origem (10/12/2026): números do portal /origem do site (álbum, fichas com QR, missões, quiz).
 * O site entrega só totais (LGPD). A chamada é assinada AQUI no servidor do ERP com a SITE_WEBHOOK_SECRET
 * (x-ts = agora em ms; x-assinatura = sha256=HMAC-SHA256(`${x-ts}.origem-metricas`)); a chave nunca vai ao navegador.
 * Cache de 10 minutos no banco; se o site falhar, mostra o último guardado com o aviso da hora.
 */
import { createHmac } from "node:crypto";
import { and, eq, isNull, like, sql } from "drizzle-orm";
import { items, packJobInputs, packJobs, siteMetricsCache } from "@/server/db/schema";
import { runAs, type Actor } from "@/server/modules/access/context";

export const ORIGEM_URL = () => process.env.SITE_ORIGEM_METRICAS_URL || "https://osguardioesdapalavra.com.br/.netlify/functions/origem-metricas";
const TTL = 10 * 60_000;

export type OrigemMetrics = {
  geradoEm: string; periodo: { de: string; ate: string; dias: number };
  contas: { total: number; google?: number; email?: number; ambos?: number; novas7: number; novas30: number; ativos7: number; ativos30: number;
    comColecao: number; completas: number; mediaGuardioes: number; porGuardiao: Record<string, number>; comHistoria: number; comMissao: number;
    missoesTotal: number; quizTotal: number; quizCertos: number };
  fichas: { total: number; comConta: number; semConta: number; porGuardiao: Record<string, number> };
  compradores: { clientes: number; comConta: number; pct: number };
  uso: { visitas: number; visitasLogado: number; origem: Record<string, number>; cadastros: number; logins: number; missoes: number; quiz: number;
    quizCertos: number; albunsCompletos: number };
  serie: { dia: string; novasContas?: number; fichas?: number; visitas?: number; missoesContas?: number; quizContas?: number }[];
  notas?: Record<string, string>;
};

/** Cabeçalhos assinados (secretOverride só para o teste de "assinatura errada"). */
export function origemHeaders(secret: string, now = Date.now()) {
  const ts = String(now);
  return { "x-ts": ts, "x-assinatura": `sha256=${createHmac("sha256", secret).update(`${ts}.origem-metricas`).digest("hex")}` };
}

async function callSite(dias: number, opts: { fetcher?: typeof fetch; secret?: string } = {}) {
  const secret = opts.secret ?? process.env.SITE_WEBHOOK_SECRET;
  if (!secret) return { status: 0, error: "Falta SITE_WEBHOOK_SECRET no ERP." } as const;
  try {
    const r = await (opts.fetcher ?? fetch)(`${ORIGEM_URL()}?dias=${dias}`, { headers: origemHeaders(secret), cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return { status: r.status, error: r.status === 401 ? "O site recusou a assinatura (401)." : `O site respondeu ${r.status}.` } as const;
    const data = (await r.json()) as OrigemMetrics;
    if (!data?.contas || !data?.fichas) return { status: r.status, error: "Resposta do site em formato inesperado." } as const;
    return { status: r.status, data } as const;
  } catch (e) {
    return { status: 0, error: e instanceof Error && e.name === "TimeoutError" ? "O site não respondeu a tempo." : "Não deu para falar com o site." } as const;
  }
}

export type OrigemResult = { data: OrigemMetrics | null; fetchedAt: Date | null; fromCache: boolean; error: string | null };

export async function origemMetrics(actor: Actor, diasIn: number, opts: { force?: boolean; fetcher?: typeof fetch } = {}): Promise<OrigemResult> {
  const dias = [7, 30, 90].includes(diasIn) ? diasIn : 30;
  const key = `origem:${dias}`;
  const cached = await runAs(actor, "sales.read", async (tx) =>
    (await tx.select().from(siteMetricsCache).where(eq(siteMetricsCache.key, key)))[0] ?? null);
  if (cached && !opts.force && Date.now() - cached.fetchedAt.getTime() < TTL) {
    return { data: cached.data as unknown as OrigemMetrics, fetchedAt: cached.fetchedAt, fromCache: true, error: null };
  }
  const r = await callSite(dias, { fetcher: opts.fetcher });
  if ("data" in r && r.data) {
    const now = new Date();
    await runAs(actor, "sales.read", async (tx, ctx) => {
      await tx.insert(siteMetricsCache).values({ orgId: ctx.orgId, key, data: r.data as unknown as Record<string, unknown>, fetchedAt: now })
        .onConflictDoUpdate({ target: [siteMetricsCache.orgId, siteMetricsCache.key], set: { data: r.data as unknown as Record<string, unknown>, fetchedAt: now } });
    });
    return { data: r.data, fetchedAt: now, fromCache: false, error: null };
  }
  return { data: (cached?.data as unknown as OrigemMetrics) ?? null, fetchedAt: cached?.fetchedAt ?? null, fromCache: !!cached, error: r.error ?? "erro" };
}

/** "Testar conexão": uma chamada assinada certa (espera 200) e uma de propósito errada (espera 401). Não mostra a chave. */
export async function testOrigemConnection(opts: { fetcher?: typeof fetch } = {}) {
  const ok = await callSite(7, { fetcher: opts.fetcher });
  const bad = await callSite(7, { fetcher: opts.fetcher, secret: "assinatura-errada-de-proposito" });
  return { signed: ok.status, wrong: bad.status, error: "error" in ok ? ok.error ?? null : null };
}


/** Tarefa de 5 min: deixa o período de 30 dias guardado e registra um teste de conexão por dia (só os códigos 200/401). */
export async function origemPrefetch(actor: Actor) {
  const test = await runAs(actor, "sales.read", async (tx) => (await tx.select().from(siteMetricsCache).where(eq(siteMetricsCache.key, "origem:teste")))[0] ?? null);
  if (!test || Date.now() - test.fetchedAt.getTime() > 24 * 3600_000) {
    const t = await testOrigemConnection();
    await runAs(actor, "sales.read", async (tx, ctx) => {
      await tx.insert(siteMetricsCache).values({ orgId: ctx.orgId, key: "origem:teste", data: t, fetchedAt: new Date() })
        .onConflictDoUpdate({ target: [siteMetricsCache.orgId, siteMetricsCache.key], set: { data: t, fetchedAt: new Date() } });
    });
  }
  return origemMetrics(actor, 30);
}

/** Quantos de cada Guardião foram embalados (Produção › Embalagem, figuras escolhidas), por SKU ORI-xx. */
export async function packedByGuardian(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ sku: items.sku, qty: sql<string>`sum(${packJobInputs.qty})::text` })
      .from(packJobInputs).innerJoin(packJobs, eq(packJobs.id, packJobInputs.packJobId)).innerJoin(items, eq(items.id, packJobInputs.itemId))
      .where(and(isNull(packJobs.canceledAt), like(items.sku, "ORI-%"))).groupBy(items.sku);
    return Object.fromEntries(rows.map((r) => [r.sku, Math.round(Number(r.qty))]));
  });
}
