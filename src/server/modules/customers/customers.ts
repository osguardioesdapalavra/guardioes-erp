/**
 * Clientes: cadastro único (PF e PJ) para todas as modalidades.
 *
 * - Todo pedido aponta para um cliente. Quem entra pelo site, Mercado Livre ou à mão é ligado sozinho
 *   pelo gatilho do banco (CPF/CNPJ, senão e-mail, senão nome + telefone) — as vendas digitais não mudam nada.
 * - Os dados do pedido continuam sendo a fotografia do momento da venda (nota e etiqueta usam o pedido).
 * - Revendedores e pontos de consignado guardam aqui as condições: tabela de preço, prazo, regra de acerto
 *   e o preço negociado por pacotinho.
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { customers, orders, priceTables } from "@/server/db/schema";
import { isValidCnpj, isValidCpf, normalizeCnpj } from "@/server/lib/documentos";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { ensurePriceTablesTx } from "@/server/modules/sales/pricing";

/** Sugestões de segmento (o campo aceita qualquer texto: a lista cresce com o que for digitado). */
export const SEGMENTS = ["Pessoa física", "Igreja", "Livraria", "Loja de presentes", "Papelaria", "Escola", "Ponto de venda", "Revendedor", "Empresa"] as const;

const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const digits = (re: RegExp, msg: string) => z.string().nullish().transform((v) => (v ?? "").replace(/\D/g, "") || null)
  .refine((v) => v === null || re.test(v), msg);
const money = (label: string) => z.union([z.string(), z.number()]).nullish().transform((v, c) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  try { const x = parseMoney(v); if (x < 0n) throw new Error(); return toDecimalString(x); }
  catch { c.addIssue({ code: "custom", message: `${label} inválido.` }); return z.NEVER; }
});

export const customerSchema = z.object({
  person: z.enum(["pf", "pj"]).default("pf"),
  name: z.string().trim().min(2, "Informe o nome (ou a razão social).").max(160),
  tradeName: opt(160),
  doc: z.string().trim().nullish().transform((v) => (v ? normalizeCnpj(v) : null))
    .refine((v) => v === null || (v.length === 11 ? isValidCpf(v) : v.length === 14 && isValidCnpj(v)), "CPF ou CNPJ inválido."),
  ie: opt(20),
  ieStatus: z.enum(["contribuinte", "isento", "nao_contribuinte"]).default("nao_contribuinte"),
  segment: opt(40),
  contactName: opt(120),
  phone: digits(/^\d{10,13}$/, "Telefone com DDD (10 a 13 dígitos)."),
  whatsapp: digits(/^\d{10,13}$/, "WhatsApp com DDD (10 a 13 dígitos)."),
  email: z.string().trim().toLowerCase().nullish().transform((v) => v || null)
    .refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  cep: digits(/^\d{8}$/, "CEP com 8 números."),
  street: opt(200), number: opt(20), complement: opt(100), district: opt(100), city: opt(80),
  uf: z.string().trim().toUpperCase().nullish().transform((v) => v || null).refine((v) => v === null || /^[A-Z]{2}$/.test(v), "UF inválida."),
  ibge: digits(/^\d{7}$/, "Código IBGE com 7 números."),
  priceTableId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  sellerId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
  defaultModality: z.enum(["venda", "faturada", "consignacao"]).default("venda"),
  paymentDays: z.coerce.number().int("Dias inteiros.").min(0).max(180).default(0),
  settleRule: z.enum(["mensal", "quinzenal", "visita", "outro"]).default("mensal"),
  consignPrice: money("Preço negociado"),
  suggestedPrice: money("Preço sugerido"),
  /** loja revendedora (aparece em Comercial › Revendedores) */
  reseller: z.boolean().optional(),
  notes: opt(2000),
}).superRefine((d, c) => {
  if (d.doc && d.person === "pf" && d.doc.length !== 11) c.addIssue({ code: "custom", path: ["doc"], message: "Pessoa física usa CPF (11 números)." });
  if (d.doc && d.person === "pj" && d.doc.length !== 14) c.addIssue({ code: "custom", path: ["doc"], message: "Pessoa jurídica usa CNPJ (14 caracteres)." });
  if (d.ieStatus === "contribuinte" && !d.ie) c.addIssue({ code: "custom", path: ["ie"], message: "Contribuinte: informe a Inscrição Estadual." });
});
export type CustomerInput = z.input<typeof customerSchema>;

const dup = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

export async function createCustomer(actor: Actor, input: CustomerInput) {
  const d = parseOrThrow(customerSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    let c;
    try { [c] = await tx.transaction(async (sp) => sp.insert(customers).values({ ...d, orgId: ctx.orgId, originChannel: "manual" }).returning()); }
    catch (e) { if (dup(e)) throw new DomainError("conflict", "Já existe cliente com esse CPF/CNPJ.", { doc: "Já cadastrado." }); throw e; }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "customer.created", entityType: "customer", entityId: c.id,
      data: { name: d.name, doc: d.doc, segment: d.segment }, ip: actor.ip });
    return c;
  });
}

export async function updateCustomer(actor: Actor, id: string, input: CustomerInput) {
  const d = parseOrThrow(customerSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    let c;
    try { [c] = await tx.transaction(async (sp) => sp.update(customers).set(d).where(eq(customers.id, id)).returning()); }
    catch (e) { if (dup(e)) throw new DomainError("conflict", "Já existe outro cliente com esse CPF/CNPJ.", { doc: "Já cadastrado." }); throw e; }
    if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "customer.updated", entityType: "customer", entityId: id,
      data: { name: d.name, priceTableId: d.priceTableId, paymentDays: d.paymentDays, consignPrice: d.consignPrice }, ip: actor.ip });
    return c;
  });
}

