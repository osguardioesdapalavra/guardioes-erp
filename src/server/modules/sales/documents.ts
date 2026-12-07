/**
 * Documentos do pedido (07/12/2026): pedido de venda, termo de consignação, romaneio de entrega e romaneio de acerto.
 *   - gerar: tira uma FOTO dos dados (emitente, cliente, itens, condições) e cria um link com token;
 *   - enviar: e-mail para o cliente (Resend) ou, sem provedor, devolve o link para WhatsApp/e-mail próprio;
 *   - o cliente abre o link sem login, lê e registra o aceite (nome, documento, data, IP, navegador).
 * A nota fiscal e o boleto continuam no emissor (Asaas); aqui é o combinado comercial assinado.
 */
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { inScope, type Tx } from "@/server/db/client";
import {
  companies, consignmentSettlementLines, consignmentSettlements, customers, items, orderDocuments, orderItems, orders,
  sellers, shippingSettings, stockBalances,
} from "@/server/db/schema";
import { todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow, type RequestMeta } from "@/server/modules/identity/identity";
import { appUrl, sendMail } from "@/server/modules/identity/mailer";
import { formatOrderNumber, SETTLE_RULES } from "./format";

export type DocKind = "pedido" | "termo" | "romaneio" | "acerto";
export const DOC_TITLE: Record<DocKind, string> = {
  pedido: "Pedido de venda", termo: "Termo de consignação", romaneio: "Romaneio de entrega", acerto: "Romaneio de acerto",
};
const REGIME: Record<string, string> = {
  simples_nacional: "Simples Nacional", mei: "MEI", lucro_presumido: "Lucro Presumido", lucro_real: "Lucro Real", nao_definido: "",
};

type Party = { name: string; tradeName?: string | null; doc?: string | null; ie?: string | null; regime?: string | null;
  email?: string | null; phone?: string | null; address?: string | null; contact?: string | null };
export type DocLine = { sku: string; name: string; qty: number; unitPrice?: string | null; total?: string | null;
  before?: number; counted?: number; returned?: number; sold?: number; restock?: number };
export type DocData = {
  kind: DocKind; title: string; number: string; issuedOn: string; emitter: Party; customer: Party; seller?: string | null;
  lines: DocLine[]; subtotal?: string; discount?: string; shipping?: string; total?: string;
  terms: { payment?: string | null; delivery?: string | null; freight?: string | null; validity?: string | null; notes?: string | null };
  consign?: { packPrice: string; suggested?: string | null; paymentDays: number; rule: string; settledOn?: string; due?: string | null; left?: number };
};

const money = (v: unknown) => Number(v ?? 0).toFixed(2);
const int = (v: unknown) => Math.round(Number(v ?? 0));
const addr = (a: { street?: string | null; number?: string | null; complement?: string | null; district?: string | null; city?: string | null; uf?: string | null; cep?: string | null }) =>
  [[a.street, a.number].filter(Boolean).join(", "), a.complement, a.district, [a.city, a.uf].filter(Boolean).join("/"), a.cep ? `CEP ${a.cep}` : null]
    .filter(Boolean).join(" · ") || null;

async function emitterTx(tx: Tx): Promise<Party> {
  const [c] = await tx.select().from(companies).where(isNull(companies.archivedAt)).orderBy(asc(companies.createdAt)).limit(1);
  const [s] = await tx.select({ sender: shippingSettings.sender }).from(shippingSettings).limit(1);
  const se = (s?.sender ?? {}) as { name?: string; phone?: string; email?: string; stateRegister?: string; cep?: string; logradouro?: string; numero?: string;
    complemento?: string; bairro?: string; cidade?: string; uf?: string };
  return {
    name: c?.legalName ?? se.name ?? "", tradeName: c?.tradeName ?? null, doc: c?.cnpj ?? null, ie: c?.stateReg ?? se.stateRegister ?? null,
    regime: c ? REGIME[c.taxRegime] || null : null, email: se.email ?? null, phone: se.phone ?? null,
    address: addr({ street: se.logradouro, number: se.numero, complement: se.complemento, district: se.bairro, city: se.cidade ?? c?.city, uf: se.uf ?? c?.uf, cep: se.cep }),
  };
}

