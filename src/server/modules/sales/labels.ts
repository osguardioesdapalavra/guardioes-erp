/**
 * Etiquetas de envio pelo Melhor Envio (Correios, Jadlog, Loggi…), direto do pedido.
 *
 * Fluxo por pedido (Daniel escolhe o serviço na hora, 03/12):
 *   1. Destinatário (nome, CPF, telefone, endereço) e embalagem: a sugestão vem da quantidade de pacotes
 *      (1, 3 ou 6 pacotes → embalagem cadastrada), mas tudo é editável ("manual", ex.: caixa dos fundadores).
 *   2. Cotar → lista de serviços com preço e prazo.
 *   3. Comprar → carrinho → pagamento com o saldo da carteira → gerar → a etiqueta fica salva no pedido (shipments).
 *   4. Imprimir (um ou vários pedidos num PDF só, 10x15 para a térmica) e, se preciso, cancelar (o valor volta à carteira).
 * Seguro mínimo (insurance_value 0) nos Correios e envio com declaração de conteúdo (non_commercial), por decisão do Daniel.
 * Jadlog e outras transportadoras exigem o seguro igual ao valor declarado dos produtos (mínimo R$ 1,00).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { companies, orderItems, orders, shipments, shippingSettings, type SenderInfo, type ShipBox, type ShipPackage, type ShippingAddress } from "@/server/db/schema";
import { isValidCnpj, isValidCpf, UFS } from "@/server/lib/documentos";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { meFetch } from "@/server/modules/integrations/melhorenvio";
import { formatOrderNumber } from "./format";
import { deliverOrders, pickOrders, shipOrders } from "./dispatch";
import { expandToStock } from "./orders";
import { shippingTx } from "./shipping";

/** Embalagens informadas pelo Daniel em 03/12 (peso = pacote pronto para envio). */
export const DEFAULT_BOXES: ShipBox[] = [
  { name: "1 pacote", maxPacks: 1, width: 12, length: 16, height: 5, weightG: 40 },
  { name: "3 pacotes", maxPacks: 3, width: 14, length: 19, height: 5, weightG: 80 },
  { name: "6 pacotes", maxPacks: 6, width: 18, length: 25, height: 5, weightG: 130 },
];

const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");
const txt = (max: number, label = "Campo") => z.string(`${label}: preencha.`).trim().max(max, `${label}: no máximo ${max} letras.`);

/** Vendas de marketplace: a etiqueta sai pelo próprio canal (Mercado Envios etc.), não pelo Melhor Envio. */
export const MARKETPLACE_CHANNELS = ["mercado_livre", "amazon", "shopee", "tiktok"] as const;
const CHANNEL_NAME: Record<string, string> = { mercado_livre: "Mercado Livre", amazon: "Amazon", shopee: "Shopee", tiktok: "TikTok Shop" };
export const channelName = (c: string) => CHANNEL_NAME[c] ?? c;

const UF_BY_NAME: Record<string, string> = { acre: "AC", alagoas: "AL", "amapá": "AP", amazonas: "AM", bahia: "BA", "ceará": "CE", "distrito federal": "DF",
  "espírito santo": "ES", "goiás": "GO", "maranhão": "MA", "mato grosso": "MT", "mato grosso do sul": "MS", "minas gerais": "MG", "pará": "PA", "paraíba": "PB",
  "paraná": "PR", pernambuco: "PE", "piauí": "PI", "rio de janeiro": "RJ", "rio grande do norte": "RN", "rio grande do sul": "RS", "rondônia": "RO", roraima: "RR",
  "santa catarina": "SC", "são paulo": "SP", sergipe: "SE", tocantins: "TO" };

type Addr = { cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string };
/**
 * Endereço que veio "tudo na rua" (importação do Mercado Livre):
 * "Rua X 264 / Sala 2 Referencia: … - CEP 89251590 - Centro, Jaraguá do Sul, Santa Catarina" → rua, número, complemento, bairro, cidade, UF.
 * Se não reconhecer, devolve como veio.
 */
export function unpackAddress<T extends Addr>(a: T): T {
  if (!a?.logradouro || a.numero) return a;
  const m = a.logradouro.match(/^(.+?)\s+(\d+[A-Za-z]?|S\/?N)\b\s*(?:\/\s*(.*?))?\s*-?\s*CEP\s*(\d{5}-?\d{3})\s*-\s*(.+?),\s*([^,]+),\s*([^,]+)$/i);
  if (!m) return a;
  const [, rua, num, comp, cep, bairro, cidade, estado] = m;
  const complemento = (comp ?? "").replace(/\s*Refer[eê]ncia:.*$/i, "").replace(/[,\s]+$/, "").trim();
  const uf = estado.trim().length === 2 ? estado.trim().toUpperCase() : UF_BY_NAME[estado.trim().toLowerCase()] ?? a.uf;
  return { ...a, logradouro: rua.trim(), numero: num.toUpperCase(), complemento: complemento ? complemento.slice(0, 40) : undefined,
    bairro: bairro.trim(), cidade: cidade.trim(), uf, cep: a.cep || cep.replace("-", "") };
}

