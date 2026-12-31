/**
 * Pedidos de venda e lotes de pré-venda.
 *
 * Regras (ver docs/DOMAIN_RULES.md, seção Pedidos):
 * - Preço vem do catálogo no momento da venda; desconto acima de 10% do subtotal exige "sales.discount".
 * - Pronta entrega reserva o estoque ao criar o pedido (kits viram seus componentes com estoque).
 * - Pré-venda NÃO reserva estoque físico: gera demanda de produção. O limite é o lote
 *   (capacidade em pedidos pagos), conferido com trava de linha no lote ao registrar o pagamento.
 * - Separação ("pronto") de pré-venda reserva os pacotes; envio baixa as reservas; cancelamento libera.
 * - Status só anda pelo fluxo permitido; todo passo grava histórico imutável e auditoria.
 * - Pagamento é idempotente: repetir com a mesma referência não duplica; outra referência é conflito.
 */
import { LINKS } from "./whatsapp";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays } from "@/server/lib/dates";
import type { Tx } from "@/server/db/client";
import {
  customers, itemComponents, items, orderEvents, orderItems, orders, presaleLots, priceTables, shippingSettings, stockReservations, units, users,
  type ShippingAddress,
} from "@/server/db/schema";
import { isValidCnpj, isValidCpf, normalizeCnpj, UFS } from "@/server/lib/documentos";
import { DomainError, fromPg } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { formatQty } from "@/server/lib/qty";
import { choosePackaging, shippingTx } from "@/server/modules/sales/shipping";
import { audit } from "@/server/modules/audit/audit";
import { enqueueSiteTx, flushSiteOutbox } from "./site-outbox";
import { can, runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import type { Permission } from "@/server/modules/access/permissions";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { sendMail } from "@/server/modules/identity/mailer";
import { applyBalance, closeReservationInTx, insertMovement, reserveInTx } from "@/server/modules/inventory/inventory";
import {
  formatOrderNumber, nextStatuses, ORDER_CHANNELS, ORDER_KINDS, PAID_STATUSES, STATUS_LABEL, statusLabel,
  type ChannelFilter, type OrderModality, type OrderStatus,
} from "./format";
import { ensurePriceTablesTx, tierPrice } from "./pricing";

const REF_TYPE = "pedido";
const DISCOUNT_FREE_PERCENT = 10n;   // até 10% do subtotal sem permissão especial

function assertAny(ctx: TenantCtx, perms: Permission[]) {
  if (!perms.some((p) => can(ctx, p))) throw new DomainError("forbidden", "Seu papel não permite esta ação.");
}

const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const moneyField = z.union([z.string(), z.number()]).nullish().transform((v, ctx): Cents => {
  if (v === null || v === undefined || String(v).trim() === "") return 0n;
  try {
    const c = parseMoney(v);
    if (c < 0n) throw new Error();
    return c;
  } catch {
    ctx.addIssue({ code: "custom", message: "Valor inválido." });
    return z.NEVER;
  }
});

const addressSchema = z.object({
  cep: z.string().trim().nullish().transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => v === undefined || /^\d{8}$/.test(v), "CEP tem 8 dígitos."),
  logradouro: z.string().trim().max(160).optional(),
  numero: z.string().trim().max(20).optional(),
  complemento: z.string().trim().max(80).optional(),
  bairro: z.string().trim().max(80).optional(),
  cidade: z.string().trim().max(80).optional(),
  uf: z.string().trim().toUpperCase().nullish().transform((v) => v || undefined)
    .refine((v) => v === undefined || (UFS as readonly string[]).includes(v), "UF inválida."),
}).partial().default({}).transform((a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v)) as ShippingAddress);

const customerSchema = z.object({
  customerName: z.string().trim().min(2, "Informe o nome do cliente.").max(160),
  customerEmail: z.string().trim().toLowerCase().nullish().transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  customerPhone: z.string().trim().nullish().transform((v) => (v ? v.replace(/\D/g, "") : null))
    .refine((v) => v === null || /^\d{10,13}$/.test(v), "Telefone com DDD (10 a 13 dígitos)."),
  customerDoc: z.string().trim().nullish().transform((v) => (v ? normalizeCnpj(v) : null))
    .refine((v) => v === null || (v.length === 11 ? isValidCpf(v) : v.length === 14 && isValidCnpj(v)), "CPF ou CNPJ inválido."),
  shippingAddress: addressSchema,
});

const linePrice = z.union([z.string(), z.number()]).nullish().transform((v, ctx): Cents | null => {
  if (v === null || v === undefined || String(v).trim() === "") return null;   // vazio = preço do catálogo
  try { const c = parseMoney(v); if (c < 0n) throw new Error(); return c; }
  catch { ctx.addIssue({ code: "custom", message: "Preço inválido." }); return z.NEVER; }
});
const linesSchema = z.array(z.object({
  itemId: z.uuid("Escolha o item."),
  qty: z.coerce.number().int("Quantidade inteira.").min(1, "Quantidade mínima 1.").max(10000),
  unitPrice: linePrice,   // preço praticado no canal (ex.: Mercado Livre); vazio = catálogo
  bonus: z.boolean().default(false),   // bonificação: sai sem custo ao cliente
})).min(1, "Inclua pelo menos um item.").max(50)
  .transform((ls) => {   // mesmo item duas vezes vira uma linha só (vale o primeiro preço informado); vendido e bonificado ficam separados
    const m = new Map<string, { itemId: string; bonus: boolean; qty: number; unitPrice: Cents | null }>();
    for (const l of ls) {
      const k = `${l.itemId}|${l.bonus ? 1 : 0}`;
      const cur = m.get(k);
      m.set(k, { itemId: l.itemId, bonus: l.bonus, qty: (cur?.qty ?? 0) + l.qty, unitPrice: cur?.unitPrice ?? l.unitPrice ?? null });
    }
    return [...m.values()];
  })
  .refine((ls) => ls.some((l) => !l.bonus), "Bonificação acompanha uma venda: inclua pelo menos um item vendido.");
const dayField = z.string().trim().nullish().transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida.");

export const orderSchema = customerSchema.extend({
  kind: z.enum(ORDER_KINDS),
  // consignação tem fluxo próprio (consignment.ts); aqui: venda paga, faturada (a prazo) e cortesia
  modality: z.enum(["venda", "faturada", "cortesia"]).default("venda"),
  customerId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  sellerId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  priceTableId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  courtesyReason: optText(300),
  channel: z.enum(ORDER_CHANNELS).default("manual"),
  lotId: z.uuid().nullish().transform((v) => v ?? null),
  unitId: z.uuid("Escolha de qual unidade o pedido sai."),
  lines: linesSchema,
  discount: moneyField,
  shipping: moneyField,
  externalRef: optText(60),
  notes: optText(2000),
  soldOn: dayField,                       // data da venda (vendas antigas lançadas depois); vazio = hoje
  payment: z.object({                     // "já foi pago": registra o pagamento junto
    paymentMethod: z.string().trim().min(2, "Informe a forma de pagamento.").max(40),
    paidOn: dayField,
    paymentRef: optText(120),
  }).nullish().transform((v) => v ?? null),
  // venda que já foi entregue antes do controle de estoque: entra como entregue e NÃO mexe no estoque
  alreadyDelivered: z.boolean().default(false),
  paymentDueOn: dayField,                 // entregue sem pagamento: vencimento do a receber
  paymentDays: z.coerce.number().int().min(0, "Prazo inválido.").max(180, "Prazo de até 180 dias.").nullish(),  // faturada: prazo após a nota
  draft: z.boolean().default(false),      // faturada: salvar como rascunho (sem confirmar nem separar estoque)
  takeStock: z.boolean().default(false),  // entregue agora: tira do estoque (venda antiga, antes da contagem: não)
});
export type OrderInput = z.input<typeof orderSchema>;

export const orderUpdateSchema = orderSchema.omit({ kind: true, modality: true, courtesyReason: true, channel: true, lotId: true, externalRef: true, soldOn: true, payment: true, alreadyDelivered: true, paymentDueOn: true, takeStock: true, draft: true });
export type OrderUpdateInput = z.input<typeof orderUpdateSchema>;

// ---------------------------------------------------------------- apoio

/** milésimos inteiros para somar quantidades de estoque sem float */
const toMilli = (s: string) => {
  const [i, f = ""] = s.split(".");
  return BigInt(i) * 1000n + BigInt((f + "000").slice(0, 3));
};
const fromMilli = (m: bigint) => `${m / 1000n}.${String(m % 1000n).padStart(3, "0")}`;

/**
 * Converte linhas de venda (produtos e kits) nos itens que têm estoque.
 * Kits são abertos nos componentes (recursivo, até 6 níveis); itens com estoque param a expansão.
 */