export const pedidoTermsSchema = z.object({
  payment: z.string().trim().max(200).nullish(),
  delivery: z.string().trim().max(200).nullish(),
  freight: z.string().trim().max(120).nullish(),
  validity: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(1000).nullish(),
});

/** monta a foto do documento a partir do pedido (e do acerto, no romaneio de acerto) */
async function buildTx(tx: Tx, tz: string, orderId: string, kind: DocKind, settlementId: string | null, terms: z.infer<typeof pedidoTermsSchema>): Promise<DocData> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
  const consign = o.modality === "consignacao";
  if ((kind === "termo" || kind === "romaneio" || kind === "acerto") && !consign) throw new DomainError("validation", "Esse documento é do pedido consignado.");
  if (kind === "pedido" && consign) throw new DomainError("validation", "No consignado, use o termo e o romaneio.");
  const [c] = o.customerId ? await tx.select().from(customers).where(eq(customers.id, o.customerId)) : [];
  const [sel] = o.sellerId ? await tx.select({ name: sellers.name }).from(sellers).where(eq(sellers.id, o.sellerId)) : [];
  const sa = (o.shippingAddress ?? {}) as { cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string };
  const customer: Party = {
    name: c?.name ?? o.customerName, tradeName: c?.tradeName ?? null, doc: c?.doc ?? o.customerDoc, ie: c?.ie ?? (c?.ieStatus === "isento" ? "Isento" : null),
    email: c?.email ?? o.customerEmail, phone: c?.whatsapp ?? c?.phone ?? o.customerPhone, contact: c?.contactName ?? null,
    address: c ? addr(c) : addr({ street: sa.logradouro, number: sa.numero, complement: sa.complemento, district: sa.bairro, city: sa.cidade, uf: sa.uf, cep: sa.cep }),
  };
  const pd = (o.priceDetail ?? {}) as { precoPacotinho?: string; precoSugerido?: string | null; prazoDias?: number; acerto?: keyof typeof SETTLE_RULES };
  const rule = (pd.acerto ?? c?.settleRule ?? "mensal") as keyof typeof SETTLE_RULES;
  const base = {
    kind, title: DOC_TITLE[kind], number: formatOrderNumber(o.number), issuedOn: todayIn(tz), emitter: await emitterTx(tx), customer,
    seller: sel?.name ?? null, terms: {},
    consign: consign ? { packPrice: money(pd.precoPacotinho ?? c?.consignPrice), suggested: pd.precoSugerido ?? c?.suggestedPrice ?? null,
      paymentDays: Number(pd.prazoDias ?? c?.paymentDays ?? 0), rule: SETTLE_RULES[rule] ?? rule } : undefined,
  };

  if (kind === "pedido") {
    const ls = await tx.select({ l: orderItems, sku: items.sku, name: items.name }).from(orderItems).innerJoin(items, eq(items.id, orderItems.itemId))
      .where(eq(orderItems.orderId, o.id)).orderBy(asc(items.sku));
    return { ...base, lines: ls.map((x) => ({ sku: x.sku, name: x.name, qty: int(x.l.qty), unitPrice: money(x.l.unitPrice), total: money(x.l.total) })),
      subtotal: money(o.subtotal), discount: money(o.discount), shipping: money(o.shipping), total: money(o.total), terms };
  }
  if (kind === "romaneio") {
    // o que está com o cliente agora (depois da entrega/reposição)
    const st = await tx.select({ sku: items.sku, name: items.name, q: stockBalances.onHand }).from(stockBalances).innerJoin(items, eq(items.id, stockBalances.itemId))
      .where(and(eq(stockBalances.unitId, o.unitId), sql`${stockBalances.onHand} > 0`)).orderBy(asc(items.sku));
    const price = base.consign!.packPrice;
    const lines = st.map((x) => ({ sku: x.sku, name: x.name, qty: int(x.q), unitPrice: price, total: money(int(x.q) * Number(price)) }));
    return { ...base, lines, total: money(lines.reduce((a, l) => a + Number(l.total), 0)), terms: { notes: terms.notes ?? null } };
  }
  if (kind === "acerto") {
    const [s] = settlementId
      ? await tx.select().from(consignmentSettlements).where(and(eq(consignmentSettlements.id, settlementId), eq(consignmentSettlements.consignmentOrderId, o.id)))
      : await tx.select().from(consignmentSettlements).where(eq(consignmentSettlements.consignmentOrderId, o.id)).orderBy(desc(consignmentSettlements.settledOn), desc(consignmentSettlements.createdAt)).limit(1);
    if (!s) throw new DomainError("not_found", "Nenhum acerto feito ainda.");
    const ls = await tx.select({ l: consignmentSettlementLines, sku: items.sku, name: items.name }).from(consignmentSettlementLines)
      .innerJoin(items, eq(items.id, consignmentSettlementLines.itemId)).where(eq(consignmentSettlementLines.settlementId, s.id)).orderBy(asc(items.sku));
    const [sale] = s.orderId ? await tx.select({ due: orders.paymentDueOn, paid: orders.paidAt, method: orders.paymentMethod }).from(orders).where(eq(orders.id, s.orderId)) : [];
    const lines = ls.map((x) => ({ sku: x.sku, name: x.name, qty: int(x.l.soldQty), before: int(x.l.beforeQty), counted: int(x.l.countedQty),
      returned: int(x.l.returnedQty), sold: int(x.l.soldQty), restock: int(x.l.restockQty), unitPrice: money(x.l.unitPrice), total: money(x.l.total) }));
    return { ...base, lines, total: money(s.total), terms: { notes: s.notes, payment: sale?.paid ? `Pago no acerto${sale.method ? ` (${sale.method})` : ""}` : null },
      consign: { ...base.consign!, settledOn: s.settledOn, due: sale?.paid ? null : sale?.due ?? null,
        left: lines.reduce((a, l) => a + (l.counted ?? 0) - (l.returned ?? 0) + (l.restock ?? 0), 0) } };
  }
  // termo: condições do consignado
  return { ...base, lines: [], terms: { notes: terms.notes ?? null } };
}