// ------------------------------------------------------------------ configuração (remetente e embalagens)

export const senderSchema = z.object({
  name: txt(60).min(2, "Nome do remetente."),
  document: z.string().transform(digits).refine((v) => (v.length === 14 ? isValidCnpj(v) : v.length === 11 && isValidCpf(v)), "CNPJ ou CPF inválido."),
  stateRegister: txt(20).optional().transform((v) => v || undefined),
  phone: z.string().transform(digits).refine((v) => v.length >= 10 && v.length <= 11, "Telefone com DDD."),
  email: z.email("E-mail inválido.").max(120),
  cep: z.string().transform(digits).refine((v) => v.length === 8, "CEP com 8 números."),
  logradouro: txt(80).min(2, "Rua."), numero: txt(10).min(1, "Número."), complemento: txt(40).optional().transform((v) => v || undefined),
  bairro: txt(60).min(2, "Bairro."), cidade: txt(60).min(2, "Cidade."), uf: z.enum(UFS as unknown as [string, ...string[]], "UF."),
});

const boxSchema = z.object({
  name: txt(30).min(1, "Nome da embalagem."),
  maxPacks: z.coerce.number().int().min(1).max(500),
  width: z.coerce.number().min(1).max(200), length: z.coerce.number().min(1).max(200), height: z.coerce.number().min(0.5).max(200),
  weightG: z.coerce.number().int().min(1).max(30000),
});
export const labelSettingsSchema = z.object({ sender: senderSchema, boxes: z.array(boxSchema).min(1).max(12), notifyCustomer: z.boolean().default(false) });

async function settingsTx(tx: Tx) {
  const [s] = await tx.select({ sender: shippingSettings.sender, boxes: shippingSettings.boxes, notifyCustomer: shippingSettings.notifyCustomer }).from(shippingSettings);
  let sender: SenderInfo = s?.sender ?? {};
  if (!sender.document) {   // primeira vez: o CNPJ e o nome da empresa cadastrada
    const [c] = await tx.select().from(companies).limit(1);
    if (c) sender = { ...sender, name: sender.name ?? c.tradeName ?? c.legalName, document: c.cnpj ?? undefined, stateRegister: sender.stateRegister ?? c.stateReg ?? undefined,
      cidade: sender.cidade ?? c.city ?? undefined, uf: sender.uf ?? c.uf ?? undefined };
  }
  const boxes = (s?.boxes?.length ? s.boxes : DEFAULT_BOXES).slice().sort((a, b) => a.maxPacks - b.maxPacks);
  return { sender, boxes, notifyCustomer: s?.notifyCustomer ?? false };
}

export async function getLabelSettings(actor: Actor) {
  return runAs(actor, "sales.read", (tx) => settingsTx(tx));
}

export async function saveLabelSettings(actor: Actor, input: z.input<typeof labelSettingsSchema>) {
  const d = parseOrThrow(labelSettingsSchema, input);
  return runAs(actor, "shipping.manage", async (tx, ctx) => {
    const sender: SenderInfo = { ...d.sender };
    await tx.insert(shippingSettings).values({ orgId: ctx.orgId, sender, boxes: d.boxes, notifyCustomer: d.notifyCustomer })
      .onConflictDoUpdate({ target: shippingSettings.orgId, set: { sender, boxes: d.boxes, notifyCustomer: d.notifyCustomer, updatedAt: new Date() } });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "shipping.label_settings", entityType: "shipping_settings", entityId: ctx.orgId,
      data: { remetente: sender.name, cep: sender.cep, avisaCliente: d.notifyCustomer, embalagens: d.boxes.map((b) => `${b.name}: ${b.length}×${b.width}×${b.height} cm, ${b.weightG} g`) }, ip: actor.ip });
  });
}

// ------------------------------------------------------------------ rascunho da etiqueta de um pedido

