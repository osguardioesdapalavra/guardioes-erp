/**
 * Embaixadores da Palavra (antes "influenciadores"; no código e no banco seguem "partners"): importados do site, comissão por pedido, fechamento do dia 10 e pagamento.
 *
 *   site (somente leitura) → partners, coupons, partner_contents (+ pagamentos já feitos no painel do site viram ajuste negativo)
 *   pedido do site com cupom de Embaixador → orders.partner_id → partner_commissions (uma por pedido)
 *     base = preço − desconto do cupom (sem frete); % = cupom.comissaoPct do pedido ou a % do cadastro; gravada na linha
 *     "a liberar" até releases_on (pagamento + 7 dias), depois "liberada"
 *     cancelado/estornado: fora de fechamento → "cancelada" (zero); já num fechamento → "estornada" + ajuste negativo
 *   fechamento (closeMonth): comissões liberadas até o fim do mês + conteúdos entregues até lá + ajustes;
 *     abaixo do mínimo ou negativo → nada, passa para o mês seguinte; senão repasse + contas a pagar no dia 10
 *     (despesa comercial: "Comissões de Embaixadores" e "Marketing · Embaixadores"; RPA com retenções configuráveis)
 *   pagamento: baixa das contas (pela tela do Embaixador ou pelo Financeiro) + NF/RPA e comprovante anexados.
 *   Arca do Embaixador (kit enviado): custo vira despesa "Marketing · Arca do Embaixador" no mês do envio (fin_entries.partner_ark_id).
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import {
  attachments, coupons, finAccounts, finEntries, orders, partnerAdjustments, partnerCommissions, partnerContents, partnerPayouts,
  partners, partnerSettings,
} from "@/server/db/schema";
import { todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { open as openBox, seal } from "@/server/lib/secretbox";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { PAYMENT_FORMS, settleEntries } from "@/server/modules/finance/finance";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { saveAttachmentTx, type UploadedFile } from "@/server/modules/files/attachments";

export const COMMISSION_CATEGORY = "Comissões de Embaixadores";
export const CONTENT_CATEGORY = "Marketing · Embaixadores";
export const ARK_CATEGORY = "Marketing · Arca do Embaixador";
export const ARK_STATUS = { preparando: "Preparando", enviada: "Enviada", entregue: "Entregue", nao_se_aplica: "Não se aplica" } as const;
export type ArkStatus = keyof typeof ARK_STATUS;
/** "Embaixador nº 03" / "Embaixadora nº 03" (o número sempre com 2 dígitos). */
export const envoyNo = (n: number | null | undefined) => (n ? `Nº ${String(n).padStart(2, "0")}` : null);
export const envoyTitle = (gender: string | null | undefined) => (gender === "a" ? "Embaixadora" : "Embaixador");
export const RETENTION_PREFIX = "Retenções do RPA";
export const CONTENT_KINDS: Record<string, string> = { reel: "Reel", stories: "Stories", post: "Post", video: "Vídeo", live: "Live", outro: "Outro" };
export const MODELS: Record<string, string> = { comissao: "Comissão", evento: "Por conteúdo", ambos: "Comissão + conteúdo" };

const cents = (v: string | number | null | undefined): Cents => parseMoney(Number(v ?? 0).toFixed(2));
const dec = (c: Cents) => toDecimalString(c);
const pctOf = (c: Cents, pct: string) => {   // arredonda meio centavo para cima (valores positivos)
  const p = BigInt(Math.round(Number(pct) * 100));   // 10.00% → 1000
  const n = c * p;
  return n >= 0n ? (n + 5000n) / 10000n : -((-n + 5000n) / 10000n);
};
const monthFirst = (m: string) => `${m}-01`;
const monthLast = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const nextMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo, 1)); return d.toISOString().slice(0, 7); };
const prevMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mo - 2, 1)); return d.toISOString().slice(0, 7); };
export const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;

async function counter(tx: Tx, orgId: string, key: string) {
  const [r] = await tx.execute(sql`
    insert into erp.org_counters (org_id, key, value) values (${orgId}, ${key}, 1)
    on conflict (org_id, key) do update set value = erp.org_counters.value + 1
    returning value::int as value`) as unknown as [{ value: number }];
  return r.value;
}

// ------------------------------------------------------------------ configurações
export const DEFAULT_SETTINGS = { minPayout: "20.00", releaseDays: 7, payDay: 10, rpaInssPct: "0.00", rpaIrrfPct: "0.00", rpaIssPct: "0.00",
  roiDaysFeed: 7, roiDaysStories: 2, reportEmails: [] as string[] };