export async function expandToStock(tx: Tx, lines: { itemId: string; qty: number }[]) {
  const need = new Map<string, bigint>();
  let frontier = lines.map((l) => ({ itemId: l.itemId, milli: BigInt(l.qty) * 1000n }));
  for (let depth = 0; frontier.length; depth++) {
    if (depth > 6) throw new DomainError("invalid_state", "Composição de kit profunda demais.");
    const ids = [...new Set(frontier.map((f) => f.itemId))];
    const rows = await tx.select({ id: items.id, stockTracked: items.stockTracked }).from(items).where(inArray(items.id, ids));
    const tracked = new Map(rows.map((r) => [r.id, r.stockTracked]));
    const kits = frontier.filter((f) => tracked.get(f.itemId) === false);
    for (const f of frontier) if (tracked.get(f.itemId)) need.set(f.itemId, (need.get(f.itemId) ?? 0n) + f.milli);
    if (!kits.length) break;
    const comps = await tx.select().from(itemComponents).where(inArray(itemComponents.parentId, [...new Set(kits.map((k) => k.itemId))]));
    const next: typeof frontier = [];
    for (const k of kits) {
      const cs = comps.filter((c) => c.parentId === k.itemId);
      if (!cs.length) throw new DomainError("invalid_state", "Há um kit sem composição no pedido. Defina os componentes no catálogo.");
      for (const c of cs) next.push({ itemId: c.componentId, milli: (k.milli * toMilli(c.qty)) / 1000n });
    }
    frontier = next;
  }
  return [...need].map(([itemId, milli]) => ({ itemId, qty: fromMilli(milli) }));
}

export async function nextNumber(tx: Tx, orgId: string) {
  const [r] = await tx.execute(sql`
    insert into erp.org_counters (org_id, key, value) values (${orgId}, 'pedido', 1)
    on conflict (org_id, key) do update set value = erp.org_counters.value + 1
    returning value::int as value`) as unknown as [{ value: number }];
  return r.value;
}

/** Quantos pacotinhos cada item vendável vale (kit de 3 = 3). Conta os produtos com estoque depois de abrir os kits. */
export async function packsOf(tx: Tx, itemIds: string[]) {
  const out = new Map<string, number>();
  for (const id of [...new Set(itemIds)]) {
    const needs = await expandToStock(tx, [{ itemId: id, qty: 1 }]);
    const kinds = needs.length ? await tx.select({ id: items.id, kind: items.kind }).from(items).where(inArray(items.id, needs.map((n) => n.itemId))) : [];
    out.set(id, Math.round(needs.filter((n) => kinds.find((k) => k.id === n.itemId)?.kind === "produto").reduce((a, n) => a + Number(n.qty), 0)));
  }
  return out;
}

type PriceTable = typeof priceTables.$inferSelect;

/**
 * Preço das linhas. Referência de cada linha: a faixa da tabela de preço (por pacotinho × pacotinhos do item) quando a
 * tabela é por faixas e o pedido alcança uma faixa; senão o catálogo. Preço digitado na linha vale (marketplace, negociação);
 * o que ficar abaixo da referência conta como desconto. Cortesia: tudo a R$ 0.
 */