/** condições padrão sugeridas na tela (o Daniel edita antes de gerar) */
export async function documentDefaults(actor: Actor, orderId: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const [o] = await tx.select({ customerId: orders.customerId, due: orders.paymentDueOn, createdAt: orders.createdAt, shipping: orders.shipping }).from(orders).where(eq(orders.id, orderId));
    const [c] = o?.customerId ? await tx.select({ days: customers.paymentDays }).from(customers).where(eq(customers.id, o.customerId)) : [];
    const days = c?.days || 28;
    return {
      payment: `Boleto bancário com vencimento em ${days} dias após a emissão da nota fiscal.`,
      delivery: "Até 10 dias úteis após a confirmação do pedido.",
      freight: Number(o?.shipping ?? 0) > 0 ? "Frete por conta do comprador (valor no pedido)." : "Entrega por conta do vendedor (CIF).",
      validity: "Condições válidas por 7 dias.",
    };
  });
}

const genSchema = z.object({
  kind: z.enum(["pedido", "termo", "romaneio", "acerto"]),
  settlementId: z.uuid().nullish(),
  terms: pedidoTermsSchema.default({}),
});

/** gera (ou gera de novo) o documento; o anterior do mesmo tipo fica marcado como substituído */
export async function generateDocument(actor: Actor, orderId: string, input: z.input<typeof genSchema>) {
  const d = parseOrThrow(genSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const data = await buildTx(tx, ctx.timezone, orderId, d.kind, d.settlementId ?? null, d.terms);
    const same = [eq(orderDocuments.orderId, orderId), eq(orderDocuments.kind, d.kind), isNull(orderDocuments.supersededAt)];
    if (d.kind === "acerto") same.push(d.settlementId ? eq(orderDocuments.settlementId, d.settlementId) : sql`true`);
    await tx.update(orderDocuments).set({ supersededAt: new Date() }).where(and(...same));
    const token = randomBytes(24).toString("base64url");
    const [doc] = await tx.insert(orderDocuments).values({ orgId: ctx.orgId, orderId, kind: d.kind, settlementId: d.settlementId ?? null, token,
      data: data as unknown as Record<string, unknown>, createdBy: ctx.userId }).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.document.generate", entityType: "order", entityId: orderId,
      data: { kind: d.kind, documentId: doc.id }, ip: actor.ip });
    return { id: doc.id, token, url: appUrl(`/d/${token}`) };
  });
}