export async function settingsTx(tx: Tx, orgId: string) {
  const [s] = await tx.select().from(partnerSettings).where(eq(partnerSettings.orgId, orgId));
  return s ?? { orgId, ...DEFAULT_SETTINGS, updatedAt: new Date(0) };
}
export async function getPartnerSettings(actor: Actor) {
  return runAs(actor, "sales.read", (tx, ctx) => settingsTx(tx, ctx.orgId));
}
const pct = (label: string) => z.union([z.string(), z.number()]).transform((v, c) => {
  const n = Number(String(v).replace(",", ".").trim() || "0");
  if (!Number.isFinite(n) || n < 0 || n > 100) { c.addIssue({ code: "custom", message: `${label}: de 0 a 100.` }); return z.NEVER; }
  return n.toFixed(2);
});
export const settingsSchema = z.object({
  minPayout: z.union([z.string(), z.number()]).transform((v, c) => {
    try { const x = parseMoney(String(v).trim() || "0"); if (x < 0n) throw 0; return dec(x); }
    catch { c.addIssue({ code: "custom", message: "Valor mínimo inválido." }); return z.NEVER; }
  }),
  releaseDays: z.coerce.number().int().min(0).max(90),
  payDay: z.coerce.number().int().min(1, "Dia de 1 a 28.").max(28, "Dia de 1 a 28."),
  rpaInssPct: pct("INSS"), rpaIrrfPct: pct("IRRF"), rpaIssPct: pct("ISS"),
  roiDaysFeed: z.coerce.number().int().min(1).max(60), roiDaysStories: z.coerce.number().int().min(1).max(60),
  // um por linha, ou separados por vírgula
  reportEmails: z.string().optional().transform((v, c) => {
    const list = [...new Set(String(v ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
    const bad = list.find((x) => !z.string().email().safeParse(x).success);
    if (bad) { c.addIssue({ code: "custom", message: `E-mail inválido: ${bad}` }); return z.NEVER; }
    if (list.length > 10) { c.addIssue({ code: "custom", message: "No máximo 10 e-mails." }); return z.NEVER; }
    return list;
  }),
});
export async function savePartnerSettings(actor: Actor, input: z.input<typeof settingsSchema>) {
  const d = parseOrThrow(settingsSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    await tx.insert(partnerSettings).values({ orgId: ctx.orgId, ...d, updatedAt: new Date() })
      .onConflictDoUpdate({ target: partnerSettings.orgId, set: { ...d, updatedAt: new Date() } });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.settings", entityType: "partner_settings", entityId: ctx.orgId, data: d, ip: actor.ip });
  });
}

// ------------------------------------------------------------------ importação do site
/** Embaixador como o site devolve em GET /parceiros (o token é descartado e nunca gravado). numero e genero desde 05/12. */
export type SitePartner = {
  id: string; nome: string; instagram?: string; whatsapp?: string; email?: string; pix?: string; cidade?: string; nota?: string;
  modelo?: string; descontoPct?: number; comissaoPct?: number; cupom?: string; cuponsAntigos?: string[]; ativo?: boolean;
  eventos?: { id: string; tipo: string; data?: string; valor?: number; link?: string; obs?: string; status?: string; entregueEm?: string; pagoEm?: string }[];
  pagamentos?: { id: string; tipo?: string; valor?: number; data?: string; obs?: string; evento?: string }[];
  criado?: string; alterado?: string; token?: string; numero?: number | null; genero?: string | null;
};
export type SiteCoupon = {
  codigo: string; tipo?: string; valor?: number; incluiFrete?: boolean; freteDesc?: number | null; kits?: string[]; combina?: boolean; limiteTotal?: number | null;
  porCliente?: number | string | null; inicio?: string | null; fim?: string | null; minimo?: number | null; maxDesconto?: number | null;
  nota?: string; ativo?: boolean; parceiro?: string | null;
};
export type PartnerImportResult = { partners: number; coupons: number; contents: number; legacyPayments: number; problems: string[] };

const cut = (v: unknown, n: number) => { const s = String(v ?? "").trim(); return s ? s.slice(0, n) : null; };
const code = (v: unknown) => { const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30); return s || null; };
const dateIn = (iso: string | undefined | null, tz: string) => {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = Date.parse(iso); if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
};
const pctStr = (v: unknown, dflt: number) => { const n = Number(v); return (Number.isFinite(n) && n >= 0 && n <= 100 ? n : dflt).toFixed(2); };

/** Token do Painel do Embaixador: só guarda cifrado; sem a chave das integrações, não guarda (e não falha a importação). */
function sealedToken(t: unknown): { panelToken?: string } {
  if (typeof t !== "string" || !/^[0-9a-f]{48}$/.test(t)) return {};
  try { return { panelToken: seal(t) }; } catch { return {}; }
}
export const PANEL_URL = "https://osguardioesdapalavra.com.br/embaixador/#";
/** Link do painel a partir do token cifrado (null se não houver ou não abrir). */
export function panelLink(box: string | null) {
  if (!box) return null;
  try { return PANEL_URL + openBox(box); } catch { return null; }
}

export async function importPartnersTx(tx: Tx, ctx: TenantCtx, list: SitePartner[], cps: SiteCoupon[]): Promise<PartnerImportResult> {
  const res: PartnerImportResult = { partners: 0, coupons: 0, contents: 0, legacyPayments: 0, problems: [] };
  const now = new Date();
  const ids = new Map<string, string>();   // id do site → id no ERP
  for (const p of list) {
    if (!p?.id || !p.nome) { res.problems.push("Embaixador sem id ou nome no site: ignorado."); continue; }
    const v = {
      name: String(p.nome).slice(0, 80).padEnd(2, "."), instagram: cut(String(p.instagram ?? "").replace(/^@+/, ""), 40),
      whatsapp: cut(p.whatsapp, 20), email: cut(p.email, 120)?.toLowerCase() ?? null, pixKey: cut(p.pix, 120), city: cut(p.cidade, 60),
      notes: cut(p.nota, 300), model: ["comissao", "evento", "ambos"].includes(String(p.modelo)) ? String(p.modelo) : "comissao",
      discountPct: pctStr(p.descontoPct, 10), commissionPct: pctStr(p.comissaoPct, 10), couponCode: code(p.cupom),
      oldCoupons: (p.cuponsAntigos ?? []).map(code).filter((x): x is string => !!x), active: p.ativo !== false,
      siteCreatedAt: p.criado && Number.isFinite(Date.parse(p.criado)) ? new Date(p.criado) : null, syncedAt: now, updatedAt: now,
      number: Number.isInteger(Number(p.numero)) && Number(p.numero) >= 1 && Number(p.numero) <= 9999 ? Number(p.numero) : null,
      gender: p.genero === "a" ? "a" : "o",   // vazio = "o"
      ...sealedToken(p.token),
    };
    const [row] = await tx.insert(partners).values({ orgId: ctx.orgId, externalId: String(p.id).slice(0, 60), ...v })
      .onConflictDoUpdate({ target: [partners.orgId, partners.externalId], set: v }).returning({ id: partners.id });
    ids.set(String(p.id), row.id);
    res.partners++;

    // conteúdos combinados (eventos)
    for (const e of p.eventos ?? []) {
      if (!e?.id || !CONTENT_KINDS[e.tipo]) continue;
      const status = ["combinado", "entregue", "pago", "cancelado"].includes(String(e.status)) ? String(e.status) : "combinado";
      const [old] = await tx.select().from(partnerContents)
        .where(and(eq(partnerContents.partnerId, row.id), eq(partnerContents.externalId, String(e.id)))).limit(1);
      const delivered = status === "entregue" || status === "pago" ? dateIn(e.entregueEm ?? e.pagoEm ?? e.data, ctx.timezone) : null;
      const base = { kind: e.tipo, contentDate: dateIn(e.data, ctx.timezone) ?? todayIn(ctx.timezone), value: dec(cents(e.valor)),
        link: cut(e.link, 300), notes: cut(e.obs, 200), status, deliveredOn: old?.deliveredOn ?? delivered, updatedAt: now };
      if (!old) {
        await tx.insert(partnerContents).values({ orgId: ctx.orgId, partnerId: row.id, externalId: String(e.id), ...base, paidOnSite: status === "pago" });
      } else {
        // conteúdo que já entrou num repasse e foi cancelado no site: desconta no próximo fechamento
        if (old.payoutId && status === "cancelado" && old.status !== "cancelado" && cents(old.value) > 0n) {
          await tx.insert(partnerAdjustments).values({ orgId: ctx.orgId, partnerId: row.id, kind: "conteudo_cancelado", amount: dec(-cents(old.value)),
            adjDate: todayIn(ctx.timezone), description: `${CONTENT_KINDS[old.kind]} de ${old.contentDate} cancelado depois do repasse`, contentId: old.id })
            .onConflictDoNothing();
        }
        await tx.update(partnerContents).set({ ...base, value: old.payoutId ? old.value : base.value,
          paidOnSite: old.payoutId ? old.paidOnSite : old.paidOnSite || status === "pago" }).where(eq(partnerContents.id, old.id));
      }
      res.contents++;
    }
    // pagamentos de comissão registrados no painel do site antes do ERP: ajuste negativo (não paga duas vezes)
    for (const pg of p.pagamentos ?? []) {
      if (!pg?.id || (pg.tipo ?? "comissao") !== "comissao" || !(Number(pg.valor) > 0)) continue;
      if (String(pg.obs ?? "").startsWith("[ERP]")) continue;   // repasse que o próprio ERP pagou e mandou para o painel

      const r = await tx.insert(partnerAdjustments).values({ orgId: ctx.orgId, partnerId: row.id, kind: "pago_site", amount: dec(-cents(pg.valor)),
        adjDate: dateIn(pg.data, ctx.timezone) ?? todayIn(ctx.timezone), description: `Pago pelo painel do site${pg.obs ? ` (${String(pg.obs).slice(0, 120)})` : ""}`,
        externalId: String(pg.id).slice(0, 60) }).onConflictDoNothing().returning({ id: partnerAdjustments.id });
      res.legacyPayments += r.length;
    }
  }

  for (const c of cps) {
    const k = code(c?.codigo);
    if (!k) continue;
    const partnerId = c.parceiro ? ids.get(String(c.parceiro)) ?? (await tx.select({ id: partners.id }).from(partners)
      .where(eq(partners.externalId, String(c.parceiro))).limit(1))[0]?.id ?? null : null;
    const ts = (x: unknown) => (x && Number.isFinite(Date.parse(String(x))) ? new Date(String(x)) : null);
    const num = (x: unknown) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
    const v = {
      kind: ["porcentagem", "fixo", "frete"].includes(String(c.tipo)) ? String(c.tipo) : "porcentagem",
      value: Math.max(0, Number(c.valor) || 0).toFixed(2), includesFreight: !!c.incluiFrete, freightPct: freightPctOf(c).toFixed(2),
      kits: (c.kits ?? []).map((x) => String(x).slice(0, 10)), combinable: c.combina !== false,
      totalLimit: num(c.limiteTotal) && Number(c.limiteTotal) > 0 ? Math.floor(Number(c.limiteTotal)) : null,
      perCustomer: c.porCliente === null || c.porCliente === undefined || c.porCliente === "" ? null : String(c.porCliente).slice(0, 20),
      startsAt: ts(c.inicio), endsAt: ts(c.fim),
      minAmount: num(c.minimo) !== null && Number(c.minimo) >= 0 ? Number(c.minimo).toFixed(2) : null,
      maxDiscount: num(c.maxDesconto) !== null && Number(c.maxDesconto) >= 0 ? Number(c.maxDesconto).toFixed(2) : null,
      notes: cut(c.nota, 200), active: c.ativo !== false, partnerId, syncedAt: now, updatedAt: now,
    };
    await tx.insert(coupons).values({ orgId: ctx.orgId, code: k, ...v }).onConflictDoUpdate({ target: [coupons.orgId, coupons.code], set: v });
    res.coupons++;
  }
  return res;
}

/** % de desconto no frete do cupom, igual à freteDescDe do site (cupons antigos: "incluiFrete" = mesma % do produto). */
export function freightPctOf(c: Pick<SiteCoupon, "tipo" | "valor" | "incluiFrete" | "freteDesc">) {
  if (c.tipo === "frete") return 100;
  const clamp = (n: number) => Math.min(100, Math.max(0, Number.isFinite(n) ? n : 0));
  if (c.freteDesc !== undefined && c.freteDesc !== null) return clamp(Number(c.freteDesc));
  return c.incluiFrete && (c.tipo ?? "porcentagem") === "porcentagem" ? clamp(Number(c.valor) || 0) : 0;
}

/** Rótulo do cupom como o cliente vê no site (rotuloCupom): "10% de desconto + frete grátis", "50% off no frete"… */
export function couponLabel(c: { kind: string; value: string | number; freightPct: string | number }) {
  const v = Number(c.value) || 0, fd = Number(c.freightPct) || 0, br = (x: number) => x.toFixed(2).replace(".", ",");
  if (c.kind === "frete") return "Frete grátis";
  const prod = v > 0 ? (c.kind === "fixo" ? `R$ ${br(v)} de desconto` : `${String(v).replace(".", ",")}% de desconto`) : "";
  const fr = fd >= 100 ? "frete grátis" : fd > 0 ? `${String(fd).replace(".", ",")}% off no frete` : "";
  return prod && fr ? `${prod} + ${fr}` : prod || (fr ? fr[0].toUpperCase() + fr.slice(1) : "Desconto");
}

/** Quem é o Embaixador de um pedido: cupom.parceiro (id do site) ou o código do cupom (atual ou antigo). */
export async function partnerForCouponTx(tx: Tx, cupom: { codigo?: string; parceiro?: string | null } | null | undefined) {
  if (!cupom) return null;
  if (cupom.parceiro) {
    const [p] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.externalId, String(cupom.parceiro))).limit(1);
    if (p) return p.id;
  }
  const k = code(cupom.codigo);
  if (!k) return null;
  const [c] = await tx.select({ id: coupons.partnerId }).from(coupons).where(eq(coupons.code, k)).limit(1);
  if (c?.id) return c.id;
  const [p] = await tx.select({ id: partners.id }).from(partners)
    .where(sql`${partners.couponCode} = ${k} or ${k} = any(${partners.oldCoupons})`).limit(1);
  return p?.id ?? null;
}