async function priceLines(tx: Tx, lines: { itemId: string; qty: number; unitPrice?: Cents | null; bonus?: boolean }[],
  opts: { table?: PriceTable | null; courtesy?: boolean } = {}) {
  const rows = await tx.select().from(items).where(inArray(items.id, lines.map((l) => l.itemId)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const packs = opts.table?.mode === "faixas" ? await packsOf(tx, lines.map((l) => l.itemId)) : new Map<string, number>();
  // a faixa da tabela conta só o que foi vendido (bonificação não empurra o preço para baixo)
  const totalPacks = lines.filter((l) => !l.bonus).reduce((a, l) => a + (packs.get(l.itemId) ?? 0) * l.qty, 0);
  const perPack = opts.table?.mode === "faixas" ? tierPrice(opts.table.tiers, totalPacks) : null;
  let subtotal = 0n, belowCatalog = 0n, bonusValue = 0n;
  const priced = lines.map((l) => {
    const it = byId.get(l.itemId);
    if (!it) throw new DomainError("not_found", "Item do pedido não encontrado.");
    if (it.archivedAt) throw new DomainError("invalid_state", `${it.sku} está arquivado.`);
    if (!it.sellable) throw new DomainError("invalid_state", `${it.sku} não está marcado como vendável.`);
    const tablePrice = perPack !== null && (packs.get(l.itemId) ?? 0) > 0 ? perPack * BigInt(packs.get(l.itemId)!) : null;
    const reference = tablePrice ?? (it.price === null ? null : parseMoney(it.price));
    if (l.bonus) {
      // valor de referência para a nota de bonificação: o preço praticado do mesmo item vendido no pedido, senão a referência
      const sold = lines.find((x) => x.itemId === l.itemId && !x.bonus);
      const ref = sold?.unitPrice ?? reference ?? 0n;
      bonusValue += ref * BigInt(l.qty);
      return { itemId: l.itemId, description: `${it.sku} · ${it.name} (bonificação)`, qty: l.qty, unitPrice: "0.00", total: "0.00",
        bonus: true, refPrice: toDecimalString(ref) };
    }
    if (reference === null && (l.unitPrice === null || l.unitPrice === undefined) && !opts.courtesy) {
      throw new DomainError("invalid_state", `${it.sku} está sem preço no catálogo: informe o preço na linha.`);
    }
    const unit = opts.courtesy ? 0n : l.unitPrice ?? reference!;
    if (!opts.courtesy && reference !== null && unit < reference) belowCatalog += (reference - unit) * BigInt(l.qty);
    const total = unit * BigInt(l.qty);
    subtotal += total;
    return { itemId: l.itemId, description: `${it.sku} · ${it.name}`, qty: l.qty, unitPrice: toDecimalString(unit), total: toDecimalString(total),
      bonus: false, refPrice: null };
  });
  const tableInfo = opts.table ? { id: opts.table.id, tabela: opts.table.name, pacotinhos: totalPacks, precoPacotinho: perPack === null ? null : toDecimalString(perPack) } : null;
  return { priced, subtotal, belowCatalog, tableInfo, bonusValue };
}

/** Bonificação: só em venda e faturada, e só quem pode conceder desconto. */
function checkBonus(ctx: TenantCtx, modality: string, lines: { bonus?: boolean }[]) {
  if (!lines.some((l) => l.bonus)) return;
  if (modality !== "venda" && modality !== "faturada") throw new DomainError("validation", "Bonificação vale para venda e pedido faturado.");
  if (!can(ctx, "sales.discount")) throw new DomainError("forbidden", "Bonificação precisa de quem pode conceder descontos.");
}

/** Tabela do pedido: a escolhida, senão a do cliente, senão a padrão (Varejo). */
async function tableFor(tx: Tx, orgId: string, priceTableId: string | null, customerId: string | null) {
  const all = await ensurePriceTablesTx(tx, orgId);
  let id = priceTableId;
  if (!id && customerId) id = (await tx.select({ t: customers.priceTableId }).from(customers).where(eq(customers.id, customerId)))[0]?.t ?? null;
  return all.find((t) => t.id === id) ?? all.find((t) => t.isDefault) ?? null;
}

async function checkCustomer(tx: Tx, customerId: string | null) {
  if (!customerId) return;
  const [c] = await tx.select({ id: customers.id, archivedAt: customers.archivedAt }).from(customers).where(eq(customers.id, customerId)).limit(1);
  if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
  if (c.archivedAt) throw new DomainError("invalid_state", "Cliente arquivado.");
}

function checkDiscount(ctx: TenantCtx, subtotal: Cents, discount: Cents, belowCatalog = 0n) {
  if (discount > subtotal) throw new DomainError("validation", "Desconto maior que o subtotal.", { discount: "Maior que o subtotal." });
  // preço abaixo do catálogo conta como desconto para a regra dos 10%
  if ((discount + belowCatalog) * 100n > (subtotal + belowCatalog) * DISCOUNT_FREE_PERCENT && !can(ctx, "sales.discount")) {
    throw new DomainError("forbidden", `Desconto acima de ${DISCOUNT_FREE_PERCENT}% precisa de quem pode conceder descontos.`);
  }
}

function todayIn(tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function paidCount(tx: Tx, lotId: string) {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(orders)
    .where(and(eq(orders.lotId, lotId), inArray(orders.status, PAID_STATUSES)));
  return r.n;
}

/** Lote travado (FOR UPDATE): quem registra pagamento no mesmo lote espera a vez. */
async function lockOpenLot(tx: Tx, lotId: string) {
  const [lot] = await tx.select().from(presaleLots).where(eq(presaleLots.id, lotId)).for("update");
  if (!lot) throw new DomainError("not_found", "Lote de pré-venda não encontrado.");
  return lot;
}

function assertLotOpen(lot: typeof presaleLots.$inferSelect, tz: string) {
  const today = todayIn(tz);
  if (lot.closedAt) throw new DomainError("invalid_state", `O lote "${lot.name}" está encerrado.`);
  if (lot.opensOn && today < lot.opensOn) throw new DomainError("invalid_state", `O lote "${lot.name}" abre em ${lot.opensOn.split("-").reverse().join("/")}.`);
  if (lot.closesOn && today > lot.closesOn) throw new DomainError("invalid_state", `O lote "${lot.name}" fechou em ${lot.closesOn.split("-").reverse().join("/")}.`);
}

async function reserveForOrder(tx: Tx, ctx: TenantCtx, order: { id: string; unitId: string; number: number }) {
  const lines = await tx.select({ itemId: orderItems.itemId, qty: orderItems.qty }).from(orderItems).where(eq(orderItems.orderId, order.id));
  const needs = await expandToStock(tx, lines);
  // embalagem de envio: uma por pedido (envelope ou caixa, pela quantidade de itens; Configurações › Expedição)
  // Sem embalagem em estoque não trava a separação: reserva o que der e avisa no pedido.
  const pack = choosePackaging(await shippingTx(tx, ctx.orgId), needs);
  let packWarning: string | null = null;
  if (pack && !needs.some((n) => n.itemId === pack)) {
    const [p] = await tx.select({ sku: items.sku, name: items.name,
      free: sql<string>`coalesce((select (b.on_hand - b.reserved)::text from erp.stock_balances b
        where b.item_id = items.id and b.unit_id = ${order.unitId}), '0')` }).from(items).where(eq(items.id, pack)).limit(1);
    if (p && toMilli(Number(p.free).toFixed(3)) >= 1000n) needs.push({ itemId: pack, qty: "1.000" });
    else if (p) packWarning = `Sem ${p.name.toLowerCase()} (${p.sku}) no estoque da unidade: embalagem não baixada. Dê entrada em Estoque quando comprar.`;
  }
  // confere tudo antes para dizer de uma vez o que falta (o CHECK do banco continua garantindo sob concorrência)
  const info = await tx.select({ id: items.id, sku: items.sku, unit: items.unit,
    free: sql<string>`coalesce((select (b.on_hand - b.reserved)::text from erp.stock_balances b
      where b.item_id = items.id and b.unit_id = ${order.unitId}), '0')` })
    .from(items).where(inArray(items.id, needs.map((n) => n.itemId)));
  const short = needs.map((n) => ({ n, it: info.find((i) => i.id === n.itemId)! }))
    .filter(({ n, it }) => toMilli(n.qty) > toMilli(Number(it.free).toFixed(3)))
    .sort((a, b) => a.it.sku.localeCompare(b.it.sku));
  if (short.length) {
    throw new DomainError("invalid_state", `Falta estoque nesta unidade: ${short.map(({ n, it }) =>
      `${it.sku} (precisa ${formatQty(n.qty, it.unit)}, livre ${formatQty(it.free, it.unit)})`).join("; ")}.`);
  }
  for (const n of needs) {
    await reserveInTx(tx, ctx, { itemId: n.itemId, unitId: order.unitId, qty: n.qty, refType: REF_TYPE, refId: order.id });
  }
  return { needs, packWarning };
}

async function activeReservations(tx: Tx, orderId: string) {
  return tx.select().from(stockReservations)
    .where(and(eq(stockReservations.refType, REF_TYPE), eq(stockReservations.refId, orderId), eq(stockReservations.status, "ativa")));
}

export async function releaseAll(tx: Tx, ctx: TenantCtx, orderId: string) {
  for (const r of await activeReservations(tx, orderId)) await closeReservationInTx(tx, ctx, r.id, "liberada");
}

export async function logEvent(tx: Tx, ctx: TenantCtx, orderId: string, from: OrderStatus | null, to: OrderStatus, note?: string | null) {
  await tx.insert(orderEvents).values({ orgId: ctx.orgId, orderId, fromStatus: from, toStatus: to, note: note ?? null, actorUserId: ctx.userId });
}

async function lockOrder(tx: Tx, orderId: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
  return o;
}

async function loadUnit(tx: Tx, unitId: string) {
  const [u] = await tx.select().from(units).where(eq(units.id, unitId)).limit(1);
  if (!u) throw new DomainError("not_found", "Unidade não encontrada.");
  if (u.archivedAt) throw new DomainError("invalid_state", "Unidade arquivada.");
  return u;
}

// ---------------------------------------------------------------- pedidos

export async function createOrder(actor: Actor, input: OrderInput) {
  const d = validateOrder(input);
  return runAs(actor, "sales.manage", (tx, ctx) => createOrderTx(tx, ctx, actor, d));
}

/** Confere as regras do pedido que não dependem do banco. */
export function validateOrder(input: OrderInput) {
  const d = parseOrThrow(orderSchema, input);
  if (d.kind === "pre_venda" && !d.lotId) throw new DomainError("validation", "Pré-venda precisa de um lote.", { lotId: "Escolha o lote." });
  if (d.kind === "pronta_entrega" && d.lotId) throw new DomainError("validation", "Pronta entrega não usa lote.");
  if (d.alreadyDelivered && d.kind !== "pronta_entrega") throw new DomainError("validation", "\"Já entregue\" vale para venda de pronta entrega.");
  if (d.modality !== "venda" && d.kind !== "pronta_entrega") throw new DomainError("validation", "Faturada e cortesia são de pronta entrega.");
  if (d.modality === "faturada") {
    if (d.payment) throw new DomainError("validation", "Faturada é paga depois. Já foi pago? Escolha Venda.");
    if (d.draft && d.alreadyDelivered) throw new DomainError("validation", "Rascunho ainda não foi entregue.");
  }
  if (d.draft && d.modality !== "faturada") throw new DomainError("validation", "Rascunho vale para pedido faturado (atacado).");
  if (d.modality === "cortesia") {
    if (d.payment) throw new DomainError("validation", "Cortesia não tem pagamento.");
    if (!d.courtesyReason || d.courtesyReason.length < 3) {
      throw new DomainError("validation", "Diga o motivo da cortesia (brinde, doação, permuta…).", { courtesyReason: "Informe o motivo." });
    }
  }
  if (d.modality === "venda" && d.alreadyDelivered && !d.payment && !d.paymentDueOn) {
    throw new DomainError("validation", "Entregue sem pagamento: informe quando o cliente vai pagar.", { paymentDueOn: "Informe o vencimento." });
  }
  return d;
}

/** Lança o pedido dentro de uma transação já autorizada (createOrder, ou o pedido do vendedor no CRM). */
export async function createOrderTx(tx: Tx, ctx: TenantCtx, actor: Actor, d: ReturnType<typeof validateOrder>) {
  {
    await loadUnit(tx, d.unitId);
    await checkCustomer(tx, d.customerId);
    if (d.modality === "cortesia" && !can(ctx, "sales.discount")) throw new DomainError("forbidden", "Cortesia precisa de quem pode conceder descontos.");
    if (d.lotId) {
      const [lot] = await tx.select().from(presaleLots).where(eq(presaleLots.id, d.lotId)).limit(1);
      if (!lot) throw new DomainError("not_found", "Lote de pré-venda não encontrado.");
      assertLotOpen(lot, ctx.timezone);
      if (await paidCount(tx, lot.id) >= lot.capacity) throw new DomainError("invalid_state", `O lote "${lot.name}" está esgotado.`);
    }
    checkBonus(ctx, d.modality, d.lines);
    const table = d.modality === "cortesia" ? null : await tableFor(tx, ctx.orgId, d.priceTableId, d.customerId);
    const { priced, subtotal, belowCatalog, tableInfo, bonusValue } = await priceLines(tx, d.lines, { table, courtesy: d.modality === "cortesia" });
    const discount = d.modality === "cortesia" ? 0n : d.discount;
    checkDiscount(ctx, subtotal, discount, belowCatalog);
    const total = subtotal - discount + d.shipping;
    const today = todayIn(ctx.timezone);
    for (const [day, field] of [[d.soldOn, "soldOn"], [d.payment?.paidOn ?? null, "paidOn"]] as const) {
      if (day && day > today) throw new DomainError("validation", "A data não pode ser no futuro.", { [field]: "Data no futuro." });
    }
    const number = await nextNumber(tx, ctx.orgId);
    let order;
    try {
      [order] = await tx.transaction(async (sp) => sp.insert(orders).values({
        orgId: ctx.orgId, number, kind: d.kind, channel: d.channel, lotId: d.lotId, unitId: d.unitId,
        modality: d.modality, customerId: d.customerId, sellerId: d.sellerId,
        priceDetail: { origem: "erp", modalidade: d.modality, ...(tableInfo ? { tabelaPreco: tableInfo } : {}),
          ...(d.modality === "cortesia" ? { cortesia: d.courtesyReason } : {}), ...(bonusValue > 0n ? { bonificacao: toDecimalString(bonusValue) } : {}) },
        customerName: d.customerName, customerEmail: d.customerEmail, customerPhone: d.customerPhone,
        customerDoc: d.customerDoc, shippingAddress: d.shippingAddress,
        subtotal: toDecimalString(subtotal), discount: toDecimalString(discount), shipping: toDecimalString(d.shipping),
        total: toDecimalString(total), externalRef: d.externalRef, createdBy: ctx.userId,
        paymentDueOn: d.modality === "faturada" ? d.paymentDueOn : null,
        ...(d.modality === "faturada" ? { priceDetail: { origem: "erp", modalidade: d.modality, ...(tableInfo ? { tabelaPreco: tableInfo } : {}),
          prazoDias: d.paymentDays ?? (await customerDays(tx, d.customerId)), ...(bonusValue > 0n ? { bonificacao: toDecimalString(bonusValue) } : {}) } } : {}),
        notes: [d.modality === "cortesia" ? `Cortesia: ${d.courtesyReason}` : null, d.notes,
          d.alreadyDelivered && !d.takeStock ? "Entregue antes do controle de estoque: o estoque não foi baixado." : null].filter(Boolean).join(" ") || null,
        ...(d.soldOn && d.soldOn !== today ? { createdAt: localNoon(d.soldOn, ctx.timezone) } : {}),
      }).returning());
    } catch (e) { fromPg(e, `Já existe pedido com a referência ${d.externalRef} neste canal.`); }
    await tx.insert(orderItems).values(priced.map((p) => ({ ...p, orgId: ctx.orgId, orderId: order.id })));
    // faturada (atacado) não separa estoque ao lançar: pode ser vendida antes de produzir; separa em "Separar para envio"
    const reserveNow = d.kind === "pronta_entrega" && (d.modality === "faturada" ? d.alreadyDelivered && d.takeStock : !d.alreadyDelivered || d.takeStock);
    if (reserveNow) await reserveForOrder(tx, ctx, order);
    if (d.alreadyDelivered && d.takeStock) {   // entregue na hora: a reserva vira baixa
      for (const r of await activeReservations(tx, order.id)) await closeReservationInTx(tx, ctx, r.id, "consumida", `Entrega do pedido ${formatOrderNumber(number)}`);
    }
    await logEvent(tx, ctx, order.id, null, "aberto", d.draft ? "Rascunho salvo." : d.alreadyDelivered ? (d.takeStock ? "Entregue na hora: estoque baixado." : "Venda anterior ao controle de estoque.")
      : reserveNow ? "Estoque reservado." : null);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.created", entityType: "order", entityId: order.id,
      data: { number, kind: d.kind, modality: d.modality, total: toDecimalString(total), soldOn: d.soldOn }, ip: actor.ip });
    if (d.draft) return order;
    if (d.modality !== "venda") {   // faturada e cortesia: confirmadas na hora, seguem para separação e envio sem pagamento
      const when = d.soldOn && d.soldOn !== today ? localNoon(d.soldOn, ctx.timezone) : new Date();
      const done = d.alreadyDelivered;
      const [o2] = await tx.update(orders).set({ status: done ? "entregue" : "pago", ...(done ? { shippedAt: when, deliveredAt: when } : {}) })
        .where(eq(orders.id, order.id)).returning();
      const msg = d.modality === "faturada" ? (d.paymentDueOn ? `Faturada: vence em ${d.paymentDueOn.split("-").reverse().join("/")}.` : "Pedido confirmado. Fature quando emitir a nota.")
        : `Cortesia: ${d.courtesyReason}.`;
      await logEvent(tx, ctx, order.id, "aberto", done ? "entregue" : "pago", done ? `${msg} Entregue na hora.` : msg);
      return o2;
    }
    if (d.alreadyDelivered && !d.payment) {   // entregue, paga depois: vira a receber no financeiro
      const when = d.soldOn && d.soldOn !== today ? localNoon(d.soldOn, ctx.timezone) : new Date();
      const [done] = await tx.update(orders).set({ status: "entregue", shippedAt: when, deliveredAt: when, paymentDueOn: d.paymentDueOn })
        .where(eq(orders.id, order.id)).returning();
      await logEvent(tx, ctx, order.id, "aberto", "entregue", `Entregue; pagamento a receber em ${d.paymentDueOn!.split("-").reverse().join("/")}.`);
      return done;
    }
    if (d.payment) {   // venda já paga (ex.: Mercado Livre, ponto de venda): registra o pagamento junto
      const paid = (await markPaidTx(tx, ctx, actor, order, { ...d.payment, overCapacity: true, note: null })).order;
      if (!d.alreadyDelivered) return paid;
      const when = paid.paidAt ?? new Date();
      const [done] = await tx.update(orders).set({ status: "entregue", shippedAt: when, deliveredAt: when }).where(eq(orders.id, order.id)).returning();
      await logEvent(tx, ctx, order.id, "pago", "entregue", d.takeStock ? "Entregue na hora." : "Entregue antes do controle de estoque (sem baixa).");
      return done;
    }
    return order;
  }
}

/** Prévia de preço com a tabela do cliente (pedido do vendedor): nada é gravado. */
export async function previewPriceTx(tx: Tx, orgId: string, customerId: string, lines: { itemId: string; qty: number }[]) {
  const table = await tableFor(tx, orgId, null, customerId);
  return priceLines(tx, lines, { table });
}

/** Meio-dia do dia informado no fuso da organização (data de venda/pagamento lançada depois). */
function localNoon(day: string, tz: string) {
  const guess = new Date(`${day}T12:00:00Z`);
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(guess));
  return new Date(guess.getTime() + (12 - h) * 3_600_000);
}

