/**
 * Portal do Lojista: regras e dados ficam aqui no ERP; as telas ficam no site (/lojista), que chama /api/portal/[org]/*.
 *
 * - Pré-cadastro (público): CNPJ consultado na BrasilAPI, lojista completa o resto. Entra como "novo" em Comercial › Revendedores.
 * - O Daniel aprova: vira cliente (ou liga ao cliente que já existe pelo CNPJ), ganha acesso ao portal e recebe o link para criar a senha.
 * - Pix sempre liberado. Faturado e Consignado são crédito: só aparecem liberados depois que o Daniel marca no cadastro do cliente.
 * - Pedido do portal entra como "Aguardando confirmação" (não separa estoque); o Daniel confirma ou recusa.
 * - Login separado dos usuários do ERP: senha scrypt, sessão e links só como hash.
 */
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { inScope, type Tx } from "@/server/db/client";
import {
  authAttempts, businessSegments, customers, items, orderDocuments, orderEvents, orderItems, orders, portalSessions, portalTokens, portalUsers,
  resellerApplications,
} from "@/server/db/schema";
import { dummyVerify, hashPassword, hashToken, newToken, verifyPassword } from "@/server/lib/crypto";
import { isValidCnpj, normalizeCnpj } from "@/server/lib/documentos";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { assertCan, runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow, type RequestMeta } from "@/server/modules/identity/identity";
import { appUrl, sendMail } from "@/server/modules/identity/mailer";
import { emitterTx } from "@/server/modules/sales/documents";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { createPortalOrderTx, packsOf, portalOrderSchema } from "@/server/modules/sales/orders";
import { ensurePriceTablesTx } from "@/server/modules/sales/pricing";
import { brandHtml, brandText, type BrandMail } from "./mail";

export const PORTAL_COOKIE = "gp_lojista";
const SESSION_DAYS = 30;
const LINK_DAYS = { criar: 3, redefinir: 1 } as const;

/** endereço público do portal (no site). Os links de senha vão no #, que não aparece em log de servidor. */
export function portalUrl(hash = "") {
  const base = (process.env.PORTAL_URL ?? "http://localhost:8888/lojista").replace(/\/$/, "");
  return `${base}/${hash ? `#${hash}` : ""}`;
}

/** origens que podem chamar a API do portal (o site). Em desenvolvimento, localhost. */
export function portalOriginAllowed(origin: string | null) {
  if (!origin) return false;
  const list = (process.env.PORTAL_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length && process.env.NODE_ENV !== "production") return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return list.includes(origin);
}

export async function orgBySlug(slug: string) {
  if (!/^[a-z0-9-]{2,60}$/.test(slug)) return null;
  return inScope({}, async (tx) => {
    const r = await tx.execute(sql`select erp.org_id_by_slug(${slug}) as id`) as unknown as { id: string | null }[];
    return r[0]?.id ?? null;
  });
}

async function send(to: string | null | undefined, subject: string, m: BrandMail) {
  if (!to) return;
  try { await sendMail({ to, subject, text: brandText(m), html: brandHtml(m) }); }
  catch (e) { console.error("[portal] e-mail não enviado", subject, e); }
}

/** quem recebe os avisos do portal (novo cadastro, novo pedido) */
function notifyTo() { return process.env.PORTAL_NOTIFY_EMAIL || process.env.MAIL_REPLY_TO || null; }