/** Quantos pacotes (itens com estoque, fora a embalagem de envio) o pedido leva. */
async function packsTx(tx: Tx, orgId: string, orderId: string) {
  const lines = await tx.select({ itemId: orderItems.itemId, qty: orderItems.qty }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const ship = await shippingTx(tx, orgId);
  const own = new Set([ship.envelopeItemId, ship.boxItemId].filter(Boolean));
  const need = await expandToStock(tx, lines);
  return need.filter((n) => !own.has(n.itemId)).reduce((a, n) => a + Math.ceil(Number(n.qty)), 0);
}

export function suggestBox(boxes: ShipBox[], packs: number): ShipBox | null {
  const sorted = boxes.slice().sort((a, b) => a.maxPacks - b.maxPacks);
  return sorted.find((b) => b.maxPacks >= packs) ?? null;
}

export async function labelDraft(actor: Actor, orderId: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
    const { sender, boxes } = await settingsTx(tx);
    const packs = await packsTx(tx, ctx.orgId, o.id);
    const list = await tx.select().from(shipments).where(eq(shipments.orderId, o.id)).orderBy(shipments.createdAt);
    return {
      order: { id: o.id, number: o.number, status: o.status, customerName: o.customerName, customerDoc: o.customerDoc, customerPhone: o.customerPhone,
        customerEmail: o.customerEmail, address: unpackAddress(o.shippingAddress), total: o.total, channel: o.channel },
      packs, boxes, suggested: suggestBox(boxes, packs), senderOk: senderSchema.safeParse(sender).success,
      active: list.find((s) => s.status === "gerada") ?? null, history: list,
    };
  });
}

// ------------------------------------------------------------------ cotação

export const recipientSchema = z.object({
  customerName: txt(80, "Nome de quem recebe").min(3, "Nome de quem recebe."),
  customerDoc: z.string().transform(digits).refine((v) => isValidCpf(v) || (v.length === 14 && isValidCnpj(v)), "CPF (ou CNPJ) de quem recebe, válido."),
  customerPhone: z.string().transform(digits).refine((v) => v.length === 0 || (v.length >= 10 && v.length <= 11), "Telefone com DDD.").transform((v) => v || null),
  cep: z.string().transform(digits).refine((v) => v.length === 8, "CEP com 8 números."),
  logradouro: txt(80, "Rua").min(2, "Rua."), numero: txt(10, "Número").min(1, "Número (ou S/N)."), complemento: txt(40, "Complemento").optional().transform((v) => v || undefined),
  bairro: txt(60, "Bairro").min(2, "Bairro."), cidade: txt(60, "Cidade").min(2, "Cidade."), uf: z.enum(UFS as unknown as [string, ...string[]], "UF."),
});
export const packageSchema = z.object({
  width: z.coerce.number().min(1, "Largura.").max(200), length: z.coerce.number().min(1, "Comprimento.").max(200),
  height: z.coerce.number().min(0.5, "Altura.").max(200), weightG: z.coerce.number().int().min(1, "Peso.").max(30000),
  box: txt(30).optional(),
});
export const quoteSchema = z.object({ orderId: z.uuid(), recipient: recipientSchema, pkg: packageSchema });

export type Quote = { id: number; carrier: string; service: string; price: number; days: number | null; error: string | null };
type MeQuote = { id: number; name?: string; price?: string | number; custom_price?: string | number; delivery_time?: number; custom_delivery_time?: number;
  error?: string; company?: { name?: string } };

const CORREIOS_IDS = [1, 2, 17];   // PAC, SEDEX, Mini Envios
/**
 * Seguro: Correios aceita o mínimo (0). As outras transportadoras (Jadlog e afins) exigem o valor declarado
 * igual ao dos produtos da declaração de conteúdo e de pelo menos R$ 1,00 (erro 422 do Melhor Envio).
 */
const insuranceFor = (serviceId: number, declared: number) => (CORREIOS_IDS.includes(serviceId) ? 0 : Math.max(1, Math.round(declared * 100) / 100));
const declaredOf = (lines: { qty: number | string; unitPrice: string | number }[]) => lines.reduce((a, l) => a + Number(l.qty) * Number(l.unitPrice), 0);
const SHIPPABLE = ["pago", "em_producao", "pronto"] as const;