export async function updateOrder(actor: Actor, orderId: string, input: OrderUpdateInput) {
  const d = parseOrThrow(orderUpdateSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "aberto") throw new DomainError("invalid_state", "Só dá para editar pedido aguardando pagamento.");
    await loadUnit(tx, d.unitId);
    await checkCustomer(tx, d.customerId);
    checkBonus(ctx, o.modality, d.lines);
    const table = await tableFor(tx, ctx.orgId, d.priceTableId, d.customerId ?? o.customerId);
    const { priced, subtotal, belowCatalog, bonusValue } = await priceLines(tx, d.lines, { table });
    checkDiscount(ctx, subtotal, d.discount, belowCatalog);
    const total = subtotal - d.discount + d.shipping;
    const holds = o.kind === "pronta_entrega" && o.modality !== "faturada";
    if (holds) await releaseAll(tx, ctx, o.id);
    await tx.delete(orderItems).where(eq(orderItems.orderId, o.id));
    await tx.insert(orderItems).values(priced.map((p) => ({ ...p, orgId: ctx.orgId, orderId: o.id })));
    const [order] = await tx.update(orders).set({
      unitId: d.unitId, customerId: d.customerId ?? o.customerId, sellerId: d.sellerId, customerName: d.customerName, customerEmail: d.customerEmail, customerPhone: d.customerPhone,
      customerDoc: d.customerDoc, shippingAddress: d.shippingAddress, notes: d.notes,
      subtotal: toDecimalString(subtotal), discount: toDecimalString(d.discount), shipping: toDecimalString(d.shipping),
      total: toDecimalString(total),
      priceDetail: { ...((o.priceDetail ?? {}) as Record<string, unknown>), bonificacao: bonusValue > 0n ? toDecimalString(bonusValue) : undefined },
    }).where(eq(orders.id, o.id)).returning();
    if (holds) await reserveForOrder(tx, ctx, order);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.updated", entityType: "order", entityId: o.id,
      data: { total: toDecimalString(total) }, ip: actor.ip });
    return order;
  });
}

async function customerDays(tx: Tx, customerId: string | null) {
  if (!customerId) return 28;
  const [c] = await tx.select({ d: customers.paymentDays }).from(customers).where(eq(customers.id, customerId));
  return c?.d || 28;
}

/** Rascunho do pedido faturado vira pedido confirmado (segue para produção/separação). */
export async function confirmDraft(actor: Actor, orderId: string) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    if (o.modality !== "faturada" || o.status !== "aberto") throw new DomainError("invalid_state", "Só rascunho de pedido faturado pode ser confirmado.");
    const [order] = await tx.update(orders).set({ status: "pago" }).where(eq(orders.id, o.id)).returning();
    await logEvent(tx, ctx, o.id, "aberto", "pago", "Pedido confirmado. Fature quando emitir a nota.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.confirmed", entityType: "order", entityId: o.id, data: {}, ip: actor.ip });
    return order;
  });
}

export const invoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1, "Informe o número da nota.").max(30),
  invoicedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  dueOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o vencimento."),
});