export function mailConfigured() {
  return (process.env.MAIL_PROVIDER ?? "console") === "resend";
}

function mailText(data: DocData, url: string) {
  const first = (data.customer.contact || data.customer.name).split(" ")[0];
  const who = data.emitter.tradeName || data.emitter.name;
  const what = data.kind === "pedido" ? `o pedido de venda ${data.number}${data.total ? ` no valor de R$ ${data.total.replace(".", ",")}` : ""}`
    : data.kind === "termo" ? "o termo de consignação dos Guardiões da Palavra"
    : data.kind === "romaneio" ? `o romaneio com a mercadoria deixada em consignação (${data.lines.reduce((a, l) => a + l.qty, 0)} pacotes)`
    : `o romaneio do acerto de ${data.consign?.settledOn?.split("-").reverse().join("/")}`;
  return `Olá, ${first}!\n\nSegue ${what}.\n\nPara ver, baixar em PDF e confirmar que está de acordo, acesse:\n${url}\n\n` +
    `Qualquer dúvida, é só responder este e-mail${data.emitter.phone ? ` ou chamar no WhatsApp ${data.emitter.phone}` : ""}.\n\nObrigado pela parceria!\n${who}`;
}

/** envia por e-mail; sem provedor de e-mail configurado, devolve o texto pronto para enviar por conta própria */
export async function sendDocument(actor: Actor, documentId: string, input: { to?: string | null }) {
  const to = parseOrThrow(z.email("E-mail do cliente inválido.").max(160), (input.to ?? "").trim());
  const prep = await runAs(actor, "sales.manage", async (tx) => {
    const [doc] = await tx.select().from(orderDocuments).where(eq(orderDocuments.id, documentId));
    if (!doc) throw new DomainError("not_found", "Documento não encontrado.");
    return doc;
  });
  const data = prep.data as unknown as DocData;
  const url = appUrl(`/d/${prep.token}`);
  const subject = `${data.title} ${data.kind === "termo" ? "" : `${data.number} `}· ${data.emitter.tradeName || data.emitter.name}`.replace(/\s+/g, " ");
  const text = mailText(data, url);
  if (!mailConfigured()) return { sent: false as const, to, subject, text, url };
  await sendMail({ to, subject, text });
  await runAs(actor, "sales.manage", async (tx, ctx) => {
    await tx.update(orderDocuments).set({ sentTo: to, sentAt: new Date() }).where(eq(orderDocuments.id, documentId));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.document.send", entityType: "order", entityId: prep.orderId,
      data: { kind: prep.kind, to }, ip: actor.ip });
  });
  return { sent: true as const, to, subject, text, url };
}

/** marca como enviado por conta própria (WhatsApp/e-mail pessoal) */
export async function markDocumentSent(actor: Actor, documentId: string, to: string) {
  return runAs(actor, "sales.manage", async (tx) => {
    await tx.update(orderDocuments).set({ sentTo: to.slice(0, 160) || "WhatsApp", sentAt: new Date() }).where(eq(orderDocuments.id, documentId));
  });
}