/** Grava destinatário corrigido no pedido (com antes → depois na auditoria) e cota no Melhor Envio. */
export async function quoteLabel(actor: Actor, input: z.input<typeof quoteSchema>, fetcher: typeof fetch = fetch) {
  const d = parseOrThrow(quoteSchema, input);
  const from = await runAs(actor, "shipping.manage", async (tx, ctx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).for("update");
    if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
    if (!(SHIPPABLE as readonly string[]).includes(o.status)) throw new DomainError("invalid_state", "Etiqueta só para pedido pago e ainda não enviado.");
    const { sender } = await settingsTx(tx);
    const s = senderSchema.safeParse(sender);
    if (!s.success) throw new DomainError("invalid_state", "Complete o remetente em Configurações › Expedição (endereço de onde sai o pacote).");
    await saveRecipientTx(tx, ctx.orgId, ctx.userId, actor.ip ?? null, o, d.recipient);
    const lines = await tx.select({ qty: orderItems.qty, unitPrice: orderItems.unitPrice }).from(orderItems).where(eq(orderItems.orderId, o.id));
    return { cep: s.data.cep, declared: declaredOf(lines) };
  });
  const body = {
    from: { postal_code: from.cep }, to: { postal_code: d.recipient.cep },
    package: { width: d.pkg.width, length: d.pkg.length, height: d.pkg.height, weight: d.pkg.weightG / 1000 },
    // cotação com o seguro que a etiqueta vai usar: valor declarado para as transportadoras (Jadlog…); Correios é cotado de novo com 0 abaixo
    options: { insurance_value: insuranceFor(0, from.declared), receipt: false, own_hand: false },
  };
  const calc = (b: object) => meFetch<MeQuote[]>(actor, "shipping.manage", "/api/v2/me/shipment/calculate", { method: "POST", body: JSON.stringify(b) }, fetcher)
    .then((x) => (Array.isArray(x) ? x : []));
  // transportadoras com o valor declarado; Correios sempre na comparação, com seguro mínimo (vem com preço ou com o motivo para não atender)
  const first = await calc(body);
  const r = first.filter((q) => !CORREIOS_IDS.includes(Number(q.id)));
  try { r.push(...(await calc({ ...body, options: { ...body.options, insurance_value: 0 }, services: CORREIOS_IDS.join(",") })).filter((q) => CORREIOS_IDS.includes(Number(q.id)))); }
  catch { r.push(...first.filter((q) => CORREIOS_IDS.includes(Number(q.id)))); }
  const quotes: Quote[] = r.map((q) => ({
    id: Number(q.id), carrier: q.company?.name ?? "—", service: q.name ?? "—",
    price: Number(q.custom_price ?? q.price ?? 0), days: q.custom_delivery_time ?? q.delivery_time ?? null, error: q.error ?? null,
  }));
  return quotes.sort((a, b) => (a.error ? 1 : 0) - (b.error ? 1 : 0) || a.price - b.price);
}

async function saveRecipientTx(tx: Tx, orgId: string, userId: string, ip: string | null, o: typeof orders.$inferSelect, r: z.output<typeof recipientSchema>) {
  const address: ShippingAddress = { cep: r.cep, logradouro: r.logradouro, numero: r.numero, complemento: r.complemento, bairro: r.bairro, cidade: r.cidade, uf: r.uf };
  const before = { nome: o.customerName, documento: o.customerDoc, telefone: o.customerPhone, endereco: o.shippingAddress };
  const after = { nome: r.customerName, documento: r.customerDoc, telefone: r.customerPhone, endereco: address };
  const changes: Record<string, { antes: unknown; depois: unknown }> = {};
  for (const k of Object.keys(after) as (keyof typeof after)[]) {
    const a = k === "endereco" ? JSON.stringify(Object.fromEntries(Object.entries(before.endereco ?? {}).filter(([, v]) => v))) : before[k];
    const b = k === "endereco" ? JSON.stringify(Object.fromEntries(Object.entries(address).filter(([, v]) => v))) : after[k];
    if ((a ?? null) !== (b ?? null)) changes[k] = { antes: k === "endereco" ? before.endereco : before[k], depois: after[k] };
  }
  if (!Object.keys(changes).length) return;
  await tx.update(orders).set({ customerName: r.customerName, customerDoc: r.customerDoc, customerPhone: r.customerPhone, shippingAddress: address, updatedAt: new Date() })
    .where(eq(orders.id, o.id));
  await audit(tx, { orgId, actorUserId: userId, action: "order.recipient_updated", entityType: "order", entityId: o.id,
    data: { number: o.number, motivo: "conferido na etiqueta", mudancas: changes }, ip });
}

// ------------------------------------------------------------------ compra

export const buySchema = z.object({ orderId: z.uuid(), serviceId: z.coerce.number().int().min(1), carrier: txt(60).optional(), service: txt(60).optional(), price: z.coerce.number().min(0).optional(), pkg: packageSchema });

type MeCartItem = { id: string; protocol?: string; price?: string | number; delivery_max?: number; service_id?: number };
type MeOrder = { id: string; protocol?: string; tracking?: string | null; self_tracking?: string | null; status?: string };