/** Faturar: registra a nota (emitida no Asaas) e o vencimento do boleto; vira a receber no Financeiro. Pode corrigir depois. */
export async function invoiceOrder(actor: Actor, orderId: string, input: z.input<typeof invoiceSchema>) {
  const d = parseOrThrow(invoiceSchema, input);
  if (d.dueOn < d.invoicedOn) throw new DomainError("validation", "O vencimento não pode ser antes da nota.", { dueOn: "Antes da nota." });
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    if (o.modality !== "faturada") throw new DomainError("invalid_state", "Faturar vale para pedido faturado.");
    if (o.status === "aberto") throw new DomainError("invalid_state", "Confirme o rascunho antes de faturar.");
    if (o.status === "cancelado") throw new DomainError("invalid_state", "Pedido cancelado.");
    if (o.paidAt) throw new DomainError("invalid_state", "Pedido já recebido: o faturamento não pode mudar.");
    if (d.invoicedOn > todayIn(ctx.timezone)) throw new DomainError("validation", "A data da nota não pode ser no futuro.", { invoicedOn: "Data no futuro." });
    const [order] = await tx.update(orders).set({ invoiceNumber: d.invoiceNumber, invoicedOn: d.invoicedOn, paymentDueOn: d.dueOn })
      .where(eq(orders.id, o.id)).returning();
    const br = (x: string) => x.split("-").reverse().join("/");
    await logEvent(tx, ctx, o.id, o.status as OrderStatus, o.status as OrderStatus,
      `${o.invoiceNumber ? "Faturamento corrigido" : "Faturado"}: NF ${d.invoiceNumber} de ${br(d.invoicedOn)}, vence em ${br(d.dueOn)}.`);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.invoiced", entityType: "order", entityId: o.id,
      data: { invoiceNumber: d.invoiceNumber, invoicedOn: d.invoicedOn, dueOn: d.dueOn, previous: o.invoiceNumber }, ip: actor.ip });
    return order;
  });
}

export const paySchema = z.object({
  paymentMethod: z.string().trim().min(2, "Informe a forma de pagamento.").max(40),
  paymentRef: optText(120),
  paidOn: dayField,                        // data do pagamento (vazio = agora)
  overCapacity: z.boolean().default(false),
  note: optText(300),
});

/** Registra o pagamento. Repetir com a mesma referência não faz nada (idempotente). */
export async function markPaid(actor: Actor, orderId: string, input: z.input<typeof paySchema>) {
  const d = parseOrThrow(paySchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => markPaidTx(tx, ctx, actor, await lockOrder(tx, orderId), d));
}

async function markPaidTx(tx: Tx, ctx: TenantCtx, actor: Actor, o: typeof orders.$inferSelect, d: z.output<typeof paySchema>) {
  if (o.paidAt) {
    if (d.paymentRef && o.paymentRef === d.paymentRef) return { order: o, repeated: true };
    throw new DomainError("conflict", "Este pedido já está pago.");
  }
  const onCredit = !o.paidAt && !!o.paymentDueOn && o.status !== "cancelado";   // entregue a prazo: recebe sem mudar a situação
  if (o.status !== "aberto" && !onCredit) throw new DomainError("invalid_state", `Pedido ${STATUS_LABEL[o.status as OrderStatus].toLowerCase()} não recebe pagamento.`);
  const today = todayIn(ctx.timezone);
  if (d.paidOn && d.paidOn > today) throw new DomainError("validation", "A data do pagamento não pode ser no futuro.", { paidOn: "Data no futuro." });
  let note = d.note;
  if (o.lotId) {
    const lot = await lockOpenLot(tx, o.lotId);
    const n = await paidCount(tx, lot.id);
    if (n >= lot.capacity) {
      if (!d.overCapacity) {
        throw new DomainError("invalid_state", `O lote "${lot.name}" já tem ${n} de ${lot.capacity} pedidos pagos. Se o pagamento já foi recebido, marque "registrar acima do limite".`);
      }
      note = [note, `Registrado acima do limite do lote (${n + 1}/${lot.capacity}).`].filter(Boolean).join(" ");
    }
  }
  const paidAt = d.paidOn && d.paidOn !== today ? localNoon(d.paidOn, ctx.timezone) : new Date();
  const [order] = await tx.update(orders).set({ status: onCredit ? o.status : "pago", paidAt, paymentMethod: d.paymentMethod, paymentRef: d.paymentRef })
    .where(eq(orders.id, o.id)).returning();
  await logEvent(tx, ctx, o.id, o.status as OrderStatus, onCredit ? (o.status as OrderStatus) : "pago",
    [`Forma: ${d.paymentMethod}.`, d.paidOn && d.paidOn !== today ? `Pago em ${d.paidOn.split("-").reverse().join("/")}.` : null, note].filter(Boolean).join(" "));
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.paid", entityType: "order", entityId: o.id,
    data: { method: d.paymentMethod, ref: d.paymentRef, paidOn: d.paidOn, overCapacity: d.overCapacity }, ip: actor.ip });
  return { order, repeated: false };
}

const STEP_PERMS: Partial<Record<OrderStatus, Permission[]>> = {
  em_producao: ["production.plan", "sales.manage"],
  pronto: ["shipping.manage", "sales.manage"],
  enviado: ["shipping.manage", "sales.manage"],
  entregue: ["shipping.manage", "sales.manage"],
};

/** Avança o pedido no fluxo (produção, separação, envio, entrega). Pagamento e cancelamento têm funções próprias. */
export async function advanceOrder(actor: Actor, orderId: string, to: OrderStatus, opts: { note?: string; trackingCode?: string; fromSite?: boolean } = {}) {
  const perms = STEP_PERMS[to];
  if (!perms) throw new DomainError("validation", "Use as ações de pagamento ou cancelamento.");
  const result = await runAs(actor, null, async (tx, ctx) => {
    assertAny(ctx, perms);
    const o = await lockOrder(tx, orderId);
    const from = o.status as OrderStatus;
    if (!nextStatuses(from, o.kind, o.modality).includes(to)) {
      throw new DomainError("invalid_state", `Não dá para ir de "${statusLabel(from, o.modality)}" para "${STATUS_LABEL[to]}".`);
    }
    const patch: Partial<typeof orders.$inferInsert> = { status: to };
    let note = opts.note?.trim() || null;
    if (to === "pronto") {
      // pré-venda reserva agora (pacotes prontos); pronta entrega já reservou ao criar
      const active = await activeReservations(tx, o.id);
      if (!active.length) {
        const { packWarning } = await reserveForOrder(tx, ctx, o);
        note = [note, "Estoque reservado para envio.", packWarning].filter(Boolean).join(" ");
      }
    }
    if (to === "enviado") {
      const tracking = opts.trackingCode?.trim() || null;
      if (tracking && tracking.length > 60) throw new DomainError("validation", "Código de rastreio longo demais.");
      const active = await activeReservations(tx, o.id);
      if (!active.length) throw new DomainError("invalid_state", "Pedido sem estoque reservado. Separe antes de enviar.");
      for (const r of active) await closeReservationInTx(tx, ctx, r.id, "consumida", `Envio do pedido ${formatOrderNumber(o.number)}`);
      Object.assign(patch, { shippedAt: new Date(), trackingCode: tracking ?? o.trackingCode });
      if (tracking) note = [note, `Rastreio: ${tracking}.`].filter(Boolean).join(" ");
    }
    if (to === "entregue") patch.deliveredAt = new Date();
    const [order] = await tx.update(orders).set(patch).where(eq(orders.id, o.id)).returning();
    await logEvent(tx, ctx, o.id, from, to, note);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.status", entityType: "order", entityId: o.id,
      data: { from, to }, ip: actor.ip });
    // pedido do site marcado como enviado aqui: o /pedidos do site recebe o envio e o rastreio (fila, ver site-outbox.ts)
    const toSite = to === "enviado" && order.channel === "site" && !!order.externalRef && !opts.fromSite;
    if (toSite) await enqueueSiteTx(tx, ctx, { externalRef: order.externalRef!, orderId: order.id, action: "enviado", payload: { rastreio: order.trackingCode ?? "" } });
    // veio do site (marcado no /pedidos): o site já avisou o cliente
    const notify = to === "enviado" && !!order.customerEmail && !opts.fromSite
      ? ((await tx.select({ n: shippingSettings.notifyCustomer }).from(shippingSettings))[0]?.n ?? false) : false;
    return { order, notify, toSite };
  });
  if (result.toSite) await flushSiteOutbox(actor, { ref: result.order.externalRef! });
  if (result.notify) await notifyShipped(actor, result.order);
  return result.order;
}

/**
 * Desfazer envio (09/12/2026): o pedido volta para "Pronto para envio" e o que saiu do estoque no envio volta
 * (as reservas voltam a valer, como estavam na separação). Pedido do site: o site volta para "pago" (fila).
 */