// ------------------------------------------------------------------ comissões
/** Cria as comissões que faltam e cancela/estorna as de pedidos cancelados. Idempotente. */
export async function syncCommissionsTx(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "timezone">) {
  const s = await settingsTx(tx, ctx.orgId);
  const created = await tx.execute(sql`
    insert into erp.partner_commissions (org_id, partner_id, order_id, coupon_code, base, pct, amount, paid_at, releases_on)
    select o.org_id, o.partner_id, o.id, o.coupon_code, x.base, x.pct, round(x.base * x.pct / 100, 2), o.paid_at,
           (o.paid_at at time zone ${ctx.timezone})::date + ${s.releaseDays}::int
      from erp.orders o
      join erp.partners p on p.id = o.partner_id
      cross join lateral (select greatest(o.subtotal - o.discount, 0) as base,
             coalesce(case when (o.price_detail->'cupom'->>'comissaoPct') ~ '^[0-9]+(\\.[0-9]+)?$'
                           then least((o.price_detail->'cupom'->>'comissaoPct')::numeric, 100) end, p.commission_pct)::numeric(5,2) as pct) x
     where o.partner_id is not null and o.paid_at is not null and o.status <> 'cancelado' and o.refunded_at is null
       and not exists (select 1 from erp.partner_commissions c where c.order_id = o.id)
    on conflict do nothing
    returning id`) as unknown as { id: string }[];
  // pedido cancelado/estornado, comissão fora de fechamento: zera
  const canceled = await tx.execute(sql`
    update erp.partner_commissions c set status = 'cancelada', canceled_at = now(),
           cancel_reason = case when o.refunded_at is not null then 'Pedido estornado' else 'Pedido cancelado' end
      from erp.orders o
     where o.id = c.order_id and c.status = 'ativa' and c.payout_id is null and (o.status = 'cancelado' or o.refunded_at is not null)
    returning c.id`) as unknown as { id: string }[];
  // já num repasse: estornada + ajuste negativo no próximo fechamento
  const reversed = await tx.execute(sql`
    with r as (
      update erp.partner_commissions c set status = 'estornada', canceled_at = now(),
             cancel_reason = case when o.refunded_at is not null then 'Pedido estornado depois do repasse' else 'Pedido cancelado depois do repasse' end
        from erp.orders o
       where o.id = c.order_id and c.status = 'ativa' and c.payout_id is not null and (o.status = 'cancelado' or o.refunded_at is not null)
      returning c.id, c.org_id, c.partner_id, c.amount, o.number)
    insert into erp.partner_adjustments (org_id, partner_id, kind, amount, adj_date, description, commission_id)
    select r.org_id, r.partner_id, 'estorno', -r.amount, ${todayIn(ctx.timezone)}::date, 'Estorno do pedido #' || r.number, r.id
      from r where r.amount > 0
    on conflict do nothing
    returning id`) as unknown as { id: string }[];
  return { created: created.length, canceled: canceled.length, reversed: reversed.length };
}