export async function buyLabel(actor: Actor, input: z.input<typeof buySchema>, fetcher: typeof fetch = fetch) {
  const d = parseOrThrow(buySchema, input);
  // dados do pedido e do remetente (sem segurar transação durante as chamadas externas)
  const ctxData = await runAs(actor, "shipping.manage", async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId));
    if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
    if (!(SHIPPABLE as readonly string[]).includes(o.status)) throw new DomainError("invalid_state", "Etiqueta só para pedido pago e ainda não enviado.");
    const [act] = await tx.select({ id: shipments.id }).from(shipments).where(and(eq(shipments.orderId, o.id), eq(shipments.status, "gerada")));
    if (act) throw new DomainError("invalid_state", "Este pedido já tem etiqueta. Cancele a atual para comprar outra.");
    const r = recipientSchema.safeParse({ customerName: o.customerName, customerDoc: o.customerDoc ?? "", customerPhone: o.customerPhone ?? "",
      ...o.shippingAddress, cep: o.shippingAddress.cep ?? "" });
    if (!r.success) throw new DomainError("validation", `Confira o destinatário: ${r.error.issues[0]?.message ?? "dados incompletos"}`);
    const s = senderSchema.safeParse((await settingsTx(tx)).sender);
    if (!s.success) throw new DomainError("invalid_state", "Complete o remetente em Configurações › Expedição.");
    const lines = await tx.select({ description: orderItems.description, qty: orderItems.qty, unitPrice: orderItems.unitPrice }).from(orderItems).where(eq(orderItems.orderId, o.id));
    return { o, to: r.data, from: s.data, lines };
  });
  const { o, to, from, lines } = ctxData;
  const cnpj = from.document.length === 14;
  const cart = {
    service: d.serviceId,
    from: { name: from.name, phone: from.phone, email: from.email, ...(cnpj ? { company_document: from.document, ...(from.stateRegister ? { state_register: from.stateRegister } : {}) } : { document: from.document }),
      address: from.logradouro, number: from.numero, complement: from.complemento ?? "", district: from.bairro, city: from.cidade, state_abbr: from.uf, country_id: "BR", postal_code: from.cep },
    to: { name: to.customerName, phone: to.customerPhone ?? "", email: o.customerEmail ?? "", ...(to.customerDoc.length === 14 ? { company_document: to.customerDoc } : { document: to.customerDoc }),
      address: to.logradouro, number: to.numero, complement: to.complemento ?? "", district: to.bairro, city: to.cidade, state_abbr: to.uf, country_id: "BR", postal_code: to.cep },
    products: lines.map((l) => ({ name: l.description.slice(0, 60), quantity: l.qty, unitary_value: Number(l.unitPrice) })),
    volumes: [{ width: d.pkg.width, length: d.pkg.length, height: d.pkg.height, weight: d.pkg.weightG / 1000 }],
    options: { insurance_value: insuranceFor(d.serviceId, declaredOf(lines)), receipt: false, own_hand: false, reverse: false, non_commercial: true, platform: "ERP Guardiões",
      tags: [{ tag: formatOrderNumber(o.number), url: null }] },
  };
  const item = await meFetch<MeCartItem>(actor, "shipping.manage", "/api/v2/me/cart", { method: "POST", body: JSON.stringify(cart) }, fetcher);
  if (!item?.id) throw new DomainError("invalid_state", "O Melhor Envio não devolveu a etiqueta do carrinho.");
  try {
    await meFetch(actor, "shipping.manage", "/api/v2/me/shipment/checkout", { method: "POST", body: JSON.stringify({ orders: [item.id] }) }, fetcher);
  } catch (e) {
    // não pagou: tira do carrinho para não ficar pendurado
    await meFetch(actor, "shipping.manage", `/api/v2/me/cart/${encodeURIComponent(item.id)}`, { method: "DELETE" }, fetcher).catch(() => undefined);
    const msg = e instanceof Error ? e.message : "";
    throw new DomainError("invalid_state", /saldo|balance|insuficiente/i.test(msg) ? "Saldo insuficiente na carteira do Melhor Envio: coloque saldo e tente de novo." : msg || "Falha ao pagar a etiqueta.");
  }
  // paga: daqui para frente a etiqueta é guardada mesmo se gerar falhar (dá para gerar de novo ao imprimir)
  let tracking: string | null = null, generateError: string | null = null;
  try {
    await meFetch(actor, "shipping.manage", "/api/v2/me/shipment/generate", { method: "POST", body: JSON.stringify({ orders: [item.id] }) }, fetcher);
    const info = await meFetch<MeOrder>(actor, "shipping.manage", `/api/v2/me/orders/${encodeURIComponent(item.id)}`, { method: "GET" }, fetcher).catch(() => null);
    tracking = info?.tracking || info?.self_tracking || null;
  } catch (e) { generateError = e instanceof Error ? e.message : "falha ao gerar"; }
  const q = Number(item.price ?? d.price ?? 0);
  return runAs(actor, "shipping.manage", async (tx, ctx) => {
    const [sh] = await tx.insert(shipments).values({
      orgId: ctx.orgId, orderId: o.id, externalId: item.id, protocol: item.protocol ?? null, serviceId: d.serviceId,
      carrier: d.carrier ?? "Melhor Envio", service: d.service ?? `Serviço ${d.serviceId}`, price: q.toFixed(2), deliveryDays: item.delivery_max ?? null,
      package: d.pkg as ShipPackage, tracking, createdBy: ctx.userId,
    }).returning();
    if (tracking) await tx.update(orders).set({ trackingCode: tracking, updatedAt: new Date() }).where(eq(orders.id, o.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "shipment.bought", entityType: "order", entityId: o.id,
      data: { number: o.number, servico: sh.service, transportadora: sh.carrier, valor: sh.price, embalagem: d.pkg, rastreio: tracking, protocolo: item.protocol ?? null }, ip: actor.ip });
    return { shipment: sh, generateError };
  });
}