export type CustomerFilter = { q?: string; segment?: string; channel?: string; modality?: string; sellerId?: string; reseller?: boolean };

export async function listCustomers(actor: Actor, f: CustomerFilter = {}) {
  return runAs(actor, "sales.read", async (tx) => {
    const where = [isNull(customers.archivedAt)];
    const q = f.q?.trim();
    if (q) {
      const dq = q.replace(/\D/g, "");
      where.push(or(ilike(customers.name, `%${q}%`), ilike(customers.tradeName, `%${q}%`), ilike(customers.email, `%${q}%`),
        ilike(customers.city, `%${q}%`), dq.length >= 4 ? or(ilike(customers.doc, `%${dq}%`), ilike(customers.phone, `%${dq}%`)) : undefined)!);
    }
    if (f.segment) where.push(eq(customers.segment, f.segment));
    if (f.reseller !== undefined) where.push(eq(customers.reseller, f.reseller));
    if (f.channel) where.push(eq(customers.originChannel, f.channel));
    if (f.sellerId && /^[0-9a-f-]{36}$/.test(f.sellerId)) where.push(eq(customers.sellerId, f.sellerId));
    if (f.modality === "venda" || f.modality === "faturada" || f.modality === "consignacao") where.push(eq(customers.defaultModality, f.modality));
    return tx.select({
      c: customers,
      orders: sql<number>`(select count(*)::int from erp.orders o where o.customer_id = customers.id and o.status <> 'cancelado' and o.modality <> 'consignacao')`,
      spent: sql<string>`(select coalesce(sum(o.total), 0)::text from erp.orders o where o.customer_id = customers.id and o.status <> 'cancelado' and o.modality in ('venda','faturada'))`,
      lastAt: sql<Date | null>`(select max(o.created_at) from erp.orders o where o.customer_id = customers.id)`,
    }).from(customers).where(and(...where)).orderBy(sql`4 desc nulls last`, asc(customers.name)).limit(500);
  });
}

export async function customerSegments(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const rows = await tx.selectDistinct({ s: customers.segment }).from(customers).where(sql`${customers.segment} is not null`);
    return [...new Set([...SEGMENTS, ...rows.map((r) => r.s!)])].sort((a, b) => a.localeCompare(b, "pt-BR"));
  });
}

export async function getCustomer(actor: Actor, id: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [c] = await tx.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!c) throw new DomainError("not_found", "Cliente não encontrado.");
    const tables = await ensurePriceTablesTx(tx, ctx.orgId);
    const list = await tx.select().from(orders).where(eq(orders.customerId, id)).orderBy(desc(orders.createdAt)).limit(100);
    const consignStock = c.consignUnitId ? await tx.execute(sql`
      select coalesce(sum(b.on_hand), 0)::text as qty from erp.stock_balances b where b.unit_id = ${c.consignUnitId}`) as unknown as [{ qty: string }] : null;
    const open = await tx.execute(sql`
      select coalesce(sum(e.amount) filter (where e.status = 'aberto'), 0)::text as open,
             coalesce(sum(e.amount) filter (where e.status = 'aberto' and e.due_on < current_date), 0)::text as late
        from erp.fin_entries e join erp.orders o on o.id = e.order_id where o.customer_id = ${id}`) as unknown as [{ open: string; late: string }];
    return { c, tables, orders: list, inConsignment: Math.round(Number(consignStock?.[0]?.qty ?? 0)),
      receivable: parseMoney(open[0]?.open ?? "0"), late: parseMoney(open[0]?.late ?? "0") };
  });
}

/** Para o formulário de pedido: busca enquanto digita (a lista inteira vai para a tela; até alguns milhares é leve). */
export async function customerOptions(actor: Actor, ids?: string[]) {
  return runAs(actor, "sales.read", async (tx) => tx.select({
    id: customers.id, name: customers.name, tradeName: customers.tradeName, doc: customers.doc, email: customers.email, phone: customers.phone,
    whatsapp: customers.whatsapp, cep: customers.cep, street: customers.street, number: customers.number, complement: customers.complement,
    district: customers.district, city: customers.city, uf: customers.uf, priceTableId: customers.priceTableId,
    defaultModality: customers.defaultModality, paymentDays: customers.paymentDays, settleRule: customers.settleRule,
    consignPrice: customers.consignPrice, segment: customers.segment, sellerId: customers.sellerId,
    openConsignment: sql<string | null>`(select o.id from erp.orders o where o.customer_id = customers.id and o.modality = 'consignacao'
      and o.status not in ('entregue','cancelado') limit 1)`,
  }).from(customers).where(and(isNull(customers.archivedAt), ids ? inArray(customers.id, ids) : undefined))
    .orderBy(asc(customers.name)).limit(5000));
}
export type CustomerOption = Awaited<ReturnType<typeof customerOptions>>[number];

/** Nome da tabela de preço (para mostrar na lista). */
export async function priceTableNames(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    await ensurePriceTablesTx(tx, ctx.orgId);
    return new Map((await tx.select({ id: priceTables.id, name: priceTables.name }).from(priceTables)).map((r) => [r.id, r.name]));
  });
}