// ------------------------------------------------------------------ fechamento (repasse)
export type CloseResult = { month: string; created: { partner: string; number: number; net: string }[]; carried: { partner: string; total: string }[] };

/** Fecha o mês `month` (AAAA-MM; padrão: o mês passado). Idempotente por Embaixador e mês. */
export async function closeMonth(actor: Actor, month?: string): Promise<CloseResult> {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    await reconcilePayoutsTx(tx, ctx);
    await syncCommissionsTx(tx, ctx);
    const today = todayIn(ctx.timezone);
    const m = month ?? prevMonth(today.slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(m)) throw new DomainError("validation", "Mês inválido.");
    if (m >= today.slice(0, 7)) throw new DomainError("validation", "Só dá para fechar um mês que já terminou.");
    return closeMonthTx(tx, ctx, m, actor.ip ?? null);
  });
}

async function closeMonthTx(tx: Tx, ctx: TenantCtx, m: string, ip: string | null): Promise<CloseResult> {
  const s = await settingsTx(tx, ctx.orgId);
  const cutoff = monthLast(m);
  const res: CloseResult = { month: m, created: [], carried: [] };
  const all = await tx.select().from(partners).orderBy(asc(partners.name));
  for (const p of all) {
    const [done] = await tx.select({ id: partnerPayouts.id }).from(partnerPayouts)
      .where(and(eq(partnerPayouts.partnerId, p.id), eq(partnerPayouts.refMonth, monthFirst(m)), sql`${partnerPayouts.status} <> 'cancelado'`)).limit(1);
    if (done) continue;
    const comms = await tx.select({ id: partnerCommissions.id, amount: partnerCommissions.amount }).from(partnerCommissions)
      .where(and(eq(partnerCommissions.partnerId, p.id), eq(partnerCommissions.status, "ativa"), isNull(partnerCommissions.payoutId),
        // regra do Daniel (05/12): o dia 10 paga TODAS as vendas do mês anterior (pelo dia do pagamento do pedido),
        // mesmo as dos últimos dias que ainda estavam a liberar no dia 1; estorno depois disso vira ajuste no mês seguinte
        sql`(${partnerCommissions.paidAt} at time zone ${ctx.timezone})::date <= ${cutoff}::date`));
    const conts = await tx.select({ id: partnerContents.id, value: partnerContents.value }).from(partnerContents)
      .where(and(eq(partnerContents.partnerId, p.id), eq(partnerContents.status, "entregue"), eq(partnerContents.paidOnSite, false),
        isNull(partnerContents.payoutId), sql`coalesce(${partnerContents.deliveredOn}, ${partnerContents.contentDate}) <= ${cutoff}::date`));
    const adjs = await tx.select({ id: partnerAdjustments.id, amount: partnerAdjustments.amount }).from(partnerAdjustments)
      .where(and(eq(partnerAdjustments.partnerId, p.id), isNull(partnerAdjustments.payoutId), sql`${partnerAdjustments.adjDate} <= ${cutoff}::date`));
    const c = comms.reduce((a, x) => a + cents(x.amount), 0n);
    const k = conts.reduce((a, x) => a + cents(x.value), 0n);
    const a = adjs.reduce((acc, x) => acc + cents(x.amount), 0n);
    const gross = c + k + a;
    if (!comms.length && !conts.length && !adjs.length) continue;
    if (gross < cents(s.minPayout) || gross <= 0n) { res.carried.push({ partner: p.name, total: dec(gross) }); continue; }

    const rpa = p.taxDoc === "rpa";
    const inss = rpa ? pctOf(gross, s.rpaInssPct) : 0n, irrf = rpa ? pctOf(gross, s.rpaIrrfPct) : 0n, iss = rpa ? pctOf(gross, s.rpaIssPct) : 0n;
    const net = gross - inss - irrf - iss;
    if (net <= 0n) { res.carried.push({ partner: p.name, total: dec(gross) }); continue; }
    const due = `${nextMonth(m)}-${String(s.payDay).padStart(2, "0")}`;
    const number = await counter(tx, ctx.orgId, "repasse");
    const [po] = await tx.insert(partnerPayouts).values({
      orgId: ctx.orgId, number, partnerId: p.id, refMonth: monthFirst(m), dueOn: due,
      commissionAmount: dec(c), contentsAmount: dec(k), adjustmentsAmount: dec(a), gross: dec(gross),
      inss: dec(inss), irrf: dec(irrf), iss: dec(iss), net: dec(net), taxDoc: p.taxDoc, createdBy: ctx.userId,
    }).returning();
    if (comms.length) await tx.update(partnerCommissions).set({ payoutId: po.id }).where(inArray(partnerCommissions.id, comms.map((x) => x.id)));
    if (conts.length) await tx.update(partnerContents).set({ payoutId: po.id }).where(inArray(partnerContents.id, conts.map((x) => x.id)));
    if (adjs.length) await tx.update(partnerAdjustments).set({ payoutId: po.id }).where(inArray(partnerAdjustments.id, adjs.map((x) => x.id)));

    // contas a pagar: parte de comissão (com os ajustes) e parte de conteúdo; o líquido é dividido na mesma proporção
    let commPart = c + a, contPart = k;
    if (commPart < 0n) { contPart += commPart; commPart = 0n; }
    const parts = [{ cat: COMMISSION_CATEGORY, v: commPart, what: "comissões" }, { cat: CONTENT_CATEGORY, v: contPart, what: "conteúdos" }].filter((x) => x.v > 0n);
    let rest = net;
    const who = [envoyNo(p.number), p.instagram ? `@${p.instagram}` : p.name].filter(Boolean).join(" ");
    for (const [i, part] of parts.entries()) {
      const amt = i === parts.length - 1 ? rest : (part.v * net) / gross;
      rest -= amt;
      await tx.insert(finEntries).values({
        orgId: ctx.orgId, direction: "pagar", description: `${envoyTitle(p.gender)} ${who} · ${part.what} ${monthLabel(m)} (repasse #${number})`.slice(0, 200),
        category: part.cat, counterparty: p.name.slice(0, 160), amount: dec(amt), dueOn: due, partnerPayoutId: po.id,
        notes: [p.pixKey ? `Pix: ${p.pixKey}` : null, p.taxDoc === "rpa" ? "Documento: RPA" : p.taxDoc === "nf" ? "Documento: NF (MEI)" : null].filter(Boolean).join(" · ") || null,
        createdBy: ctx.userId,
      });
    }
    if (inss + irrf + iss > 0n) {
      const [y, mo] = due.split("-").map(Number);
      const dueTax = new Date(Date.UTC(y, mo, 20)).toISOString().slice(0, 10);   // dia 20 do mês seguinte ao pagamento
      await tx.insert(finEntries).values({
        orgId: ctx.orgId, direction: "pagar", description: `${RETENTION_PREFIX} · ${who} · ${monthLabel(m)} (repasse #${number})`.slice(0, 200),
        category: parts[0]?.cat ?? COMMISSION_CATEGORY, counterparty: "Receita Federal / Prefeitura", amount: dec(inss + irrf + iss), dueOn: dueTax,
        partnerPayoutId: po.id, notes: `INSS ${dec(inss)} · IRRF ${dec(irrf)} · ISS ${dec(iss)}`, createdBy: ctx.userId,
      });
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.payout.created", entityType: "partner_payout", entityId: po.id,
      data: { number, partner: p.name, month: m, gross: dec(gross), net: dec(net) }, ip });
    res.created.push({ partner: p.name, number, net: dec(net) });
  }
  return res;
}