// ------------------------------------------------------------------ impressão e cancelamento

/** Um link com as etiquetas de vários pedidos (PDF 10x15 se a conta do Melhor Envio estiver configurada para térmica). */
export async function printLabels(actor: Actor, orderIds: string[], fetcher: typeof fetch = fetch) {
  const ids = z.array(z.uuid()).min(1).max(200).parse(orderIds);
  const list = await runAs(actor, "shipping.manage", (tx) => tx.select().from(shipments).where(and(inArray(shipments.orderId, ids), eq(shipments.status, "gerada"))));
  if (!list.length) throw new DomainError("invalid_state", "Nenhum desses pedidos tem etiqueta comprada.");
  const ext = list.map((s) => s.externalId);
  // gera de novo as que ainda não têm rastreio (se já estavam geradas, o Melhor Envio só responde que já está)
  const pending = list.filter((s) => !s.tracking).map((s) => s.externalId);
  if (pending.length) await meFetch(actor, "shipping.manage", "/api/v2/me/shipment/generate", { method: "POST", body: JSON.stringify({ orders: pending }) }, fetcher).catch(() => undefined);
  const r = await meFetch<{ url?: string }>(actor, "shipping.manage", "/api/v2/me/shipment/print", { method: "POST", body: JSON.stringify({ mode: "public", orders: ext }) }, fetcher);
  if (!r?.url) throw new DomainError("invalid_state", "O Melhor Envio não devolveu o link de impressão.");
  // aproveita para buscar rastreios que faltavam
  for (const s of list.filter((x) => !x.tracking)) {
    const info = await meFetch<MeOrder>(actor, "shipping.manage", `/api/v2/me/orders/${encodeURIComponent(s.externalId)}`, { method: "GET" }, fetcher).catch(() => null);
    const t = info?.tracking || info?.self_tracking;
    if (t) await runAs(actor, "shipping.manage", async (tx) => {
      await tx.update(shipments).set({ tracking: t }).where(eq(shipments.id, s.id));
      await tx.update(orders).set({ trackingCode: t, updatedAt: new Date() }).where(eq(orders.id, s.orderId));
    });
  }
  return { url: r.url, count: list.length };
}

export const cancelLabelSchema = z.object({ orderId: z.uuid(), reason: txt(200).min(3, "Diga o motivo.") });

export async function cancelLabel(actor: Actor, input: z.input<typeof cancelLabelSchema>, fetcher: typeof fetch = fetch) {
  const d = parseOrThrow(cancelLabelSchema, input);
  const sh = await runAs(actor, "shipping.manage", async (tx) =>
    (await tx.select().from(shipments).where(and(eq(shipments.orderId, d.orderId), eq(shipments.status, "gerada"))))[0]);
  if (!sh) throw new DomainError("invalid_state", "Este pedido não tem etiqueta ativa.");
  await meFetch(actor, "shipping.manage", "/api/v2/me/shipment/cancel", { method: "POST",
    body: JSON.stringify({ order: { id: sh.externalId, reason_id: "2", description: d.reason } }) }, fetcher);
  return runAs(actor, "shipping.manage", async (tx, ctx) => {
    await tx.update(shipments).set({ status: "cancelada", canceledAt: new Date(), cancelReason: d.reason }).where(eq(shipments.id, sh.id));
    const [o] = await tx.select({ number: orders.number, tracking: orders.trackingCode }).from(orders).where(eq(orders.id, d.orderId));
    if (o?.tracking && o.tracking === sh.tracking) await tx.update(orders).set({ trackingCode: null, updatedAt: new Date() }).where(eq(orders.id, d.orderId));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "shipment.canceled", entityType: "order", entityId: d.orderId,
      data: { number: o?.number, servico: sh.service, valor: sh.price, motivo: d.reason }, ip: actor.ip });
  });
}

/** Etiquetas ativas de vários pedidos (para a fila de Envios). */
export async function activeLabels(actor: Actor, orderIds: string[]) {
  if (!orderIds.length) return new Map<string, { service: string; carrier: string; price: string; tracking: string | null }>();
  const rows = await runAs(actor, "sales.read", (tx) => tx.select({ orderId: shipments.orderId, service: shipments.service, carrier: shipments.carrier,
    price: shipments.price, tracking: shipments.tracking }).from(shipments).where(and(inArray(shipments.orderId, orderIds), eq(shipments.status, "gerada"))));
  return new Map(rows.map((r) => [r.orderId, r]));
}