export async function undoShipment(actor: Actor, orderId: string, reason?: string) {
  const result = await runAs(actor, null, async (tx, ctx) => {
    assertAny(ctx, ["shipping.manage", "sales.manage"]);
    const o = await lockOrder(tx, orderId);
    if (o.status !== "enviado") throw new DomainError("invalid_state", "Só dá para desfazer o envio de pedido enviado (entregue não volta).");
    const label = `Desfazer envio do pedido ${formatOrderNumber(o.number)}`;
    const consumed = await tx.select().from(stockReservations)
      .where(and(eq(stockReservations.refType, REF_TYPE), eq(stockReservations.refId, o.id), eq(stockReservations.status, "consumida")));
    for (const r of consumed) {
      const [it] = await tx.select({ unit: items.unit }).from(items).where(eq(items.id, r.itemId));
      const bal = await applyBalance(tx, ctx.orgId, r.itemId, r.unitId, { onHand: r.qty, reserved: r.qty }, it.unit);
      await insertMovement(tx, ctx, { itemId: r.itemId, unitId: r.unitId, kind: "consumo_reserva", qty: r.qty, balanceAfter: bal.on_hand,
        reason: label, refType: r.refType, refId: r.refId });
      await tx.update(stockReservations).set({ status: "ativa", closedAt: null }).where(eq(stockReservations.id, r.id));
    }
    const [order] = await tx.update(orders).set({ status: "pronto", shippedAt: null, trackingCode: null }).where(eq(orders.id, o.id)).returning();
    const note = [reason?.trim() || null, o.trackingCode ? `Rastreio anterior: ${o.trackingCode}.` : null,
      consumed.length ? "Estoque do envio devolvido." : null].filter(Boolean).join(" ") || null;
    await logEvent(tx, ctx, o.id, "enviado", "pronto", `Envio desfeito. ${note ?? ""}`.trim());
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.unshipped", entityType: "order", entityId: o.id,
      data: { tracking: o.trackingCode, reservations: consumed.length }, ip: actor.ip });
    const toSite = order.channel === "site" && !!order.externalRef;
    if (toSite) await enqueueSiteTx(tx, ctx, { externalRef: order.externalRef!, orderId: order.id, action: "reabrir" });
    return { order, toSite };
  });
  if (result.toSite) await flushSiteOutbox(actor, { ref: result.order.externalRef! });
  return result.order;
}

/** Nota interna do pedido (qualquer situação). Pedido do site: a nota também vai ao /pedidos (plano B). */
export async function setOrderNote(actor: Actor, orderId: string, noteIn: string) {
  const note = noteIn.trim().slice(0, 300) || null;
  const result = await runAs(actor, "sales.manage", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    const [order] = await tx.update(orders).set({ notes: note }).where(eq(orders.id, o.id)).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.note", entityType: "order", entityId: o.id, data: {}, ip: actor.ip });
    const toSite = order.channel === "site" && !!order.externalRef;
    if (toSite) await enqueueSiteTx(tx, ctx, { externalRef: order.externalRef!, orderId: order.id, action: "nota", payload: { nota: note ?? "" } });
    return { order, toSite };
  });
  if (result.toSite) await flushSiteOutbox(actor, { ref: result.order.externalRef! });
  return result.order;
}

/** E-mail ao cliente: pedido enviado, com o rastreio. Falha de e-mail não desfaz o envio (fica registrada no pedido). */
async function notifyShipped(actor: Actor, o: typeof orders.$inferSelect) {
  const first = o.customerName.split(" ")[0];
  const n = formatOrderNumber(o.number);
  const track = o.trackingCode;
  const text = [
    `Olá, ${first}!`, "",
    `Seu pedido ${n} dos Guardiões da Palavra saiu para entrega.`,
    track ? `Código de rastreio: ${track}` : "Assim que o código de rastreio estiver disponível, enviamos para você.",
    track ? `Acompanhe aqui: ${LINKS.rastreio(track)}` : "", "",
    "Qualquer dúvida, é só responder este e-mail.", "",
    "Guardiões da Palavra",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  let note = `Cliente avisado por e-mail (${o.customerEmail}).`;
  try { await sendMail({ to: o.customerEmail!, subject: `Seu pedido ${n} foi enviado`, text }); }
  catch (e) { note = `Não consegui avisar o cliente por e-mail: ${e instanceof Error ? e.message.slice(0, 120) : "erro"}.`; }
  await runAs(actor, null, (tx, ctx) => logEvent(tx, ctx, o.id, "enviado", "enviado", note)).catch(() => undefined);
}

export async function cancelOrder(actor: Actor, orderId: string, reason: string) {
  const r = parseOrThrow(z.string().trim().min(3, "Explique o motivo do cancelamento.").max(300), reason);
  return runAs(actor, "sales.cancel", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    const from = o.status as OrderStatus;
    // enviado/entregue: só dá para cancelar o LANÇAMENTO se o estoque não foi baixado
    // (venda antiga, planilha do ML). Com baixa, é devolução (ainda não existe) para o estoque voltar certo.
    const shippedWithoutStock = (from === "enviado" || from === "entregue") && !(await tx.select({ id: stockReservations.id }).from(stockReservations)
      .where(and(eq(stockReservations.refType, REF_TYPE), eq(stockReservations.refId, o.id), eq(stockReservations.status, "consumida"))).limit(1)).length;
    if (o.modality === "consignacao") throw new DomainError("invalid_state", "Consignação se encerra no acerto: recolha o que sobrou e marque \"encerrar\".");
    if (!nextStatuses(from, o.kind).includes("cancelado") && !shippedWithoutStock) {
      throw new DomainError("invalid_state", from === "enviado" || from === "entregue"
        ? "Este pedido já baixou estoque no envio. Para desfazer, registre uma devolução (em breve) ou ajuste o estoque e me avise."
        : `Pedido ${STATUS_LABEL[from].toLowerCase()} não pode ser cancelado aqui.`);
    }
    await releaseAll(tx, ctx, o.id);
    const [order] = await tx.update(orders).set({ status: "cancelado", canceledAt: new Date(), cancelReason: r })
      .where(eq(orders.id, o.id)).returning();
    const note = o.paidAt ? `${r} Atenção: pedido já pago, faça o estorno no meio de pagamento.` : r;
    await logEvent(tx, ctx, o.id, from, "cancelado", note);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.canceled", entityType: "order", entityId: o.id,
      data: { from, reason: r }, ip: actor.ip });
    return order;
  });
}

export async function getOrder(actor: Actor, orderId: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new DomainError("not_found", "Pedido não encontrado.");
    const lines = await tx.select({ line: orderItems, sku: items.sku, kind: items.kind }).from(orderItems)
      .innerJoin(items, eq(items.id, orderItems.itemId)).where(eq(orderItems.orderId, orderId)).orderBy(asc(items.sku));
    const events = await tx.select({ e: orderEvents, actorName: users.name }).from(orderEvents)
      .leftJoin(users, eq(users.id, orderEvents.actorUserId)).where(eq(orderEvents.orderId, orderId)).orderBy(asc(orderEvents.id));
    const reservations = await tx.select({ r: stockReservations, sku: items.sku, name: items.name, unit: items.unit }).from(stockReservations)
      .innerJoin(items, eq(items.id, stockReservations.itemId))
      .where(and(eq(stockReservations.refType, REF_TYPE), eq(stockReservations.refId, orderId))).orderBy(asc(items.sku));
    const [unit] = await tx.select({ id: units.id, name: units.name }).from(units).where(eq(units.id, order.unitId));
    const lot = order.lotId ? (await tx.select().from(presaleLots).where(eq(presaleLots.id, order.lotId)))[0] : null;
    const [customer] = order.customerId ? await tx.select().from(customers).where(eq(customers.id, order.customerId)) : [];
    const [parent] = order.parentOrderId ? await tx.select({ id: orders.id, number: orders.number }).from(orders).where(eq(orders.id, order.parentOrderId)) : [];
    return { order, lines, events, reservations, unit, lot, customer: customer ?? null, parent: parent ?? null };
  });
}