/** Repasse segue as contas do Financeiro: tudo liquidado → pago; reaberto → aberto; cancelado → cancela e devolve os itens. */
export async function reconcilePayoutsTx(tx: Tx, ctx: Pick<TenantCtx, "orgId">) {
  void ctx;   // a RLS já limita à empresa da sessão
  const rows = await tx.execute(sql`
    select p.id, p.status,
           count(e.id) filter (where e.description not like ${RETENTION_PREFIX + "%"})::int as n,
           count(e.id) filter (where e.description not like ${RETENTION_PREFIX + "%"} and e.status = 'liquidado')::int as paid,
           count(e.id) filter (where e.description not like ${RETENTION_PREFIX + "%"} and e.status = 'cancelado')::int as canceled,
           max(e.settled_on) filter (where e.description not like ${RETENTION_PREFIX + "%"})::text as settled
      from erp.partner_payouts p left join erp.fin_entries e on e.partner_payout_id = p.id
     where p.status <> 'cancelado' group by p.id, p.status`) as unknown as { id: string; status: string; n: number; paid: number; canceled: number; settled: string | null }[];
  for (const r of rows) {
    if (r.canceled > 0 || r.n === 0) await cancelPayoutTx(tx, r.id, "Conta cancelada no Financeiro");
    else if (r.paid === r.n && r.status !== "pago") await tx.update(partnerPayouts).set({ status: "pago", paidOn: r.settled, updatedAt: new Date() }).where(eq(partnerPayouts.id, r.id));
    else if (r.paid < r.n && r.status === "pago") await tx.update(partnerPayouts).set({ status: "aberto", paidOn: null, updatedAt: new Date() }).where(eq(partnerPayouts.id, r.id));
  }
}

async function cancelPayoutTx(tx: Tx, id: string, why: string) {
  await tx.update(partnerPayouts).set({ status: "cancelado", notes: why, updatedAt: new Date() }).where(eq(partnerPayouts.id, id));
  await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date() }).where(and(eq(finEntries.partnerPayoutId, id), eq(finEntries.status, "aberto")));
  // comissão estornada que estava neste repasse: como o repasse não vale mais, ela vira só "cancelada" e o ajuste some
  const rev = await tx.select({ id: partnerCommissions.id }).from(partnerCommissions)
    .where(and(eq(partnerCommissions.payoutId, id), eq(partnerCommissions.status, "estornada")));
  if (rev.length) {
    await tx.delete(partnerAdjustments).where(and(inArray(partnerAdjustments.commissionId, rev.map((r) => r.id)), isNull(partnerAdjustments.payoutId)));
    await tx.update(partnerCommissions).set({ status: "cancelada" }).where(inArray(partnerCommissions.id, rev.map((r) => r.id)));
  }
  await tx.update(partnerCommissions).set({ payoutId: null }).where(eq(partnerCommissions.payoutId, id));
  await tx.update(partnerContents).set({ payoutId: null }).where(eq(partnerContents.payoutId, id));
  await tx.update(partnerAdjustments).set({ payoutId: null }).where(eq(partnerAdjustments.payoutId, id));
}