// ------------------------------------------------------------------ rastreio automático

type MeOrderStatus = MeOrder & { posted_at?: string | null; delivered_at?: string | null };
const POSTED = new Set(["posted", "delivered"]);

/**
 * Consulta no Melhor Envio as etiquetas ativas e anda com os pedidos sozinho:
 * postada → pedido separado vira "enviado" (baixa o estoque reservado); entregue → "entregue".
 * Cada etiqueta é consultada no máximo a cada `maxAgeMin` minutos (a tela de Envios chama ao abrir).
 */
export async function syncLabelStatuses(actor: Actor, fetcher: typeof fetch = fetch, opts: { maxAgeMin?: number; limit?: number } = {}) {
  const maxAge = new Date(Date.now() - (opts.maxAgeMin ?? 30) * 60_000);
  const list = await runAs(actor, "shipping.manage", (tx) => tx.select({ s: shipments, status: orders.status, number: orders.number })
    .from(shipments).innerJoin(orders, eq(orders.id, shipments.orderId))
    .where(and(eq(shipments.status, "gerada"), inArray(orders.status, ["pago", "em_producao", "pronto", "enviado"]),
      sql`(${shipments.syncedAt} is null or ${shipments.syncedAt} < ${maxAge.toISOString()}::timestamptz)`))
    .orderBy(shipments.syncedAt).limit(opts.limit ?? 40));
  const out = { checked: 0, shipped: [] as number[], delivered: [] as number[], notes: [] as string[] };
  const results: { row: (typeof list)[number]; info: MeOrderStatus | null }[] = [];
  for (let i = 0; i < list.length; i += 6) {   // de 6 em 6 para não estourar o limite da API
    const part = await Promise.all(list.slice(i, i + 6).map(async (row) => ({ row,
      info: await meFetch<MeOrderStatus>(actor, "shipping.manage", `/api/v2/me/orders/${encodeURIComponent(row.s.externalId)}`, { method: "GET" }, fetcher).catch(() => null) })));
    results.push(...part);
  }
  for (const { row, info } of results) {
    out.checked++;
    const tracking = info?.tracking || info?.self_tracking || row.s.tracking;
    const st = info?.status ?? row.s.meStatus;
    await runAs(actor, "shipping.manage", async (tx) => {
      await tx.update(shipments).set({ meStatus: st ?? null, tracking: tracking ?? null, syncedAt: new Date(),
        postedAt: info?.posted_at ? new Date(info.posted_at) : row.s.postedAt, deliveredAt: info?.delivered_at ? new Date(info.delivered_at) : row.s.deliveredAt })
        .where(eq(shipments.id, row.s.id));
      if (tracking && tracking !== row.s.tracking) await tx.update(orders).set({ trackingCode: tracking, updatedAt: new Date() }).where(eq(orders.id, row.s.orderId));
    });
    if (!st || !POSTED.has(st)) continue;
    let status = row.status;
    if (status === "pago" || status === "em_producao") {   // postou sem separar no sistema: separa agora (reserva o estoque) e segue
      const p = await pickOrders(actor, [row.s.orderId]);
      if (p.ok.length) status = "pronto";
      else out.notes.push(`${formatOrderNumber(row.number)} foi postado, mas não deu para separar: ${p.failed[0]?.reason ?? "confira o estoque"}`);
    }
    if (status === "pronto") {
      const r = await shipOrders(actor, [{ id: row.s.orderId, tracking: tracking ?? undefined }]);
      if (r.ok.length) { out.shipped.push(row.number); status = "enviado"; } else out.notes.push(`${formatOrderNumber(row.number)}: ${r.failed[0]?.reason ?? "não deu para marcar enviado"}`);
    }
    if (st === "delivered" && status === "enviado") {
      const r = await deliverOrders(actor, [row.s.orderId]);
      if (r.ok.length) out.delivered.push(row.number);
    }
  }
  return out;
}

// ------------------------------------------------------------------ etiquetas em lote (dia com muitos pedidos)