export async function orderDocumentsList(actor: Actor, orderId: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.select({ id: orderDocuments.id, kind: orderDocuments.kind, token: orderDocuments.token, settlementId: orderDocuments.settlementId,
      sentTo: orderDocuments.sentTo, sentAt: orderDocuments.sentAt, viewedAt: orderDocuments.viewedAt, acceptedAt: orderDocuments.acceptedAt,
      acceptedName: orderDocuments.acceptedName, createdAt: orderDocuments.createdAt, data: orderDocuments.data })
      .from(orderDocuments).where(and(eq(orderDocuments.orderId, orderId), isNull(orderDocuments.supersededAt))).orderBy(desc(orderDocuments.createdAt));
    const settlements = await tx.select({ id: consignmentSettlements.id, settledOn: consignmentSettlements.settledOn, total: consignmentSettlements.total })
      .from(consignmentSettlements).where(eq(consignmentSettlements.consignmentOrderId, orderId)).orderBy(desc(consignmentSettlements.settledOn)).limit(12);
    return { docs: rows.map((r) => ({ ...r, url: appUrl(`/d/${r.token}`), title: (r.data as unknown as DocData).title })), settlements };
  });
}

export async function documentForStaff(actor: Actor, documentId: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const [doc] = await tx.select().from(orderDocuments).where(eq(orderDocuments.id, documentId));
    if (!doc) throw new DomainError("not_found", "Documento não encontrado.");
    return { ...doc, data: doc.data as unknown as DocData };
  });
}

// ------------------------------------------------------------------ link público (cliente, sem login)

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

async function orgOf(token: string) {
  if (!TOKEN.test(token)) return null;
  return inScope({}, async (tx) => {
    await tx.execute(sql`select set_config('app.doc_token', ${token}, true)`);
    const [r] = await tx.select({ org: orderDocuments.orgId }).from(orderDocuments).where(eq(orderDocuments.token, token));
    return r?.org ?? null;
  });
}

export async function publicDocument(token: string) {
  const orgId = await orgOf(token);
  if (!orgId) return null;
  return inScope({ orgId }, async (tx) => {
    const [doc] = await tx.select().from(orderDocuments).where(eq(orderDocuments.token, token));
    if (!doc) return null;
    if (!doc.viewedAt) await tx.update(orderDocuments).set({ viewedAt: new Date() }).where(eq(orderDocuments.id, doc.id));
    return { kind: doc.kind, data: doc.data as unknown as DocData, acceptedAt: doc.acceptedAt, acceptedName: doc.acceptedName, acceptedDoc: doc.acceptedDoc,
      superseded: !!doc.supersededAt, createdAt: doc.createdAt };
  });
}

const acceptSchema = z.object({
  name: z.string().trim().min(3, "Escreva seu nome completo.").max(120),
  doc: z.string().trim().max(40).nullish(),
  agree: z.literal(true, { error: "Marque que leu e está de acordo." }),
});

export async function acceptDocument(token: string, input: z.input<typeof acceptSchema>, meta: RequestMeta) {
  const d = parseOrThrow(acceptSchema, input);
  const orgId = await orgOf(token);
  if (!orgId) throw new DomainError("not_found", "Documento não encontrado.");
  return inScope({ orgId }, async (tx) => {
    const [doc] = await tx.update(orderDocuments).set({ acceptedAt: new Date(), acceptedName: d.name, acceptedDoc: d.doc || null,
      acceptedIp: meta.ip?.slice(0, 60) ?? null, acceptedUa: meta.userAgent?.slice(0, 300) ?? null })
      .where(and(eq(orderDocuments.token, token), isNull(orderDocuments.acceptedAt), isNull(orderDocuments.supersededAt))).returning();
    if (!doc) throw new DomainError("invalid_state", "Este documento já foi aceito ou foi substituído por uma versão mais nova.");
    await audit(tx, { orgId, actorUserId: null, action: "order.document.accept", entityType: "order", entityId: doc.orderId,
      data: { kind: doc.kind, name: d.name, doc: d.doc ?? null }, ip: meta.ip ?? null });
    return { acceptedAt: doc.acceptedAt };
  });
}