export async function cancelPayout(actor: Actor, id: string) {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [p] = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.id, id)).for("update");
    if (!p) throw new DomainError("not_found", "Repasse não encontrado.");
    if (p.status !== "aberto") throw new DomainError("invalid_state", p.status === "pago" ? "Repasse já pago: desfaça a baixa no Financeiro antes." : "Repasse já cancelado.");
    await cancelPayoutTx(tx, id, "Cancelado pelo usuário");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.payout.canceled", entityType: "partner_payout", entityId: id, data: { number: p.number }, ip: actor.ip });
  });
}

/** Ao abrir a tela ou importar: alinha repasses com o Financeiro, cria comissões e fecha o mês passado (se puder). */
export async function housekeeping(actor: Actor) {
  await runAs(actor, "sales.read", async (tx, ctx) => {
    if (!ctx.permissions.has("finance.manage") && !ctx.permissions.has("sales.manage")) return;
    await reconcilePayoutsTx(tx, ctx);
    await syncCommissionsTx(tx, ctx);
  });
  try {
    const any = await runAs(actor, "sales.read", async (tx) => (await tx.select({ id: partners.id }).from(partners).limit(1)).length > 0);
    if (any) await closeMonth(actor);
  } catch { /* sem permissão de financeiro: o fechamento fica para quem tiver */ }
}

// ------------------------------------------------------------------ pagamento
export const paySchema = z.object({
  payoutId: z.uuid(),
  settledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  accountId: z.uuid("Escolha a conta."),
  paymentMethod: z.enum(PAYMENT_FORMS).default("Pix"),
  paymentDetail: z.string().trim().max(120).optional().transform((v) => v || null),
  docNumber: z.string().trim().max(40).optional().transform((v) => v || null),
});
export async function payPayout(actor: Actor, input: z.input<typeof paySchema>, files: { doc?: UploadedFile | null; receipt?: UploadedFile | null } = {}) {
  const d = parseOrThrow(paySchema, input);
  const [p, entryIds] = await runAs(actor, "finance.manage", async (tx) => {
    const [p] = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.id, d.payoutId));
    if (!p) throw new DomainError("not_found", "Repasse não encontrado.");
    if (p.status !== "aberto") throw new DomainError("invalid_state", p.status === "pago" ? "Este repasse já foi pago." : "Repasse cancelado.");
    const es = await tx.select({ id: finEntries.id }).from(finEntries)
      .where(and(eq(finEntries.partnerPayoutId, p.id), eq(finEntries.status, "aberto"), sql`${finEntries.description} not like ${RETENTION_PREFIX + "%"}`));
    return [p, es.map((e) => e.id)] as const;
  });
  if (entryIds.length) await settleEntries(actor, { ids: entryIds, settledOn: d.settledOn, accountId: d.accountId, paymentMethod: d.paymentMethod, paymentDetail: d.paymentDetail ?? undefined });
  await runAs(actor, "finance.manage", async (tx, ctx) => {
    await tx.update(partnerPayouts).set({ docNumber: d.docNumber ?? p.docNumber, updatedAt: new Date() }).where(eq(partnerPayouts.id, p.id));
    if (files.doc) await saveAttachmentTx(tx, ctx, { entityType: "partner_payout", entityId: p.id, kind: p.taxDoc === "rpa" ? "rpa" : "nf", file: files.doc });
    if (files.receipt) await saveAttachmentTx(tx, ctx, { entityType: "partner_payout", entityId: p.id, kind: "comprovante", file: files.receipt });
    await reconcilePayoutsTx(tx, ctx);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.payout.paid", entityType: "partner_payout", entityId: p.id,
      data: { number: p.number, settledOn: d.settledOn, docNumber: d.docNumber, doc: !!files.doc, receipt: !!files.receipt }, ip: actor.ip });
  });
}

export async function attachToPayout(actor: Actor, payoutId: string, kind: "nf" | "rpa" | "comprovante" | "outro", file: UploadedFile, docNumber?: string | null) {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [p] = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.id, payoutId));
    if (!p) throw new DomainError("not_found", "Repasse não encontrado.");
    await saveAttachmentTx(tx, ctx, { entityType: "partner_payout", entityId: p.id, kind, file });
    if (docNumber) await tx.update(partnerPayouts).set({ docNumber: docNumber.slice(0, 40), updatedAt: new Date() }).where(eq(partnerPayouts.id, p.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.payout.attached", entityType: "partner_payout", entityId: p.id, data: { kind, name: file.name }, ip: actor.ip });
  });
}

// ------------------------------------------------------------------ cadastro (campos do ERP) e ajuste manual
export const taxSchema = z.object({
  taxDoc: z.union([z.literal(""), z.enum(["nf", "rpa"])]).optional().transform((v) => v || null),
  taxId: z.string().trim().max(20).optional().transform((v) => v?.replace(/[^\d./-]/g, "") || null),
  legalName: z.string().trim().max(120).optional().transform((v) => v || null),
});
export async function savePartnerTax(actor: Actor, id: string, input: z.input<typeof taxSchema>) {
  const d = parseOrThrow(taxSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const r = await tx.update(partners).set({ ...d, updatedAt: new Date() }).where(eq(partners.id, id)).returning({ id: partners.id });
    if (!r.length) throw new DomainError("not_found", "Embaixador não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.tax", entityType: "partner", entityId: id, data: { taxDoc: d.taxDoc }, ip: actor.ip });
  });
}

// ------------------------------------------------------------------ Arca do Embaixador (kit enviado)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");
export const arkSchema = z.object({
  status: z.enum(["preparando", "enviada", "entregue", "nao_se_aplica"]),
  sentOn: z.union([z.literal(""), isoDate]).optional().transform((v) => v || null),
  tracking: z.string().trim().max(60).optional().transform((v) => v?.toUpperCase().replace(/\s+/g, "") || null),
  cost: z.union([z.string(), z.number()]).optional().transform((v, c) => {
    const t = String(v ?? "").trim(); if (!t) return null;
    try { const x = parseMoney(t); if (x < 0n) throw 0; return x; }
    catch { c.addIssue({ code: "custom", message: "Valor inválido." }); return z.NEVER; }
  }),
  notes: z.string().trim().max(300).optional().transform((v) => v || null),
});

/**
 * Salva a Arca. Enviada/entregue com custo → despesa "Marketing · Arca do Embaixador" no dia do envio (a pagar, para dar baixa
 * na conta certa); sem custo, preparando ou não se aplica → cancela a despesa. Despesa já paga não muda por aqui.
 */