/** Pedidos separados sem etiqueta: destinatário conferido? embalagem sugerida? (a tela de lote cota todos de uma vez). */
export async function labelBatch(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const { boxes, sender } = await settingsTx(tx);
    const rows = await tx.select().from(orders).where(inArray(orders.status, ["pronto"])).orderBy(orders.paidAt, orders.number);
    const ids = rows.map((r) => r.id);
    const active = ids.length ? await tx.select({ orderId: shipments.orderId }).from(shipments).where(and(inArray(shipments.orderId, ids), eq(shipments.status, "gerada"))) : [];
    const has = new Set(active.map((a) => a.orderId));
    const out = [];
    const marketplace: { id: string; number: number; customerName: string; channel: string }[] = [];
    for (const o of rows.filter((r) => !has.has(r.id))) {
      if ((MARKETPLACE_CHANNELS as readonly string[]).includes(o.channel)) { marketplace.push({ id: o.id, number: o.number, customerName: o.customerName, channel: channelName(o.channel) }); continue; }
      const addr = unpackAddress(o.shippingAddress);
      const r = recipientSchema.safeParse({ customerName: o.customerName, customerDoc: o.customerDoc ?? "", customerPhone: o.customerPhone ?? "",
        ...addr, cep: addr.cep ?? "" });
      const packs = await packsTx(tx, ctx.orgId, o.id);
      const box = suggestBox(boxes, packs);
      out.push({ id: o.id, number: o.number, customerName: o.customerName, customerPhone: o.customerPhone, place: [addr.cidade, addr.uf].filter(Boolean).join("/"),
        packs, box, problem: !r.success ? r.error.issues[0]?.message ?? "Destinatário incompleto." : !box ? "Nenhuma embalagem cadastrada para essa quantidade: use a etiqueta do pedido (manual)." : null });
    }
    return { rows: out, marketplace, senderOk: senderSchema.safeParse(sender).success };
  });
}

/** Cota vários pedidos com o destinatário gravado e a embalagem sugerida. */
export async function quoteBatch(actor: Actor, orderIds: string[], fetcher: typeof fetch = fetch) {
  const ids = z.array(z.uuid()).min(1).max(60).parse(orderIds);
  const b = await labelBatch(actor);
  const res: Record<string, { quotes: Quote[]; error: string | null; pkg: z.input<typeof packageSchema> | null }> = {};
  const todo = b.rows.filter((r) => ids.includes(r.id));
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (r) => {
      if (r.problem || !r.box) { res[r.id] = { quotes: [], error: r.problem ?? "sem embalagem", pkg: null }; return; }
      const pkg = { width: r.box.width, length: r.box.length, height: r.box.height, weightG: r.box.weightG, box: r.box.name };
      try {
        const o0 = await runAs(actor, "sales.read", async (tx) => (await tx.select().from(orders).where(eq(orders.id, r.id)))[0]);
        const o = { ...o0, shippingAddress: unpackAddress(o0.shippingAddress) };
        const quotes = await quoteLabel(actor, { orderId: r.id, pkg, recipient: { customerName: o.customerName, customerDoc: o.customerDoc ?? "", customerPhone: o.customerPhone ?? "",
          cep: o.shippingAddress.cep ?? "", logradouro: o.shippingAddress.logradouro ?? "", numero: o.shippingAddress.numero ?? "", complemento: o.shippingAddress.complemento,
          bairro: o.shippingAddress.bairro ?? "", cidade: o.shippingAddress.cidade ?? "", uf: o.shippingAddress.uf ?? "" } }, fetcher);
        res[r.id] = { quotes, error: quotes.some((q) => !q.error) ? null : "Nenhum serviço disponível.", pkg };
      } catch (e) { res[r.id] = { quotes: [], error: e instanceof Error ? e.message : "falha na cotação", pkg }; }
    }));
  }
  return res;
}

export const buyBatchSchema = z.array(buySchema).min(1).max(60);

/** Compra várias etiquetas (uma por vez: se o saldo acabar no meio, as que já foram ficam) e devolve um link de impressão para todas. */
export async function buyBatch(actor: Actor, input: z.input<typeof buyBatchSchema>, fetcher: typeof fetch = fetch) {
  const items = parseOrThrow(buyBatchSchema, input);
  const ok: string[] = [], failed: { orderId: string; reason: string }[] = [];
  for (const it of items) {
    try { await buyLabel(actor, it, fetcher); ok.push(it.orderId); }
    catch (e) {
      failed.push({ orderId: it.orderId, reason: e instanceof Error ? e.message : "falha" });
      if (e instanceof Error && /saldo/i.test(e.message)) {   // sem saldo: nem tenta as próximas
        for (const rest of items.slice(items.indexOf(it) + 1)) failed.push({ orderId: rest.orderId, reason: "não comprada (saldo acabou)" });
        break;
      }
    }
  }
  let url: string | null = null, printError: string | null = null;
  if (ok.length) { try { url = (await printLabels(actor, ok, fetcher)).url; } catch (e) { printError = e instanceof Error ? e.message : "falha ao imprimir"; } }
  return { ok, failed, url, printError };
}

/** Saldo da carteira do Melhor Envio (para avisar antes de comprar em lote). */
export async function walletBalance(actor: Actor, fetcher: typeof fetch = fetch) {
  const b = await meFetch<{ balance?: number | string }>(actor, "sales.read", "/api/v2/me/balance", { method: "GET" }, fetcher);
  return b?.balance !== undefined ? Number(b.balance) : null;
}