export type OrderFilter = {
  status?: OrderStatus; kind?: "pre_venda" | "pronta_entrega";
  modality?: OrderModality;
  channel?: ChannelFilter;
  view?: "varejo" | "atacado";          // abas da lista: varejo = venda e cortesia; atacado e PDV = faturada e consignação
  customerId?: string;
  lotId?: string;                       // uuid do lote ou "sem" (pedidos fora de lote)
  q?: string;
  from?: string; to?: string;           // AAAA-MM-DD, inclusive, no fuso da empresa
  dateBy?: "pedido" | "pagamento";      // qual data o período olha (padrão: do pedido)
  paidMonth?: string;                   // atalho do painel (AAAA-MM) = período do mês pela data do pagamento
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Condições do filtro (todas menos a situação, que os contadores dos botões precisam ignorar). */
function orderWhere(f: OrderFilter, tz: string) {
  const where = [];
  let from = f.from && DAY.test(f.from) ? f.from : undefined;
  let to = f.to && DAY.test(f.to) ? f.to : undefined;
  let by = f.dateBy === "pagamento" ? "pagamento" : "pedido";
  if (f.paidMonth && /^\d{4}-\d{2}$/.test(f.paidMonth)) {
    const [y, m] = f.paidMonth.split("-").map(Number);
    from = `${f.paidMonth}-01`;
    to = `${f.paidMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
    by = "pagamento";
  }
  if (from || to) {
    const col = by === "pagamento" ? orders.paidAt : orders.createdAt;
    // pela data do pagamento: só os pagos, em qualquer situação de hoje, menos cancelado (o mesmo número do painel)
    if (by === "pagamento") where.push(sql`${orders.paidAt} is not null and ${orders.status} <> 'cancelado'`);
    if (from) where.push(sql`${col} >= (${from}::date)::timestamp at time zone ${tz}`);
    if (to) where.push(sql`${col} < (${addDays(to, 1)}::date)::timestamp at time zone ${tz}`);
  }
  if (f.kind) where.push(eq(orders.kind, f.kind));
  if (f.modality) where.push(eq(orders.modality, f.modality));
  if (f.view === "varejo") where.push(inArray(orders.modality, ["venda", "cortesia"]), sql`${orders.channel} not in ('revenda','ponto_venda','portal')`);
  if (f.view === "atacado") where.push(sql`(${orders.modality} in ('faturada','consignacao') or ${orders.channel} in ('revenda','ponto_venda','portal'))`);
  if (f.channel === "site_embaixador") where.push(eq(orders.channel, "site"), sql`${orders.partnerId} is not null`);
  else if (f.channel === "site") where.push(eq(orders.channel, "site"), isNull(orders.partnerId));
  else if (f.channel) where.push(eq(orders.channel, f.channel));
  if (f.customerId) where.push(eq(orders.customerId, f.customerId));
  if (f.lotId === "sem") where.push(isNull(orders.lotId));
  else if (f.lotId) where.push(eq(orders.lotId, f.lotId));
  const q = f.q?.trim();
  if (q) {
    const n = Number(q.replace(/^p0*/i, ""));
    where.push(or(ilike(orders.customerName, `%${q}%`), ilike(orders.customerEmail, `%${q}%`), ilike(orders.externalRef, `%${q}%`),
      sql`exists (select 1 from erp.customers c where c.id = ${orders.customerId} and c.trade_name ilike ${`%${q}%`})`,
      Number.isInteger(n) && n > 0 ? eq(orders.number, n) : undefined));
  }
  return where;
}

export async function listOrders(actor: Actor, f: OrderFilter = {}) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const where = orderWhere(f, ctx.timezone);
    if (f.status) where.push(eq(orders.status, f.status));
    return tx.select({
      order: orders,
      lotName: presaleLots.name,
      tradeName: sql<string | null>`(select c.trade_name from erp.customers c where c.id = orders.customer_id)`,
      itemsCount: sql<number>`(select coalesce(sum(qty), 0)::int from erp.order_items oi where oi.order_id = orders.id)`,
    }).from(orders).leftJoin(presaleLots, eq(presaleLots.id, orders.lotId))
      .where(where.length ? and(...where) : undefined).orderBy(desc(orders.number)).limit(500);
  });
}

/** Quantos pedidos em cada situação, com os MESMOS filtros da lista (menos a situação): o botão diz o que vai mostrar. */
export async function orderSummary(actor: Actor, f: OrderFilter = {}) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const where = orderWhere({ ...f, status: undefined }, ctx.timezone);
    return tx.select({
      status: orders.status, n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${orders.total}), 0)::text`,
    }).from(orders).where(where.length ? and(...where) : undefined).groupBy(orders.status);
  });
}

/**
 * Demanda de produção da pré-venda: pedidos pagos ainda não separados, abertos até os itens com estoque,
 * comparados ao saldo livre de todas as unidades.
 */
export async function productionDemand(actor: Actor, opts: { lotId?: string } = {}) {
  return runAs(actor, null, async (tx, ctx) => {
    assertAny(ctx, ["sales.read", "production.read"]);
    // pedidos pendentes e suas linhas numa consulta só (cada ida ao banco conta)
    const lines = await tx.select({ itemId: orderItems.itemId, qty: sql<number>`sum(${orderItems.qty})::int` })
      .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(eq(orders.kind, "pre_venda"), inArray(orders.status, ["pago", "em_producao"]), opts.lotId ? eq(orders.lotId, opts.lotId) : undefined))
      .groupBy(orderItems.itemId);
    if (!lines.length) return { orders: 0, rows: [] };
    const [[{ n: pendingCount }], needs] = await Promise.all([   // mesma conexão: o driver envia as duas juntas
      tx.select({ n: sql<number>`count(*)::int` }).from(orders)
        .where(and(eq(orders.kind, "pre_venda"), inArray(orders.status, ["pago", "em_producao"]), opts.lotId ? eq(orders.lotId, opts.lotId) : undefined)),
      expandToStock(tx, lines),
    ]);
    const ids = needs.map((n) => n.itemId);
    const info = await tx.select({ id: items.id, sku: items.sku, name: items.name, unit: items.unit, kind: items.kind,
      // livre só nas unidades próprias (consignado não atende pedido)
      free: sql<string>`coalesce((select sum(b.on_hand - b.reserved) from erp.stock_balances b join erp.units u on u.id = b.unit_id
        where b.item_id = items.id and u.kind <> 'consignacao'), 0)::text` })
      .from(items).where(inArray(items.id, ids));
    const rows = needs.map((n) => {
      const it = info.find((i) => i.id === n.itemId)!;
      const missing = Math.max(0, Number(n.qty) - Number(it.free));
      return { id: it.id, sku: it.sku, name: it.name, unit: it.unit, kind: it.kind, needed: n.qty, free: it.free, missing: missing.toFixed(3) };
    }).sort((a, b) => a.sku.localeCompare(b.sku));
    return { orders: pendingCount, rows };
  });
}

/** Opções para o formulário de pedido. */
export async function orderFormOptions(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const sellable = await tx.select({ id: items.id, sku: items.sku, name: items.name, price: items.price, kind: items.kind })
      .from(items).where(and(eq(items.sellable, true), isNull(items.archivedAt))).orderBy(asc(items.sku));
    const unitRows = await tx.select({ id: units.id, name: units.name }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.name));
    const lots = await listLotsTx(tx);
    const today = todayIn(ctx.timezone);
    const openLots = lots.filter((l) => !l.closedAt && (!l.closesOn || l.closesOn >= today) && (!l.opensOn || l.opensOn <= today) && l.paid < l.capacity);
    const tables = await ensurePriceTablesTx(tx, ctx.orgId);
    const priced = sellable.filter((i) => i.price !== null);
    const packs = await packsOf(tx, priced.map((i) => i.id));
    return { items: priced.map((i) => ({ ...i, packs: packs.get(i.id) ?? 0 })), units: unitRows, lots: openLots,
      tables: tables.map((t) => ({ id: t.id, name: t.name, mode: t.mode, tiers: t.tiers, isDefault: t.isDefault })) };
  });
}

// ---------------------------------------------------------------- lotes

async function listLotsTx(tx: Tx) {
  return tx.select({
    id: presaleLots.id, name: presaleLots.name, capacity: presaleLots.capacity, opensOn: presaleLots.opensOn,
    closesOn: presaleLots.closesOn, shipsOn: presaleLots.shipsOn, closedAt: presaleLots.closedAt, notes: presaleLots.notes,
    paid: sql<number>`(select count(*)::int from erp.orders o where o.lot_id = presale_lots.id and o.status in ('pago','em_producao','pronto','enviado','entregue'))`,
    open: sql<number>`(select count(*)::int from erp.orders o where o.lot_id = presale_lots.id and o.status = 'aberto')`,
  }).from(presaleLots).orderBy(desc(presaleLots.createdAt));
}

export async function listLots(actor: Actor) {
  return runAs(actor, "sales.read", (tx) => listLotsTx(tx));
}

const dateField = z.string().trim().nullish().transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida.");

export const lotSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome ao lote.").max(80),
  capacity: z.coerce.number().int("Número inteiro.").min(1, "Mínimo 1 pedido.").max(100000),
  opensOn: dateField,
  closesOn: dateField,
  shipsOn: dateField,
  notes: optText(500),
}).refine((l) => !l.opensOn || !l.closesOn || l.closesOn >= l.opensOn, { message: "O fim vem depois do início.", path: ["closesOn"] });

export async function createLot(actor: Actor, input: z.input<typeof lotSchema>) {
  const d = parseOrThrow(lotSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    let lot;
    try {
      [lot] = await tx.transaction((sp) => sp.insert(presaleLots).values({ orgId: ctx.orgId, ...d }).returning());
    } catch (e) { fromPg(e, "Já existe um lote com esse nome."); }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "lot.created", entityType: "presale_lot", entityId: lot.id,
      data: { name: d.name, capacity: d.capacity }, ip: actor.ip });
    return lot;
  });
}

export async function updateLot(actor: Actor, lotId: string, input: z.input<typeof lotSchema> & { closed?: boolean }) {
  const d = parseOrThrow(lotSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const lot = await lockOpenLot(tx, lotId);
    const n = await paidCount(tx, lotId);
    if (d.capacity < n) throw new DomainError("validation", `O lote já tem ${n} pedidos pagos; a capacidade não pode ser menor.`, { capacity: `Mínimo ${n}.` });
    const closedAt = input.closed === undefined ? lot.closedAt : input.closed ? (lot.closedAt ?? new Date()) : null;
    let updated;
    try {
      [updated] = await tx.transaction((sp) => sp.update(presaleLots).set({ ...d, closedAt }).where(eq(presaleLots.id, lotId)).returning());
    } catch (e) { fromPg(e, "Já existe um lote com esse nome."); }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "lot.updated", entityType: "presale_lot", entityId: lotId,
      data: { capacity: d.capacity, closed: !!closedAt }, ip: actor.ip });
    return updated;
  });
}