export async function savePartnerArk(actor: Actor, id: string, input: z.input<typeof arkSchema>) {
  const d = parseOrThrow(arkSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [p] = await tx.select().from(partners).where(eq(partners.id, id));
    if (!p) throw new DomainError("not_found", "Embaixador não encontrado.");
    const sent = d.status === "enviada" || d.status === "entregue";
    const sentOn = sent ? d.sentOn ?? todayIn(ctx.timezone) : d.sentOn;
    const cost = d.status === "nao_se_aplica" ? null : d.cost;
    await tx.update(partners).set({ arkStatus: d.status, arkSentOn: sentOn, arkTracking: d.tracking, arkCost: cost === null ? null : dec(cost),
      arkNotes: d.notes, updatedAt: new Date() }).where(eq(partners.id, id));

    const [entry] = await tx.select().from(finEntries).where(and(eq(finEntries.partnerArkId, id), sql`${finEntries.status} <> 'cancelado'`)).limit(1);
    const want = sent && cost !== null && cost > 0n;
    const desc_ = ["Arca do Embaixador", envoyNo(p.number), p.name].filter(Boolean).join(" · ").slice(0, 200);
    let finance: "criada" | "atualizada" | "cancelada" | null = null;
    if (entry && entry.status !== "aberto") {
      const same = want && cents(entry.amount) === cost && entry.dueOn === sentOn;
      if (!same) throw new DomainError("invalid_state", "A despesa desta Arca já foi paga no Financeiro: para mudar valor ou data, estorne a baixa lá primeiro.");
    } else if (want && entry) {
      await tx.update(finEntries).set({ amount: dec(cost!), dueOn: sentOn!, description: desc_, updatedAt: new Date() }).where(eq(finEntries.id, entry.id));
      finance = "atualizada";
    } else if (want) {
      await tx.insert(finEntries).values({ orgId: ctx.orgId, direction: "pagar", description: desc_, category: ARK_CATEGORY, counterparty: "Arca do Embaixador",
        amount: dec(cost!), dueOn: sentOn!, partnerArkId: id, notes: d.tracking ? `Rastreio: ${d.tracking}` : null, createdBy: ctx.userId });
      finance = "criada";
    } else if (entry) {
      await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date(), updatedAt: new Date() }).where(eq(finEntries.id, entry.id));
      finance = "cancelada";
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.ark", entityType: "partner", entityId: id,
      data: { status: d.status, sentOn, tracking: d.tracking, cost: cost === null ? null : dec(cost), finance,
        antes: { status: p.arkStatus, sentOn: p.arkSentOn, tracking: p.arkTracking, cost: p.arkCost } }, ip: actor.ip });
    return { finance };
  });
}

export const adjustmentSchema = z.object({
  partnerId: z.uuid(),
  amount: z.union([z.string(), z.number()]).transform((v, c) => {
    try { const x = parseMoney(String(v).trim()); if (x === 0n) throw 0; return x; }
    catch { c.addIssue({ code: "custom", message: "Valor inválido (use negativo para descontar)." }); return z.NEVER; }
  }),
  description: z.string().trim().min(2, "Explique o ajuste.").max(200),
  adjDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
});
export async function addAdjustment(actor: Actor, input: z.input<typeof adjustmentSchema>) {
  const d = parseOrThrow(adjustmentSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [a] = await tx.insert(partnerAdjustments).values({ orgId: ctx.orgId, partnerId: d.partnerId, kind: "manual", amount: dec(d.amount),
      adjDate: d.adjDate, description: d.description, createdBy: ctx.userId }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.adjustment", entityType: "partner", entityId: d.partnerId,
      data: { amount: dec(d.amount), description: d.description }, ip: actor.ip });
    return a;
  });
}
export async function deleteAdjustment(actor: Actor, id: string) {
  return runAs(actor, "finance.manage", async (tx) => {
    const r = await tx.delete(partnerAdjustments).where(and(eq(partnerAdjustments.id, id), eq(partnerAdjustments.kind, "manual"), isNull(partnerAdjustments.payoutId)))
      .returning({ id: partnerAdjustments.id });
    if (!r.length) throw new DomainError("invalid_state", "Só dá para excluir ajuste manual que ainda não entrou em repasse.");
  });
}

// ------------------------------------------------------------------ consultas para as telas
export type CommissionState = "a_liberar" | "liberada" | "em_pagamento" | "paga" | "cancelada" | "estornada";
export const COMMISSION_STATE: Record<CommissionState, string> = {
  a_liberar: "A liberar", liberada: "Liberada", em_pagamento: "Em pagamento", paga: "Paga", cancelada: "Cancelada", estornada: "Estornada",
};
const PACKS = sql`coalesce((select sum(oi.qty * coalesce((select sum(ic.qty) from erp.item_components ic where ic.parent_id = oi.item_id), 1))
                   from erp.order_items oi where oi.order_id = o.id), 0)`;

export async function partnersOverview(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const rows = await tx.execute(sql`
      select p.id, p.name, p.instagram, p.number, p.gender, p.ark_status as "arkStatus", p.coupon_code as "couponCode", p.model, p.discount_pct::text as "discountPct",
             p.commission_pct::text as "commissionPct", p.active, p.tax_doc as "taxDoc",
             (select count(*)::int from erp.partner_commissions c where c.partner_id = p.id and c.status = 'ativa') as orders,
             (select coalesce(sum(${PACKS}), 0)::int from erp.partner_commissions c join erp.orders o on o.id = c.order_id
               where c.partner_id = p.id and c.status = 'ativa') as packs,
             (select coalesce(sum(c.base), 0)::text from erp.partner_commissions c where c.partner_id = p.id and c.status = 'ativa') as revenue,
             (select coalesce(sum(c.amount), 0)::text from erp.partner_commissions c where c.partner_id = p.id and c.status = 'ativa'
               and c.payout_id is null and c.releases_on > ${today}::date) as pending,
             (select coalesce(sum(c.amount), 0)::text from erp.partner_commissions c where c.partner_id = p.id and c.status = 'ativa'
               and c.payout_id is null and c.releases_on <= ${today}::date) as released,
             (select coalesce(sum(t.value), 0)::text from erp.partner_contents t where t.partner_id = p.id and t.status = 'entregue'
               and not t.paid_on_site and t.payout_id is null) as contents,
             (select coalesce(sum(a.amount), 0)::text from erp.partner_adjustments a where a.partner_id = p.id and a.payout_id is null) as adjustments,
             (select coalesce(sum(x.net), 0)::text from erp.partner_payouts x where x.partner_id = p.id and x.status = 'aberto') as "toPay",
             (select coalesce(sum(x.net), 0)::text from erp.partner_payouts x where x.partner_id = p.id and x.status = 'pago') as paid
        from erp.partners p order by p.active desc, p.number nulls last, p.name`) as unknown as {
      id: string; name: string; instagram: string | null; number: number | null; gender: string; arkStatus: ArkStatus; couponCode: string | null; model: string; discountPct: string; commissionPct: string;
      active: boolean; taxDoc: string | null; orders: number; packs: number; revenue: string; pending: string; released: string; contents: string;
      adjustments: string; toPay: string; paid: string }[];
    const sum = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + cents(r[k] as string), 0n);
    const s = await settingsTx(tx, ctx.orgId);
    const nextPay = (() => { const [y, mo, d] = today.split("-").map(Number); const pay = s.payDay;
      const dt = d <= pay ? new Date(Date.UTC(y, mo - 1, pay)) : new Date(Date.UTC(y, mo, pay)); return dt.toISOString().slice(0, 10); })();
    return { rows, today, nextPay, settings: s,
      totals: { pending: sum("pending"), released: sum("released") + sum("contents") + sum("adjustments"), toPay: sum("toPay"), paid: sum("paid"),
        orders: rows.reduce((a, r) => a + r.orders, 0), packs: rows.reduce((a, r) => a + r.packs, 0) } };
  });
}