/** nome da marca nos e-mails e no portal: sem "LTDA", "ME" etc. no fim */
export const brandName = (e: { tradeName?: string | null; name: string }) =>
  (e.tradeName || e.name).replace(/[\s,.-]+(LTDA|LTDA\.?\s*-?\s*ME|ME|EPP|EIRELI|S\/?A|SLU)\.?$/i, "").trim();
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? s;
const brl = (v: string | number) => `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtCnpj = (d: string) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

// ---------------------------------------------------------------- informações públicas e CNPJ

const DEFAULT_SEGMENTS: [string, string][] = [["Loja de brinquedos", "🧸"], ["Livraria / Livraria cristã", "📚"], ["Papelaria / Presentes", "🎁"],
  ["Farmácia / Drogaria", "💊"], ["Supermercado / Mercado", "🛒"], ["Rede varejista", "🏬"], ["Posto / Conveniência", "⛽"], ["Banca de revista", "📰"],
  ["Igreja / Ministério", "⛪"], ["Escola / Cantina", "🎒"], ["Artigos religiosos", "✝️"], ["Loja online / Marketplace", "💻"],
  ["Evento / Feira / Quiosque", "🎪"], ["Outro", "✨"]];

export async function publicInfo(orgId: string) {
  return inScope({ orgId }, async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(businessSegments);
    if (!n) await tx.insert(businessSegments).values(DEFAULT_SEGMENTS.map(([name, icon], i) => ({ orgId, name, icon, sort: i + 1 }))).onConflictDoNothing();
    const segs = await tx.select({ name: businessSegments.name, icon: businessSegments.icon }).from(businessSegments)
      .where(eq(businessSegments.active, true)).orderBy(asc(businessSegments.sort), asc(businessSegments.name));
    const e = await emitterTx(tx);
    return { segments: segs, company: { name: brandName(e), phone: e.phone, email: e.email } };
  });
}

export type CnpjInfo = { cnpj: string; legalName: string; tradeName: string | null; status: string | null; active: boolean;
  address: Record<string, string>; phone: string | null; email: string | null };

/** Consulta pública (BrasilAPI). Se cair ou demorar, o lojista preenche à mão: devolve null. */
export async function cnpjLookup(raw: string): Promise<CnpjInfo | null> {
  const cnpj = normalizeCnpj(raw);
  if (cnpj.length !== 14 || !isValidCnpj(cnpj)) throw new DomainError("validation", "CNPJ inválido. Confira os números.");
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
    if (r.status === 404) throw new DomainError("not_found", "Não encontramos esse CNPJ na Receita. Confira os números.");
    if (!r.ok) return null;
    const j = await r.json() as Record<string, unknown>;
    const s = (k: string) => (typeof j[k] === "string" && (j[k] as string).trim()) || (typeof j[k] === "number" ? String(j[k]) : "");
    const status = s("descricao_situacao_cadastral") || null;
    return {
      cnpj, legalName: s("razao_social"), tradeName: s("nome_fantasia") || null, status, active: !status || /ativa/i.test(status),
      address: { cep: s("cep").replace(/\D/g, ""), logradouro: [s("descricao_tipo_de_logradouro"), s("logradouro")].filter(Boolean).join(" "),
        numero: s("numero"), complemento: s("complemento"), bairro: s("bairro"), cidade: s("municipio"), uf: s("uf") },
      phone: s("ddd_telefone_1").replace(/\D/g, "") || null, email: s("email").toLowerCase() || null,
    };
  } catch (e) {
    if (e instanceof DomainError) throw e;
    return null;
  }
}

// ---------------------------------------------------------------- pré-cadastro

export type Registration = { status: "livre" | "ja_recebido" | "ja_tem_acesso" | "ja_cadastrado"; since?: string };

/**
 * Um CNPJ entra uma vez só: cadastro em análise, loja com acesso ao portal, cadastro já decidido (aprovado ou recusado)
 * ou cliente que já existe no ERP. Nesses casos o site não deixa cadastrar de novo e diz o que fazer.
 */
async function registrationTx(tx: Tx, cnpj: string): Promise<Registration> {
  const [hasAccess] = await tx.select({ id: portalUsers.id }).from(portalUsers).innerJoin(customers, eq(customers.id, portalUsers.customerId))
    .where(and(eq(customers.doc, cnpj), eq(customers.portalEnabled, true))).limit(1);
  if (hasAccess) return { status: "ja_tem_acesso" };
  const [app] = await tx.select({ status: resellerApplications.status, at: resellerApplications.createdAt }).from(resellerApplications)
    .where(eq(resellerApplications.cnpj, cnpj)).orderBy(desc(resellerApplications.createdAt)).limit(1);
  if (app && (app.status === "novo" || app.status === "em_analise")) return { status: "ja_recebido", since: app.at.toISOString() };
  if (app) return { status: "ja_cadastrado" };
  const [cust] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.doc, cnpj)).limit(1);
  if (cust) return { status: "ja_cadastrado" };
  return { status: "livre" };
}

/** O site pergunta logo no primeiro passo, para não deixar a loja preencher tudo à toa. */
export async function registrationStatus(orgId: string, raw: string): Promise<Registration> {
  const cnpj = normalizeCnpj(raw);
  if (cnpj.length !== 14 || !isValidCnpj(cnpj)) throw new DomainError("validation", "CNPJ inválido. Confira os números.");
  return inScope({ orgId }, (tx) => registrationTx(tx, cnpj));
}

const txt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const applicationSchema = z.object({
  cnpj: z.string().transform((v) => normalizeCnpj(v)).refine((v) => v.length === 14 && isValidCnpj(v), "CNPJ inválido."),
  legalName: z.string().trim().min(2, "Informe a razão social.").max(200),
  tradeName: txt(200),
  address: z.object({ cep: z.string().max(9).default(""), logradouro: z.string().max(120).default(""), numero: z.string().max(20).default(""),
    complemento: z.string().max(80).default(""), bairro: z.string().max(80).default(""), cidade: z.string().max(80).default(""),
    uf: z.string().max(2).default("") }).default({ cep: "", logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "" }),
  cnpjStatus: txt(60),
  segment: z.string().trim().min(2, "Escolha o tipo de negócio.").max(80),
  stores: z.enum(["1", "2-5", "6-20", "20+"], { message: "Quantas lojas?" }),
  cities: txt(500),
  contactName: z.string().trim().min(2, "Informe seu nome.").max(120),
  contactRole: txt(80),
  whatsapp: z.string().transform((v) => v.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "")).refine((v) => /^\d{10,11}$/.test(v), "WhatsApp com DDD, só números."),
  email: z.email("E-mail inválido.").max(160).transform((v) => v.trim().toLowerCase()),
  ie: txt(30),
  ieStatus: z.enum(["contribuinte", "isento", "nao_contribuinte"]).default("nao_contribuinte"),
  wants: z.array(z.enum(["pix", "faturado", "consignado", "pdv"])).max(4).default([]),
  volume: txt(40),
  heardFrom: txt(80),
  privacy: z.literal(true, { message: "É preciso aceitar a Política de Privacidade." }),
  marketingOptIn: z.boolean().default(false),
  website: z.string().max(0, "Campo inválido.").optional(),   // armadilha para robôs: fica escondido no formulário
});

export async function submitApplication(orgId: string, input: unknown, meta: RequestMeta, opts: { lookup?: boolean } = {}) {
  const d = parseOrThrow(applicationSchema, input);
  // confere de novo na Receita (o navegador pode mentir); se a consulta cair, segue com o que a loja informou
  if (opts.lookup !== false && process.env.NODE_ENV !== "test") {
    const info = await cnpjLookup(d.cnpj).catch(() => null);
    if (info && !info.active) throw new DomainError("validation", `Este CNPJ está ${info.status?.toLowerCase() ?? "inativo"} na Receita. Para revender, o CNPJ precisa estar ativo.`);
    if (info) d.cnpjStatus = info.status;
  }
  const out = await inScope({ orgId }, async (tx) => {
    if (meta.ip) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(resellerApplications)
        .where(and(eq(resellerApplications.ip, meta.ip), gt(resellerApplications.createdAt, sql`now() - interval '1 hour'`)));
      if (n >= 20) throw new DomainError("rate_limited", "Muitos cadastros deste endereço. Tente de novo mais tarde.");
    }
    const reg = await registrationTx(tx, d.cnpj);
    if (reg.status !== "livre") return { status: reg.status };
    const [a] = await tx.insert(resellerApplications).values({
      orgId, cnpj: d.cnpj, legalName: d.legalName, tradeName: d.tradeName, address: d.address, cnpjStatus: d.cnpjStatus, segment: d.segment,
      stores: d.stores, cities: d.cities, contactName: d.contactName, contactRole: d.contactRole, whatsapp: d.whatsapp, email: d.email,
      ie: d.ie, ieStatus: d.ieStatus, wants: d.wants, volume: d.volume, heardFrom: d.heardFrom, privacyAt: new Date(),
      marketingOptIn: d.marketingOptIn, ip: meta.ip ?? null,
    }).returning({ id: resellerApplications.id });
    await audit(tx, { orgId, actorUserId: null, action: "portal.application_created", entityType: "reseller_application", entityId: a.id,
      data: { cnpj: d.cnpj, segment: d.segment }, ip: meta.ip });
    return { status: "recebido" as const, id: a.id, emitter: await emitterTx(tx) };
  });
  if (out.status === "recebido") {
    const who = brandName(out.emitter);
    await send(d.email, `Recebemos seu cadastro · ${who}`, { who, subtitle: "Portal do Lojista", first: firstName(d.contactName), phone: out.emitter.phone,
      paragraphs: ["Recebemos o cadastro da sua loja para revender os Guardiões da Palavra. Obrigado pelo interesse!",
        "Vamos analisar e responder em até 2 dias úteis. Assim que for aprovado, você recebe por e-mail o link para criar sua senha e fazer pedidos pelo portal."],
      rows: [["Empresa", d.tradeName || d.legalName], ["CNPJ", fmtCnpj(d.cnpj)]] });
    await send(notifyTo(), `Novo revendedor: ${d.tradeName || d.legalName}`, { who, subtitle: "Portal do Lojista · novo cadastro", first: "Daniel", footer: "",
      paragraphs: [`${d.contactName} cadastrou a loja pelo site. Confira e aprove em Comercial › Revendedores.`],
      rows: [["Empresa", d.tradeName || d.legalName], ["CNPJ", fmtCnpj(d.cnpj)], ["Tipo", d.segment], ["Lojas", d.stores],
        ["Cidade", [d.address.cidade, d.address.uf].filter(Boolean).join("/")], ["WhatsApp", d.whatsapp], ["Quer", d.wants.join(", ") || "—"]],
      cta: { label: "Abrir no ERP", url: appUrl(`/app/comercial/revendedores/${out.id}`) } });
  }
  return { status: out.status };
}

// ---------------------------------------------------------------- ERP: revendedores

/** Todos os cadastros feitos pelo site (para juntar com os lojistas numa lista só). */
export async function allApplications(actor: Actor) {
  return runAs(actor, "crm.team", (tx) => tx.select().from(resellerApplications).orderBy(desc(resellerApplications.createdAt)).limit(500));
}

export async function listApplications(actor: Actor, status?: string | null) {
  return runAs(actor, "crm.team", async (tx) => {
    const where = status && ["novo", "em_analise", "aprovado", "recusado"].includes(status)
      ? eq(resellerApplications.status, status as "novo") : inArray(resellerApplications.status, ["novo", "em_analise"]);
    const rows = await tx.select().from(resellerApplications).where(where).orderBy(desc(resellerApplications.createdAt)).limit(200);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(resellerApplications).where(inArray(resellerApplications.status, ["novo", "em_analise"]));
    return { rows, pending: n };
  });
}

export async function pendingApplications(actor: Actor) {
  return runAs(actor, "crm.team", async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(resellerApplications).where(inArray(resellerApplications.status, ["novo", "em_analise"]));
    return n;
  });
}

export async function applicationDetail(actor: Actor, id: string) {
  return runAs(actor, "crm.team", async (tx) => {
    const [a] = await tx.select().from(resellerApplications).where(eq(resellerApplications.id, id));
    if (!a) throw new DomainError("not_found", "Cadastro não encontrado.");
    const [existing] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(eq(customers.doc, a.cnpj)).limit(1);
    const tables = await ensurePriceTablesTx(tx, actor.orgId);
    return { app: a, existing: existing ?? null, tables: tables.map((t) => ({ id: t.id, name: t.name, mode: t.mode, isDefault: t.isDefault })) };
  });
}

export const approveSchema = z.object({
  priceTableId: z.uuid().nullish(),
  creditApproved: z.boolean().default(false),
  consignApproved: z.boolean().default(false),
  minOrderPacks: z.coerce.number().int().min(0).max(100000).default(30),
  paymentDays: z.coerce.number().int().min(0).max(180).nullish(),
  note: txt(1000),
});

/** Tabela "por faixas" para o lojista quando nada foi escolhido (a Revenda). */
async function wholesaleTable(tx: Tx, orgId: string, wanted?: string | null) {
  const all = await ensurePriceTablesTx(tx, orgId);
  return all.find((t) => t.id === wanted) ?? all.find((t) => t.mode === "faixas") ?? all.find((t) => t.isDefault) ?? null;
}

async function issueLink(tx: Tx, orgId: string, userId: string, kind: "criar" | "redefinir") {
  // links anteriores continuam valendo até vencer (o mesmo acesso pode ir por e-mail e por WhatsApp); criar a senha usa todos
  const token = newToken();
  await tx.insert(portalTokens).values({ orgId, portalUserId: userId, kind, tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + LINK_DAYS[kind] * 86400_000) });
  return token;
}

async function welcomeMail(tx: Tx, to: string, name: string, token: string, opts: { credit: boolean; consign: boolean; min: number }) {
  const e = await emitterTx(tx);
  const who = brandName(e);
  const pay = ["Pix", ...(opts.credit ? ["Faturado (boleto)"] : []), ...(opts.consign ? ["Consignado"] : [])].join(", ");
  return { to, subject: "🎉 Parabéns! Sua loja foi aprovada", m: { who, subtitle: "Portal do Lojista", first: firstName(name), phone: e.phone,
    headline: "Parabéns, sua loja agora é Guardiã!",
    paragraphs: ["Que alegria ter a sua loja com a gente! O cadastro foi aprovado e o Portal do Lojista já está liberado.",
      "Crie sua senha pelo botão abaixo. Depois é só entrar, escolher os produtos e mandar o pedido: os preços já aparecem com a sua condição."],
    rows: [["Formas de pagamento", pay], ["Pedido mínimo", `${opts.min} pacotinhos`]] as [string, string][],
    cta: { label: "Criar minha senha", url: portalUrl(`senha=${token}`), note: "O link vale por 72 horas. Se expirar, use \"Esqueci a senha\" no portal." } } satisfies BrandMail };
}

export async function approveApplication(actor: Actor, id: string, input: z.input<typeof approveSchema>) {
  const d = parseOrThrow(approveSchema, input);
  const r = await runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [a] = await tx.select().from(resellerApplications).where(eq(resellerApplications.id, id)).for("update");
    if (!a) throw new DomainError("not_found", "Cadastro não encontrado.");
    if (a.status === "aprovado" || a.status === "recusado") throw new DomainError("invalid_state", "Este cadastro já foi decidido.");
    const table = await wholesaleTable(tx, ctx.orgId, d.priceTableId);
    const ad = a.address as Record<string, string>;
    const portal = { portalEnabled: true, creditApproved: d.creditApproved, consignApproved: d.consignApproved, minOrderPacks: d.minOrderPacks,
      ...(d.paymentDays != null ? { paymentDays: d.paymentDays } : {}) };
    let [c] = await tx.select().from(customers).where(eq(customers.doc, a.cnpj)).limit(1);
    if (c) {
      [c] = await tx.update(customers).set({ ...portal, archivedAt: null, priceTableId: c.priceTableId ?? table?.id ?? null,
        email: c.email ?? a.email, whatsapp: c.whatsapp ?? a.whatsapp, contactName: c.contactName ?? a.contactName }).where(eq(customers.id, c.id)).returning();
    } else {
      [c] = await tx.insert(customers).values({
        orgId: ctx.orgId, person: "pj", name: a.legalName, tradeName: a.tradeName, doc: a.cnpj, ie: a.ie, ieStatus: a.ieStatus, segment: a.segment,
        originChannel: "portal", contactName: a.contactName, whatsapp: a.whatsapp, email: a.email,
        cep: ad.cep || null, street: ad.logradouro || null, number: ad.numero || null, complement: ad.complemento || null, district: ad.bairro || null,
        city: ad.cidade || null, uf: ad.uf || null, priceTableId: table?.id ?? null, notes: d.note, ...portal,
      }).returning();
    }
    let [u] = await tx.select().from(portalUsers).where(eq(portalUsers.email, a.email)).limit(1);
    if (u && u.customerId !== c.id) throw new DomainError("conflict", `O e-mail ${a.email} já tem acesso ao portal por outro cliente.`);
    if (!u) [u] = await tx.insert(portalUsers).values({ orgId: ctx.orgId, customerId: c.id, email: a.email, name: a.contactName }).returning();
    else if (u.status !== "ativo") [u] = await tx.update(portalUsers).set({ status: "ativo" }).where(eq(portalUsers.id, u.id)).returning();
    const token = await issueLink(tx, ctx.orgId, u.id, "criar");
    await tx.update(resellerApplications).set({ status: "aprovado", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote: d.note, customerId: c.id })
      .where(eq(resellerApplications.id, a.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "portal.application_approved", entityType: "reseller_application", entityId: a.id,
      data: { customerId: c.id, credit: d.creditApproved, consign: d.consignApproved, minOrderPacks: d.minOrderPacks }, ip: actor.ip });
    return { customerId: c.id, mail: await welcomeMail(tx, a.email, a.contactName, token, { credit: d.creditApproved, consign: d.consignApproved, min: d.minOrderPacks }) };
  });
  await send(r.mail.to, r.mail.subject, r.mail.m);
  return { customerId: r.customerId };
}

export async function rejectApplication(actor: Actor, id: string, input: { note?: string | null; notify?: boolean; message?: string | null }) {
  const note = input.note?.trim().slice(0, 1000) || null;
  const r = await runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [a] = await tx.select().from(resellerApplications).where(eq(resellerApplications.id, id)).for("update");
    if (!a) throw new DomainError("not_found", "Cadastro não encontrado.");
    if (a.status === "aprovado" || a.status === "recusado") throw new DomainError("invalid_state", "Este cadastro já foi decidido.");
    await tx.update(resellerApplications).set({ status: "recusado", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote: note }).where(eq(resellerApplications.id, a.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "portal.application_rejected", entityType: "reseller_application", entityId: a.id, data: { note }, ip: actor.ip });
    return { a, e: await emitterTx(tx) };
  });
  if (input.notify !== false) {
    const who = brandName(r.e);
    const msg = input.message?.trim().slice(0, 800);
    await send(r.a.email, `Sobre o seu cadastro · ${who}`, { who, subtitle: "Portal do Lojista", first: firstName(r.a.contactName), phone: r.e.phone,
      paragraphs: ["Obrigado pelo interesse em revender os Guardiões da Palavra.",
        msg || "Neste momento não conseguimos aprovar o cadastro da sua loja no Portal do Lojista. Se quiser conversar sobre outras formas de parceria, é só responder este e-mail."],
      footer: "Um abraço," });
  }
}

export async function markInReview(actor: Actor, id: string) {
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    await tx.update(resellerApplications).set({ status: "em_analise" }).where(and(eq(resellerApplications.id, id), eq(resellerApplications.status, "novo")));
  });
}

// ---------------------------------------------------------------- ERP: portal no cadastro do cliente

export const customerPortalSchema = z.object({
  portalEnabled: z.boolean(),
  creditApproved: z.boolean(),
  consignApproved: z.boolean(),
  portalPdv: z.boolean().default(false),
  minOrderPacks: z.coerce.number().int().min(0).max(100000),
  creditLimit: z.union([z.string(), z.number()]).nullish().transform((v, c) => {
    if (v === null || v === undefined || String(v).trim() === "") return null;
    try { const x = parseMoney(v); if (x < 0n) throw new Error(); return toDecimalString(x); }
    catch { c.addIssue({ code: "custom", message: "Limite de crédito inválido." }); return z.NEVER; }
  }),
});

export async function customerPortal(actor: Actor, customerId: string) {
  return runAs(actor, "crm.team", async (tx) => {
    const users = await tx.select({ id: portalUsers.id, name: portalUsers.name, email: portalUsers.email, status: portalUsers.status,
      hasPassword: sql<boolean>`${portalUsers.passwordHash} is not null`, lastLoginAt: portalUsers.lastLoginAt })
      .from(portalUsers).where(eq(portalUsers.customerId, customerId)).orderBy(asc(portalUsers.createdAt));
    return { users };
  });
}

export async function saveCustomerPortal(actor: Actor, customerId: string, input: z.input<typeof customerPortalSchema>) {
  const d = parseOrThrow(customerPortalSchema, input);
  const r = await runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [before] = await tx.select().from(customers).where(eq(customers.id, customerId)).for("update");
    if (!before) throw new DomainError("not_found", "Cliente não encontrado.");
    if (d.portalEnabled && !before.doc) throw new DomainError("validation", "Para liberar o portal, o cliente precisa de CPF ou CNPJ no cadastro.");
    const table = d.portalEnabled && !before.priceTableId ? await wholesaleTable(tx, ctx.orgId) : null;
    await tx.update(customers).set({ ...d, ...(table ? { priceTableId: table.id } : {}) }).where(eq(customers.id, customerId));
    if (!d.portalEnabled) {   // portal desligado: derruba as sessões abertas
      await tx.update(portalSessions).set({ revokedAt: new Date() })
        .where(and(isNull(portalSessions.revokedAt), inArray(portalSessions.portalUserId,
          tx.select({ id: portalUsers.id }).from(portalUsers).where(eq(portalUsers.customerId, customerId)))));
    }
    const changed = Object.fromEntries(Object.entries(d).filter(([k, v]) => (before as Record<string, unknown>)[k] !== v));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "customer.portal_updated", entityType: "customer", entityId: customerId, data: changed, ip: actor.ip });
    // ligou o portal agora e ninguém tem acesso ainda: cria o acesso com o e-mail do cadastro e manda os dados por e-mail
    if (!d.portalEnabled || before.portalEnabled) return { invited: null as string | null, mail: null as Awaited<ReturnType<typeof welcomeMail>> | null };
    const [any] = await tx.select({ id: portalUsers.id }).from(portalUsers).where(eq(portalUsers.customerId, customerId)).limit(1);
    const email = before.email?.trim().toLowerCase();
    if (any || !email) return { invited: null, mail: null };
    const [taken] = await tx.select({ id: portalUsers.id }).from(portalUsers).where(eq(portalUsers.email, email)).limit(1);
    if (taken) return { invited: null, mail: null };
    const name = before.contactName || before.tradeName || before.name;
    const [u] = await tx.insert(portalUsers).values({ orgId: ctx.orgId, customerId, email, name: name.slice(0, 120) }).returning();
    const token = await issueLink(tx, ctx.orgId, u.id, "criar");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "portal.user_invited", entityType: "customer", entityId: customerId, data: { email, auto: true }, ip: actor.ip });
    return { invited: email, mail: await welcomeMail(tx, email, name, token, { credit: d.creditApproved, consign: d.consignApproved, min: d.minOrderPacks }) };
  });
  if (r.mail) await send(r.mail.to, r.mail.subject, r.mail.m);
  return { invited: r.invited };
}

/**
 * Mensagem pronta para mandar o acesso pelo WhatsApp do cliente. Quem ainda não criou a senha recebe um link novo
 * (vale 72 h; o do e-mail continua valendo). Quem já tem senha recebe só o endereço e como entrar.
 */
export async function portalWhatsapp(actor: Actor, customerId: string, portalUserId: string) {
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [c] = await tx.select().from(customers).where(eq(customers.id, customerId));
    const [u] = await tx.select().from(portalUsers).where(and(eq(portalUsers.id, portalUserId), eq(portalUsers.customerId, customerId)));
    if (!c || !u) throw new DomainError("not_found", "Acesso não encontrado.");
    if (!c.portalEnabled || u.status !== "ativo") throw new DomainError("invalid_state", "O acesso ao portal está desligado ou bloqueado para este cliente.");
    const phone = (c.whatsapp || c.phone || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
    if (phone.length < 10) throw new DomainError("validation", "Cadastre o WhatsApp do cliente (com DDD) para enviar por aqui.");
    const store = c.tradeName || c.name;
    const brand = brandName(await emitterTx(tx));
    const portal = portalUrl().replace(/\/$/, "");
    const lines = [`Olá, ${firstName(u.name)}! 🎉`, "", `A ${store} já tem acesso ao *Portal do Lojista* da ${brand}. Por lá você vê os preços da sua loja, faz pedidos e acompanha tudo.`, ""];
    if (!u.passwordHash) {
      const token = await issueLink(tx, ctx.orgId, u.id, "criar");
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "portal.link_whatsapp", entityType: "customer", entityId: c.id, data: { email: u.email }, ip: actor.ip });
      lines.push("1️⃣ Crie sua senha neste link (vale 72 horas):", portalUrl(`senha=${token}`), "", `2️⃣ Depois é só entrar em ${portal} com o CNPJ da loja ou o e-mail ${u.email}.`);
    } else {
      lines.push(`Entre em ${portal} com o CNPJ da loja ou o e-mail ${u.email} e a sua senha.`, "Se não lembrar a senha, toque em \"Esqueci a senha\".");
    }
    lines.push("", "Qualquer dúvida, é só me chamar por aqui!");
    return { phone: `55${phone}`, text: lines.join("\n") };
  });
}

export const portalUserSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome.").max(120),
  email: z.email("E-mail inválido.").max(160).transform((v) => v.trim().toLowerCase()),
});

/** cria o acesso (ou reenvia o link) e manda o e-mail para criar a senha */
export async function invitePortalUser(actor: Actor, customerId: string, input: z.input<typeof portalUserSchema>) {
  const d = parseOrThrow(portalUserSchema, input);
  const r = await runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [c] = await tx.select().from(customers).where(eq(customers.id, customerId));
    if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
    if (!c.portalEnabled) throw new DomainError("invalid_state", "Ligue o portal para este cliente antes de convidar.");
    let [u] = await tx.select().from(portalUsers).where(eq(portalUsers.email, d.email)).limit(1);
    if (u && u.customerId !== c.id) throw new DomainError("conflict", "Este e-mail já tem acesso ao portal por outro cliente.");
    if (!u) [u] = await tx.insert(portalUsers).values({ orgId: ctx.orgId, customerId: c.id, email: d.email, name: d.name }).returning();
    else [u] = await tx.update(portalUsers).set({ name: d.name, status: "ativo" }).where(eq(portalUsers.id, u.id)).returning();
    const kind = u.passwordHash ? "redefinir" : "criar";
    const token = await issueLink(tx, ctx.orgId, u.id, kind === "criar" ? "criar" : "redefinir");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "portal.user_invited", entityType: "customer", entityId: c.id, data: { email: d.email }, ip: actor.ip });
    return welcomeMail(tx, d.email, d.name, token, { credit: c.creditApproved, consign: c.consignApproved, min: c.minOrderPacks });
  });
  await send(r.to, r.subject, r.m);
  return { link: r.m.cta.url };
}

export async function setPortalUserStatus(actor: Actor, portalUserId: string, status: "ativo" | "bloqueado") {
  return runAs(actor, "crm.manage", async (tx, ctx) => {
    assertCan(ctx, "crm.team");   // portal e cadastros de lojista: escritório, não vendedor
    const [u] = await tx.update(portalUsers).set({ status }).where(eq(portalUsers.id, portalUserId)).returning();
    if (!u) throw new DomainError("not_found", "Acesso não encontrado.");
    if (status === "bloqueado") await tx.update(portalSessions).set({ revokedAt: new Date() }).where(and(eq(portalSessions.portalUserId, u.id), isNull(portalSessions.revokedAt)));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: `portal.user_${status === "ativo" ? "unblocked" : "blocked"}`, entityType: "customer", entityId: u.customerId,
      data: { email: u.email }, ip: actor.ip });
  });
}

// ---------------------------------------------------------------- login do lojista

const LIMIT_EMAIL = 8, LIMIT_IP = 100;   // por IP é folgado: atrás do proxy vários lojistas podem chegar com o mesmo endereço

async function openPortalSession(tx: Tx, orgId: string, userId: string, meta: RequestMeta) {
  const token = newToken();
  await tx.insert(portalSessions).values({ orgId, portalUserId: userId, tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000), ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
  await tx.update(portalUsers).set({ lastLoginAt: new Date() }).where(eq(portalUsers.id, userId));
  return { token, maxAge: SESSION_DAYS * 86400 };
}

export async function portalLogin(orgId: string, input: { email?: unknown; password?: unknown }, meta: RequestMeta) {
  const login = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  const cnpj = login.includes("@") ? null : normalizeCnpj(login);
  const email = login;
  const password = String(input.password ?? "").slice(0, 200);
  const key = `portal:${cnpj && cnpj.length === 14 ? cnpj : email}`;
  const r = await inScope({ orgId }, async (tx) => {
    const since = sql`now() - interval '15 minutes'`;
    const [{ n: byEmail }] = await tx.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
      .where(and(eq(authAttempts.email, key), eq(authAttempts.success, false), gt(authAttempts.at, since)));
    let blocked = byEmail >= LIMIT_EMAIL;
    if (!blocked && meta.ip) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
        .where(and(sql`${authAttempts.ip} = ${meta.ip}::inet`, eq(authAttempts.success, false), gt(authAttempts.at, since)));
      blocked = n >= LIMIT_IP;
    }
    if (blocked) return { error: new DomainError("rate_limited", "Muitas tentativas. Aguarde 15 minutos ou use \"Esqueci a senha\".") };
    // por CNPJ: o primeiro acesso da loja que já criou a senha
    const [u] = await tx.select({ u: portalUsers, enabled: customers.portalEnabled, archived: customers.archivedAt }).from(portalUsers)
      .innerJoin(customers, eq(customers.id, portalUsers.customerId))
      .where(cnpj && cnpj.length === 14 ? and(eq(customers.doc, cnpj), sql`${portalUsers.passwordHash} is not null`) : eq(portalUsers.email, email))
      .orderBy(asc(portalUsers.createdAt)).limit(1);
    const ok = u?.u.passwordHash ? await verifyPassword(password, u.u.passwordHash) : (await dummyVerify(password), false);
    await tx.insert(authAttempts).values({ email: key, ip: meta.ip ?? null, success: !!ok });
    if (!ok || !u) return { error: new DomainError("unauthenticated", "CNPJ/e-mail ou senha incorretos.") };
    if (u.u.status !== "ativo" || !u.enabled || u.archived) return { error: new DomainError("forbidden", "Seu acesso ao portal está pausado. Fale com a gente pelo WhatsApp.") };
    return { session: await openPortalSession(tx, orgId, u.u.id, meta) };
  });
  if ("error" in r) throw r.error;
  return r.session;
}

export async function portalLogout(orgId: string, token: string | undefined) {
  if (!token) return;
  await inScope({ orgId }, (tx) => tx.update(portalSessions).set({ revokedAt: new Date() }).where(eq(portalSessions.tokenHash, hashToken(token))));
}

export type PortalSession = { orgId: string; userId: string; customerId: string; name: string; email: string };

export async function resolvePortalSession(orgId: string, token: string | undefined): Promise<PortalSession | null> {
  if (!token || token.length > 100) return null;
  return inScope({ orgId }, async (tx) => {
    const [s] = await tx.select({ userId: portalUsers.id, customerId: portalUsers.customerId, name: portalUsers.name, email: portalUsers.email,
      status: portalUsers.status, enabled: customers.portalEnabled, archived: customers.archivedAt })
      .from(portalSessions).innerJoin(portalUsers, eq(portalUsers.id, portalSessions.portalUserId)).innerJoin(customers, eq(customers.id, portalUsers.customerId))
      .where(and(eq(portalSessions.tokenHash, hashToken(token)), isNull(portalSessions.revokedAt), gt(portalSessions.expiresAt, new Date()))).limit(1);
    if (!s || s.status !== "ativo" || !s.enabled || s.archived) return null;
    return { orgId, userId: s.userId, customerId: s.customerId, name: s.name, email: s.email };
  });
}

/** sempre responde "ok" (não revela se o e-mail existe) */
export async function portalForgot(orgId: string, input: { email?: unknown }, meta: RequestMeta) {
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 160);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new DomainError("validation", "Informe o e-mail cadastrado.");
  const r = await inScope({ orgId }, async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
      .where(and(eq(authAttempts.email, `portal-reset:${email}`), gt(authAttempts.at, sql`now() - interval '1 hour'`)));
    await tx.insert(authAttempts).values({ email: `portal-reset:${email}`, ip: meta.ip ?? null, success: false });
    if (n >= 3) return null;
    const [u] = await tx.select({ u: portalUsers, enabled: customers.portalEnabled }).from(portalUsers)
      .innerJoin(customers, eq(customers.id, portalUsers.customerId)).where(eq(portalUsers.email, email)).limit(1);
    if (!u || u.u.status !== "ativo" || !u.enabled) return null;
    const token = await issueLink(tx, orgId, u.u.id, u.u.passwordHash ? "redefinir" : "criar");
    const e = await emitterTx(tx);
    return { to: email, name: u.u.name, token, who: brandName(e), phone: e.phone };
  });
  if (r) {
    await send(r.to, `Nova senha do Portal do Lojista · ${r.who}`, { who: r.who, subtitle: "Portal do Lojista", first: firstName(r.name), phone: r.phone,
      paragraphs: ["Recebemos um pedido para criar uma nova senha do Portal do Lojista.", "Se não foi você, é só ignorar este e-mail: nada muda."],
      cta: { label: "Criar nova senha", url: portalUrl(`senha=${r.token}`), note: "O link vale por 24 horas e só pode ser usado uma vez." }, footer: "Um abraço," });
  }
  return { ok: true };
}

export async function portalSetPassword(orgId: string, input: { token?: unknown; password?: unknown }, meta: RequestMeta) {
  const token = String(input.token ?? "");
  const password = String(input.password ?? "");
  if (password.length < 8) throw new DomainError("validation", "A senha precisa de pelo menos 8 caracteres.");
  if (password.length > 200) throw new DomainError("validation", "Senha longa demais.");
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new DomainError("validation", "Link inválido. Peça um novo em \"Esqueci a senha\".");
  const hash = await hashPassword(password);
  return inScope({ orgId }, async (tx) => {
    const [t] = await tx.select().from(portalTokens).where(eq(portalTokens.tokenHash, hashToken(token))).for("update");
    if (!t || t.usedAt || t.expiresAt < new Date()) throw new DomainError("validation", "Este link expirou ou já foi usado. Peça um novo em \"Esqueci a senha\".");
    const [u] = await tx.select().from(portalUsers).where(eq(portalUsers.id, t.portalUserId));
    if (!u || u.status !== "ativo") throw new DomainError("forbidden", "Seu acesso ao portal está pausado. Fale com a gente pelo WhatsApp.");
    await tx.update(portalTokens).set({ usedAt: new Date() }).where(and(eq(portalTokens.portalUserId, u.id), isNull(portalTokens.usedAt)));
    await tx.update(portalUsers).set({ passwordHash: hash }).where(eq(portalUsers.id, u.id));
    await tx.update(portalSessions).set({ revokedAt: new Date() }).where(and(eq(portalSessions.portalUserId, u.id), isNull(portalSessions.revokedAt)));
    await audit(tx, { orgId, actorUserId: null, action: "portal.password_set", entityType: "customer", entityId: u.customerId, data: { email: u.email }, ip: meta.ip });
    return openPortalSession(tx, orgId, u.id, meta);
  });
}

// ---------------------------------------------------------------- área do lojista

/** como o lojista vê o andamento (linguagem simples) */
export function portalStage(o: { status: string; modality: string; priceDetail: unknown; invoiceNumber?: string | null }) {
  const pd = (o.priceDetail ?? {}) as { portal?: { status?: string } };
  if (o.status === "cancelado") return (pd.portal?.status === "convertido" ? { key: "convertido", label: "Confirmado: virou remessa" } : { key: "cancelado", label: "Cancelado" });
  if (o.status === "entregue") return { key: "entregue", label: "Entregue" };
  if (o.status === "enviado") return { key: "enviado", label: "A caminho" };
  if (o.status === "pronto") return { key: "separado", label: "Separado para envio" };
  if (o.status === "em_producao") return { key: "producao", label: "Em preparação" };
  if (o.status === "pago") return { key: "confirmado", label: o.modality === "faturada" ? (o.invoiceNumber ? "Faturado" : "Confirmado") : "Pagamento confirmado" };
  if (pd.portal?.status === "aguardando") return { key: "aguardando", label: "Aguardando confirmação" };
  if (o.modality === "venda") return { key: "pix", label: "Aguardando o Pix" };
  return { key: "confirmado", label: "Confirmado" };
}

export async function portalMe(s: PortalSession) {
  return inScope({ orgId: s.orgId }, async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, s.customerId));
    const e = await emitterTx(tx);
    const [co] = await tx.execute(sql`select pix_key from erp.companies where archived_at is null order by created_at limit 1`) as unknown as { pix_key: string | null }[];
    return {
      user: { name: s.name, email: s.email },
      store: { name: c.tradeName || c.name, legalName: c.name, doc: c.doc, city: c.city, uf: c.uf,
        address: { cep: c.cep, logradouro: c.street, numero: c.number, complemento: c.complement, bairro: c.district, cidade: c.city, uf: c.uf } },
      terms: { pix: true, faturado: c.creditApproved, consignado: c.consignApproved, pdv: c.portalPdv, minOrderPacks: c.minOrderPacks,
        paymentDays: c.paymentDays || 28 },
      company: { name: brandName(e), phone: e.phone, email: e.email, pixKey: co?.pix_key ?? null },
    };
  });
}

export async function portalCatalog(s: PortalSession) {
  return inScope({ orgId: s.orgId }, async (tx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, s.customerId));
    const all = await ensurePriceTablesTx(tx, s.orgId);
    const table = all.find((t) => t.id === c.priceTableId) ?? all.find((t) => t.isDefault) ?? null;
    const rows = await tx.select({ id: items.id, sku: items.sku, name: items.name, category: items.category, price: items.price,
      blurb: items.portalBlurb, suggested: items.suggestedRetail })
      .from(items).where(and(eq(items.portalVisible, true), eq(items.sellable, true), isNull(items.archivedAt))).orderBy(asc(items.name));
    const visible = rows.filter((r) => r.category !== "PDV" || c.portalPdv);
    const packs = await packsOf(tx, visible.map((r) => r.id));
    return {
      table: table ? { name: table.name, mode: table.mode, tiers: table.mode === "faixas" ? table.tiers : [] } : null,
      consignPackPrice: c.consignApproved
        ? (c.consignPrice ?? (table?.mode === "faixas" ? [...table.tiers].sort((a, b) => a.minQty - b.minQty)[0]?.price ?? null : null)) : null,
      minOrderPacks: c.minOrderPacks,
      items: visible.map((r) => ({ id: r.id, sku: r.sku, name: r.name, blurb: r.blurb, packs: packs.get(r.id) ?? 0, catalogPrice: r.price,
        suggestedRetail: r.suggested, pdv: r.category === "PDV" })),
    };
  });
}

export async function portalOrders(s: PortalSession) {
  return inScope({ orgId: s.orgId }, async (tx) => {
    const rows = await tx.select({ id: orders.id, number: orders.number, status: orders.status, modality: orders.modality, total: orders.total,
      createdAt: orders.createdAt, priceDetail: orders.priceDetail, invoiceNumber: orders.invoiceNumber, trackingCode: orders.trackingCode, paymentDueOn: orders.paymentDueOn })
      .from(orders).where(eq(orders.customerId, s.customerId)).orderBy(desc(orders.createdAt)).limit(100);
    return rows.map((o) => ({ id: o.id, number: formatOrderNumber(o.number), total: o.total, createdAt: o.createdAt, modality: o.modality,
      stage: portalStage(o), trackingCode: o.trackingCode, invoiceNumber: o.invoiceNumber, paymentDueOn: o.paymentDueOn }));
  });
}

export async function portalOrder(s: PortalSession, orderId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new DomainError("not_found", "Pedido não encontrado.");
  return inScope({ orgId: s.orgId }, async (tx) => {
    const [o] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, s.customerId)));
    if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
    const lines = await tx.select({ itemId: orderItems.itemId, description: orderItems.description, qty: orderItems.qty, unitPrice: orderItems.unitPrice, total: orderItems.total, bonus: orderItems.bonus })
      .from(orderItems).where(eq(orderItems.orderId, o.id));
    const events = await tx.select({ to: orderEvents.toStatus, at: orderEvents.at }).from(orderEvents).where(eq(orderEvents.orderId, o.id)).orderBy(asc(orderEvents.at));
    const docs = await tx.select({ kind: orderDocuments.kind, token: orderDocuments.token, createdAt: orderDocuments.createdAt, acceptedAt: orderDocuments.acceptedAt })
      .from(orderDocuments).where(and(eq(orderDocuments.orderId, o.id), isNull(orderDocuments.supersededAt), sql`${orderDocuments.sentAt} is not null`))
      .orderBy(desc(orderDocuments.createdAt));
    return {
      id: o.id, number: formatOrderNumber(o.number), stage: portalStage(o), modality: o.modality, createdAt: o.createdAt,
      subtotal: o.subtotal, discount: o.discount, shipping: o.shipping, total: o.total, notes: o.notes, trackingCode: o.trackingCode,
      invoiceNumber: o.invoiceNumber, paymentDueOn: o.paymentDueOn, canceledAt: o.canceledAt,
      lines: lines.map((l) => ({ ...l, description: l.description.replace(/^[A-Z0-9-]+ · /, "") })),
      timeline: events.map((e) => ({ status: e.to, at: e.at })),
      documents: docs.map((d) => ({ kind: d.kind, url: appUrl(`/d/${d.token}`), createdAt: d.createdAt, acceptedAt: d.acceptedAt })),
    };
  });
}

export async function portalCreateOrder(s: PortalSession, input: unknown) {
  const order = await inScope({ orgId: s.orgId }, (tx) => createPortalOrderTx(tx, s.orgId, s.customerId, input as z.input<typeof portalOrderSchema>));
  const info = await inScope({ orgId: s.orgId }, async (tx) => {
    const lines = await tx.select({ description: orderItems.description, qty: orderItems.qty }).from(orderItems).where(eq(orderItems.orderId, order.id));
    const [c] = await tx.select({ name: customers.name, tradeName: customers.tradeName }).from(customers).where(eq(customers.id, s.customerId));
    return { lines, store: c.tradeName || c.name, e: await emitterTx(tx) };
  });
  const n = formatOrderNumber(order.number);
  const who = brandName(info.e);
  const pay = order.modality === "venda" ? "Pix" : order.modality === "faturada" ? "Faturado (boleto)" : "Consignado";
  const itemsTxt = info.lines.map((l) => `${l.qty} × ${l.description.replace(/^[A-Z0-9-]+ · /, "")}`).join(", ");
  await send(s.email, `Recebemos o pedido ${n} · ${who}`, { who, subtitle: `Pedido ${n}`, first: firstName(s.name), phone: info.e.phone,
    paragraphs: ["Recebemos o seu pedido pelo Portal do Lojista. Vamos conferir e confirmar em breve.",
      order.modality === "venda" ? "Assim que confirmarmos, enviamos os dados para o Pix." : "Assim que confirmarmos, você recebe o pedido de venda para conferir."],
    rows: [["Pedido", n], ["Itens", itemsTxt], ["Total", brl(order.total)], ["Pagamento", pay]],
    cta: { label: "Acompanhar no portal", url: portalUrl() } });
  await send(notifyTo(), `Pedido do portal ${n}: ${info.store}`, { who, subtitle: "Portal do Lojista · novo pedido", first: "Daniel", footer: "",
    paragraphs: [`${info.store} fez um pedido pelo portal. Confira e confirme em Pedidos.`],
    rows: [["Pedido", n], ["Itens", itemsTxt], ["Total", brl(order.total)], ["Pagamento", pay]],
    cta: { label: "Abrir o pedido", url: appUrl(`/app/pedidos/${order.id}`) } });
  return { id: order.id, number: n };
}

// ---------------------------------------------------------------- ERP: confirmar pedido do portal

/**
 * Confirma o pedido que o lojista fez no portal.
 * - Pix: segue aberto aguardando o pagamento; o lojista recebe a chave Pix e o valor.
 * - Faturado: vira pedido confirmado (separa estoque em "Separar para envio") e o pedido de venda vai por e-mail.
 * - Consignado: vira remessa (ou reposição do consignado aberto) saindo da unidade escolhida; o pedido do portal fica como "virou remessa".
 */
export async function confirmPortalRequest(actor: Actor, orderId: string, opts: { fromUnitId?: string | null } = {}) {
  const [o] = await runAs(actor, "sales.read", (tx) => tx.select().from(orders).where(eq(orders.id, orderId)));
  if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
  const pd = (o.priceDetail ?? {}) as { portal?: Record<string, unknown> } & Record<string, unknown>;
  if (o.channel !== "portal" || o.status !== "aberto" || pd.portal?.status !== "aguardando") throw new DomainError("invalid_state", "Este pedido não está aguardando confirmação.");
  let remessaId: string | null = null;
  if (o.modality === "consignacao") {
    if (!opts.fromUnitId) throw new DomainError("validation", "Escolha de onde sai a mercadoria.");
    const { createConsignment, restockConsignment } = await import("@/server/modules/consignment/consignment");
    const lines = await runAs(actor, "sales.read", (tx) => tx.select({ itemId: orderItems.itemId, qty: orderItems.qty }).from(orderItems).where(eq(orderItems.orderId, o.id)));
    const [open] = await runAs(actor, "sales.read", (tx) => tx.select({ id: orders.id }).from(orders)
      .where(and(eq(orders.customerId, o.customerId!), eq(orders.modality, "consignacao"), eq(orders.status, "enviado"))).limit(1));
    const ls = lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty) }));
    if (open) { await restockConsignment(actor, open.id, { fromUnitId: opts.fromUnitId, lines: ls, note: `Pedido do portal ${formatOrderNumber(o.number)}` }); remessaId = open.id; }
    else {
      const c = await runAs(actor, "sales.read", async (tx) => (await tx.select().from(customers).where(eq(customers.id, o.customerId!)))[0]);
      const r = await createConsignment(actor, { customerId: c.id, fromUnitId: opts.fromUnitId, lines: ls, packPrice: c.consignPrice ?? "0",
        suggestedPrice: c.suggestedPrice, notes: `Pedido do portal ${formatOrderNumber(o.number)}` });
      remessaId = r.id;
    }
    await runAs(actor, "sales.manage", async (tx, ctx) => {
      await tx.update(orders).set({ status: "cancelado", canceledAt: new Date(), cancelReason: "Virou remessa de consignado.",
        priceDetail: { ...pd, portal: { ...pd.portal, status: "convertido", remessa: remessaId } } }).where(eq(orders.id, o.id));
      await tx.insert(orderEvents).values({ orgId: ctx.orgId, orderId: o.id, fromStatus: "aberto", toStatus: "cancelado", note: "Confirmado: virou remessa de consignado.", actorUserId: ctx.userId });
      await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.portal_confirmed", entityType: "order", entityId: o.id, data: { remessaId }, ip: actor.ip });
    });
  } else {
    const { confirmPortalOrder } = await import("@/server/modules/sales/orders");
    await confirmPortalOrder(actor, orderId);
  }
  // avisa o lojista
  try {
    const info = await runAs(actor, "sales.read", async (tx) => {
      const [u] = await tx.select({ email: portalUsers.email, name: portalUsers.name }).from(portalUsers)
        .where(and(eq(portalUsers.customerId, o.customerId!), eq(portalUsers.status, "ativo"))).orderBy(asc(portalUsers.createdAt)).limit(1);
      const [co] = await tx.execute(sql`select pix_key from erp.companies where archived_at is null order by created_at limit 1`) as unknown as { pix_key: string | null }[];
      return { to: u?.email ?? o.customerEmail, name: u?.name ?? o.customerName, pix: co?.pix_key ?? null, e: await emitterTx(tx) };
    });
    const n = formatOrderNumber(o.number);
    const who = brandName(info.e);
    if (o.modality === "venda") {
      await send(info.to, `Pedido ${n} confirmado: dados do Pix · ${who}`, { who, subtitle: `Pedido ${n}`, first: firstName(info.name), phone: info.e.phone,
        paragraphs: ["Seu pedido foi confirmado! Para liberar a separação, faça o Pix com os dados abaixo e mande o comprovante respondendo este e-mail ou pelo WhatsApp."],
        rows: [["Pedido", n], ["Valor", brl(o.total)], ...(info.pix ? [["Chave Pix", info.pix] as [string, string]] : []), ["Favorecido", info.e.name],
          ...(info.e.doc ? [["CNPJ", fmtCnpj(info.e.doc)] as [string, string]] : [])],
        cta: { label: "Acompanhar no portal", url: portalUrl() } });
    } else if (o.modality === "faturada") {
      const { autoSendDocument } = await import("@/server/modules/sales/documents");
      await autoSendDocument(actor, o.id, "pedido");
    } else {
      await send(info.to, `Pedido ${n} confirmado · ${who}`, { who, subtitle: `Pedido ${n}`, first: firstName(info.name), phone: info.e.phone,
        paragraphs: ["Seu pedido em consignação foi confirmado e a mercadoria já está separada para você. Em seguida chega o romaneio para conferir."],
        cta: { label: "Acompanhar no portal", url: portalUrl() } });
    }
  } catch (e) { console.error("[portal] aviso de confirmação", orderId, e); }
  return { remessaId };
}

/** pedidos do portal esperando o Daniel (para o aviso no painel e na lista) */
export async function portalAwaiting(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(orders)
      .where(and(eq(orders.channel, "portal"), eq(orders.status, "aberto"), sql`${orders.priceDetail}->'portal'->>'status' = 'aguardando'`));
    return n;
  });
}