// ---------------------------------------------------------------- Portal do Lojista

export const portalOrderSchema = z.object({
  modality: z.enum(["pix", "faturado", "consignado"]),
  lines: z.array(z.object({ itemId: z.uuid(), qty: z.coerce.number().int().min(1).max(1000) })).min(1, "Escolha pelo menos um produto.").max(20),
  notes: z.string().trim().max(500).nullish().transform((v) => v || null),
  address: z.object({ cep: z.string().max(9).optional(), logradouro: z.string().max(120).optional(), numero: z.string().max(20).optional(),
    complemento: z.string().max(80).optional(), bairro: z.string().max(80).optional(), cidade: z.string().max(80).optional(), uf: z.string().max(2).optional() }).nullish(),
});

/**
 * Pedido feito pelo lojista no portal. Entra como "Aguardando confirmação" (status aberto, canal portal):
 * não separa estoque nem conta na meta. Preço sempre pela tabela do cliente, calculado aqui.
 * Pix = venda à vista; Faturado e Consignado só se o Daniel liberou no cliente.
 */
export async function createPortalOrderTx(tx: Tx, orgId: string, customerId: string, input: z.input<typeof portalOrderSchema>) {
  const d = parseOrThrow(portalOrderSchema, input);
  const [c] = await tx.select().from(customers).where(eq(customers.id, customerId));
  if (!c || c.archivedAt || !c.portalEnabled) throw new DomainError("forbidden", "Acesso ao portal desativado. Fale com a gente.");
  if (d.modality === "faturado" && !c.creditApproved) throw new DomainError("forbidden", "Faturado ainda não liberado para a sua loja: fale com a gente.");
  if (d.modality === "consignado" && !c.consignApproved) throw new DomainError("forbidden", "Consignado ainda não liberado para a sua loja: fale com a gente.");
  const its = await tx.select({ id: items.id, visible: items.portalVisible, kind: items.kind, cat: items.category }).from(items)
    .where(inArray(items.id, d.lines.map((l) => l.itemId)));
  for (const l of d.lines) {
    const it = its.find((x) => x.id === l.itemId);
    if (!it || !it.visible) throw new DomainError("validation", "Produto indisponível no portal.");
    if (it.cat === "PDV" && !c.portalPdv) throw new DomainError("validation", "Itens de PDV não liberados para a sua loja.");
  }
  const packs = await packsOf(tx, d.lines.map((l) => l.itemId));
  const totalPacks = d.lines.reduce((a, l) => a + (packs.get(l.itemId) ?? 0) * l.qty, 0);
  if (totalPacks < c.minOrderPacks) throw new DomainError("validation", `Pedido mínimo: ${c.minOrderPacks} pacotinhos (você escolheu ${totalPacks}).`);
  const [unit] = await tx.select({ id: units.id }).from(units).where(and(isNull(units.archivedAt), sql`${units.kind} <> 'consignacao'`)).orderBy(asc(units.createdAt)).limit(1);
  if (!unit) throw new DomainError("invalid_state", "Sem unidade de expedição configurada.");
  const modality = d.modality === "pix" ? "venda" : d.modality === "faturado" ? "faturada" : "consignacao";
  let priced: { itemId: string; description: string; qty: number; unitPrice: string; total: string; bonus: boolean; refPrice: string | null }[];
  let subtotal: Cents;
  let tableInfo: Record<string, unknown> | null = null;
  if (modality === "consignacao") {
    // consignado (08/12/2026): preço fixo do cliente, se houver; senão a primeira faixa da tabela dele (hoje R$ 25,90)
    let price = c.consignPrice ? parseMoney(c.consignPrice) : null;
    if (price === null) {
      const t = await tableFor(tx, orgId, c.priceTableId, c.id);
      const first = t?.mode === "faixas" ? [...t.tiers].sort((a, b) => a.minQty - b.minQty)[0] : null;
      price = first ? parseMoney(first.price) : null;
    }
    if (price === null) throw new DomainError("invalid_state", "Preço do consignado não definido para a sua loja: fale com a gente.");
    const names = await tx.select({ id: items.id, sku: items.sku, name: items.name }).from(items).where(inArray(items.id, d.lines.map((l) => l.itemId)));
    priced = d.lines.map((l) => {
      const p = names.find((n) => n.id === l.itemId)!;
      const unitP = price * BigInt(packs.get(l.itemId) ?? 1);
      return { itemId: l.itemId, description: `${p.sku} · ${p.name}`, qty: l.qty, unitPrice: toDecimalString(unitP), total: toDecimalString(unitP * BigInt(l.qty)), bonus: false, refPrice: null };
    });
    subtotal = priced.reduce((a, p) => a + parseMoney(p.total), 0n);
  } else {
    const table = await tableFor(tx, orgId, c.priceTableId, c.id);
    const r = await priceLines(tx, d.lines.map((l) => ({ ...l, unitPrice: null, bonus: false })), { table });
    priced = r.priced; subtotal = r.subtotal; tableInfo = r.tableInfo;
  }
  const number = await nextNumber(tx, orgId);
  const addr = d.address && Object.values(d.address).some(Boolean) ? d.address
    : { cep: c.cep ?? undefined, logradouro: c.street ?? undefined, numero: c.number ?? undefined, complemento: c.complement ?? undefined,
        bairro: c.district ?? undefined, cidade: c.city ?? undefined, uf: c.uf ?? undefined };
  const [order] = await tx.insert(orders).values({
    orgId, number, kind: "pronta_entrega", channel: "portal", modality, status: "aberto", unitId: unit.id, customerId: c.id, sellerId: c.sellerId,
    customerName: c.name, customerEmail: c.email, customerPhone: c.whatsapp ?? c.phone, customerDoc: c.doc, shippingAddress: addr,
    subtotal: toDecimalString(subtotal), discount: "0.00", shipping: "0.00", total: toDecimalString(subtotal), notes: d.notes,
    priceDetail: { origem: "portal", modalidade: modality, pagamento: d.modality, ...(tableInfo ? { tabelaPreco: tableInfo } : {}),
      ...(modality === "faturada" ? { prazoDias: c.paymentDays || 28 } : {}),
      ...(modality === "consignacao" ? { precoPacotinho: c.consignPrice, precoSugerido: c.suggestedPrice, prazoDias: c.paymentDays, acerto: c.settleRule } : {}),
      portal: { status: "aguardando", pacotinhos: totalPacks } },
  }).returning();
  await tx.insert(orderItems).values(priced.map((p) => ({ ...p, orgId, orderId: order.id })));
  await tx.insert(orderEvents).values({ orgId, orderId: order.id, fromStatus: null, toStatus: "aberto", note: "Pedido recebido pelo Portal do Lojista.", actorUserId: null });
  await audit(tx, { orgId, actorUserId: null, action: "order.portal_created", entityType: "order", entityId: order.id,
    data: { number, modality, total: toDecimalString(subtotal), packs: totalPacks } });
  return order;
}

/** Daniel confirma o pedido do portal. Faturado: vira pedido confirmado; Pix: aguarda o pagamento; Consignado: vira remessa. */
export async function confirmPortalOrder(actor: Actor, orderId: string, opts: { fromUnitId?: string | null } = {}) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const o = await lockOrder(tx, orderId);
    const pd = (o.priceDetail ?? {}) as { portal?: { status?: string } } & Record<string, unknown>;
    if (o.channel !== "portal" || o.status !== "aberto" || pd.portal?.status !== "aguardando") throw new DomainError("invalid_state", "Este pedido não está aguardando confirmação.");
    const portal = { ...(pd.portal ?? {}), status: "confirmado", confirmadoEm: new Date().toISOString() };
    if (o.modality === "faturada") {
      const [r] = await tx.update(orders).set({ status: "pago", priceDetail: { ...pd, portal } }).where(eq(orders.id, o.id)).returning();
      await logEvent(tx, ctx, o.id, "aberto", "pago", "Pedido confirmado. Fature quando emitir a nota.");
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.portal_confirmed", entityType: "order", entityId: o.id, data: {}, ip: actor.ip });
      return { order: r, consignmentId: null as string | null };
    }
    if (o.modality === "venda") {
      const [r] = await tx.update(orders).set({ priceDetail: { ...pd, portal } }).where(eq(orders.id, o.id)).returning();
      await logEvent(tx, ctx, o.id, "aberto", "aberto", "Pedido confirmado. Aguardando o Pix.");
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.portal_confirmed", entityType: "order", entityId: o.id, data: {}, ip: actor.ip });
      return { order: r, consignmentId: null as string | null };
    }
    throw new DomainError("validation", "Consignado: use \"Criar remessa\".");
  });
}