export async function partnerDetail(actor: Actor, id: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const [p] = await tx.select().from(partners).where(eq(partners.id, id));
    if (!p) throw new DomainError("not_found", "Embaixador não encontrado.");
    const finance = ctx.permissions.has("finance.read");
    const comms = await tx.execute(sql`
      select c.id, c.order_id as "orderId", o.number::int as number, c.coupon_code as "couponCode", c.base::text, c.pct::text, c.amount::text,
             c.paid_at as "paidAt", c.releases_on::text as "releasesOn", c.status, c.cancel_reason as "cancelReason",
             x.status as "payoutStatus", x.number as "payoutNumber", ${PACKS}::int as packs,
             (select string_agg(oi.description, ', ') from erp.order_items oi where oi.order_id = o.id) as items
        from erp.partner_commissions c join erp.orders o on o.id = c.order_id left join erp.partner_payouts x on x.id = c.payout_id
       where c.partner_id = ${id} order by c.paid_at desc`) as unknown as {
      id: string; orderId: string; number: number; couponCode: string | null; base: string; pct: string; amount: string; paidAt: Date;
      releasesOn: string; status: string; cancelReason: string | null; payoutStatus: string | null; payoutNumber: number | null; packs: number; items: string | null }[];
    const state = (c: (typeof comms)[number]): CommissionState => c.status === "cancelada" ? "cancelada" : c.status === "estornada" ? "estornada"
      : c.payoutStatus === "pago" ? "paga" : c.payoutStatus === "aberto" ? "em_pagamento" : c.releasesOn <= today ? "liberada" : "a_liberar";
    const contents = await tx.select().from(partnerContents).where(eq(partnerContents.partnerId, id)).orderBy(desc(partnerContents.contentDate));
    const adjustments = await tx.select().from(partnerAdjustments).where(eq(partnerAdjustments.partnerId, id)).orderBy(desc(partnerAdjustments.adjDate));
    const payouts = await tx.select().from(partnerPayouts).where(eq(partnerPayouts.partnerId, id)).orderBy(desc(partnerPayouts.refMonth));
    const files = payouts.length ? await tx.select({ id: attachments.id, entityId: attachments.entityId, kind: attachments.kind, fileName: attachments.fileName,
      size: attachments.size, createdAt: attachments.createdAt }).from(attachments)
      .where(and(eq(attachments.entityType, "partner_payout"), inArray(attachments.entityId, payouts.map((x) => x.id)))) : [];
    const cps = await tx.select().from(coupons).where(eq(coupons.partnerId, id)).orderBy(desc(coupons.active), asc(coupons.code));
    return {
      partner: { ...(finance ? p : { ...p, pixKey: null, taxId: null, whatsapp: null, email: null }), panelToken: null },
      // link do painel: só para quem cuida dos Embaixadores
      panelLink: ctx.permissions.has("sales.manage") ? panelLink(p.panelToken) : null,
      finance, today, coupons: cps,
      commissions: comms.map((c) => ({ ...c, state: state(c) })), contents, adjustments,
      payouts: payouts.map((x) => ({ ...x, files: files.filter((f) => f.entityId === x.id) })),
    };
  });
}

export async function listPayouts(actor: Actor, f: { status?: "aberto" | "pago" | "todos" } = {}) {
  return runAs(actor, "finance.read", async (tx) => {
    const rows = await tx.select({ x: partnerPayouts, name: partners.name, instagram: partners.instagram, pix: partners.pixKey, number: partners.number })
      .from(partnerPayouts).innerJoin(partners, eq(partners.id, partnerPayouts.partnerId))
      .where(f.status && f.status !== "todos" ? eq(partnerPayouts.status, f.status) : sql`${partnerPayouts.status} <> 'cancelado'`)
      .orderBy(desc(partnerPayouts.dueOn), asc(partners.name)).limit(300);
    const ids = rows.map((r) => r.x.id);
    const files = ids.length ? await tx.select({ id: attachments.id, entityId: attachments.entityId, kind: attachments.kind, fileName: attachments.fileName })
      .from(attachments).where(and(eq(attachments.entityType, "partner_payout"), inArray(attachments.entityId, ids))) : [];
    const accounts = await tx.select({ id: finAccounts.id, name: finAccounts.name }).from(finAccounts).where(isNull(finAccounts.archivedAt)).orderBy(asc(finAccounts.name));
    return { rows: rows.map((r) => ({ ...r, files: files.filter((f) => f.entityId === r.x.id) })), accounts };
  });
}

export async function payAccounts(actor: Actor) {
  return runAs(actor, "finance.read", (tx) => tx.select({ id: finAccounts.id, name: finAccounts.name }).from(finAccounts)
    .where(isNull(finAccounts.archivedAt)).orderBy(asc(finAccounts.name)));
}

void orders;

/** Alinha repasses com o Financeiro e cria/cancela comissões, sem fechar mês. */
export async function refreshPartners(actor: Actor) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    await reconcilePayoutsTx(tx, ctx);
    return syncCommissionsTx(tx, ctx);
  });
}
