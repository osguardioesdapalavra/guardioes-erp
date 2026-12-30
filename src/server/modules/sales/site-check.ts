/**
 * Conferência site × ERP (transição para o ERP como painel único, 09/12/2026).
 * "Pagos no site = X · no ERP = X · enviados no site = Y · no ERP = Y", a lista do que não bate e a fila ERP → site.
 * Guarda no histórico quando muda (ou uma vez por dia); se não bater, vira aviso vermelho no sino.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { orders, siteChecks } from "@/server/db/schema";
import { runAs, type Actor } from "@/server/modules/access/context";
import { fetchSiteOrders, type SiteOrder, type SitePayload } from "./site-import";

const REFUNDED = new Set(["refunded", "charged_back", "cancelled"]);
const KITS = new Set(["k1", "k3", "k6"]);
const PACKS: Record<string, number> = { k1: 1, k3: 3, k6: 6 };
const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, "").toUpperCase();

export type SiteCheck = {
  ok: boolean; at: string;
  site: { paid: number; shipped: number; packs: number };
  erp: { paid: number; shipped: number; toShip: number; packsToShip: number };
  onlySite: string[]; onlyErp: string[]; shippedSiteOnly: string[]; shippedErpOnly: string[]; trackingDiff: string[];
  outboxPending: number; outboxOld: number;
};

export function compareSite(payload: SitePayload, erpRows: { ref: string; status: string; tracking: string | null; refunded: boolean; kit: string | null }[],
  outbox: { pending: number; old: number }): SiteCheck {
  const mode = payload.modo ?? "producao";
  const site = payload.pedidos.filter((p): p is SiteOrder => !!p?.id && !p.teste && (p.modo ?? mode) === mode && KITS.has(p.kit)
    && (p.mp_status === "approved" || p.status === "enviado") && !REFUNDED.has(String(p.mp_status)));
  const erp = erpRows.filter((r) => r.status !== "cancelado" && !r.refunded);
  const siteBy = new Map(site.map((p) => [p.id, p])), erpBy = new Map(erp.map((r) => [r.ref, r]));
  const shippedErp = (r: { status: string }) => r.status === "enviado" || r.status === "entregue";
  const onlySite = site.filter((p) => !erpBy.has(p.id)).map((p) => p.id);
  const onlyErp = erp.filter((r) => !siteBy.has(r.ref)).map((r) => r.ref);
  const both = site.filter((p) => erpBy.has(p.id));
  const shippedSiteOnly = both.filter((p) => p.status === "enviado" && !shippedErp(erpBy.get(p.id)!)).map((p) => p.id);
  const shippedErpOnly = both.filter((p) => p.status !== "enviado" && shippedErp(erpBy.get(p.id)!)).map((p) => p.id);
  // rastreio só importa enquanto o pacote está a caminho: pedido já entregue não acusa diferença (30/12, pedido do Daniel)
  const trackingDiff = both.filter((p) => p.status === "enviado" && erpBy.get(p.id)!.status === "enviado"
    && norm(p.rastreio) !== norm(erpBy.get(p.id)!.tracking)).map((p) => p.id);
  const toShip = erp.filter((r) => ["pago", "em_producao", "pronto"].includes(r.status));
  const r: SiteCheck = {
    ok: false, at: new Date().toISOString(),
    site: { paid: site.length, shipped: site.filter((p) => p.status === "enviado").length, packs: site.reduce((a, p) => a + (PACKS[p.kit] ?? 0), 0) },
    erp: { paid: erp.length, shipped: erp.filter(shippedErp).length, toShip: toShip.length,
      packsToShip: toShip.reduce((a, x) => a + (PACKS[x.kit ?? ""] ?? 0), 0) },
    onlySite, onlyErp, shippedSiteOnly, shippedErpOnly, trackingDiff, outboxPending: outbox.pending, outboxOld: outbox.old,
  };
  // pendência recente na fila é normal (está indo); só conta como diferença o que passou de 1 h
  r.ok = !onlySite.length && !onlyErp.length && !shippedSiteOnly.length && !shippedErpOnly.length && !trackingDiff.length && !outbox.old;
  return r;
}

/** Roda a conferência (lendo o site, ou com o que a importação acabou de ler) e guarda quando muda ou uma vez por dia. */
export async function runSiteCheck(actor: Actor, opts: { payload?: SitePayload; fetcher?: typeof fetch; save?: "always" | "changed" } = {}) {
  const payload = opts.payload ?? await fetchSiteOrders(opts.fetcher);
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const rows = await tx.select({ ref: orders.externalRef, status: orders.status, tracking: orders.trackingCode, refundedAt: orders.refundedAt,
      kit: sql<string | null>`(case (select i.sku from erp.order_items oi join erp.items i on i.id = oi.item_id where oi.order_id = erp.orders.id limit 1)
        when 'KIT-1' then 'k1' when 'KIT-3' then 'k3' when 'KIT-6' then 'k6' end)` })
      .from(orders).where(eq(orders.channel, "site"));
    const [ob] = (await tx.execute(sql`select count(*)::int as n, count(*) filter (where created_at < now() - interval '1 hour')::int as old
      from erp.site_outbox where status = 'pendente'`)) as unknown as { n: number; old: number }[];
    const check = compareSite(payload, rows.map((r) => ({ ref: r.ref!, status: r.status, tracking: r.tracking, refunded: !!r.refundedAt, kit: r.kit })),
      { pending: ob.n, old: ob.old });
    const [last] = await tx.select().from(siteChecks).orderBy(desc(siteChecks.checkedAt)).limit(1);
    const sig = (d: unknown) => { const { at: _a, ...rest } = d as SiteCheck; return JSON.stringify(rest); };
    const stale = !last || Date.now() - last.checkedAt.getTime() > 20 * 3600_000;
    if (opts.save === "always" || stale || sig(last.data) !== sig(check)) {
      await tx.insert(siteChecks).values({ orgId: ctx.orgId, ok: check.ok, data: check });
    }
    return check;
  });
}

export async function lastSiteChecks(actor: Actor, limit = 15) {
  return runAs(actor, "sales.read", (tx) => tx.select().from(siteChecks).where(and()).orderBy(desc(siteChecks.checkedAt)).limit(limit));
}
