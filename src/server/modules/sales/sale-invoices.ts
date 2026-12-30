/**
 * Notas fiscais de venda emitidas no Base (ERP do Asaas), importadas pelo XML (30/12). Sem chave, sem API:
 * o Daniel exporta o zip do mês no Base e solta aqui. Para cada nota autorizada:
 *  - guarda o XML (documento fiscal) uma vez só (chave de acesso);
 *  - liga ao pedido sozinho quando só existe UM pedido possível: mesmo CPF/CNPJ do cliente, mesmo valor, data próxima;
 *  - anota número e data da nota no pedido; pedido faturado sem vencimento ganha vencimento = nota + prazo combinado
 *    (e vira a receber no Financeiro).
 * O que não casar fica numa lista para ligar à mão. Evento de cancelamento (XML 110111) marca a nota como cancelada.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { companies, orders, salesInvoices } from "@/server/db/schema";
import { addDays } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney } from "@/server/lib/money";
import { XlsxError, zipTexts } from "@/server/lib/xlsx";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { type OrderStatus } from "@/server/modules/sales/format";
import { logEvent } from "@/server/modules/sales/orders";

export type SaleNote = {
  kind: "nfe"; accessKey: string; number: number; series: string | null; issuedOn: string; emitDoc: string;
  destDoc: string | null; destName: string | null; total: string; exit: boolean; authorized: boolean;
};
export type CancelNote = { kind: "cancel"; accessKey: string };

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, trimValues: true });
type Node = Record<string, unknown>;
const o = (v: unknown): Node => (v && typeof v === "object" && !Array.isArray(v) ? (v as Node) : {});
const t = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? String(o(v)["#text"] ?? "") : String(v)).trim();
/** CPF/CNPJ só com letras e números (o CNPJ alfanumérico de 2026 tem letras). */
const digits = (s: string | null | undefined) => (s ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();

/** Lê um XML do Base: NF-e (nfeProc) ou evento de cancelamento (procEventoNFe 110111). */
export function parseSaleXml(xml: string): SaleNote | CancelNote {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("XML com conteúdo não permitido.");
  const doc = parser.parse(xml) as Node;
  const ev = o(o(doc.procEventoNFe).evento ?? doc.evento);
  const inf = o(ev.infEvento);
  if (t(inf.tpEvento)) {
    if (t(inf.tpEvento) !== "110111") throw new Error("evento que não é cancelamento.");
    const key = t(inf.chNFe).replace(/\D/g, "");
    if (key.length !== 44) throw new Error("cancelamento sem chave de acesso.");
    return { kind: "cancel", accessKey: key };
  }
  const proc = o(doc.nfeProc);
  const nfe = o(proc.NFe ?? doc.NFe);
  const infNFe = o(nfe.infNFe);
  const ide = o(infNFe.ide);
  if (!t(ide.nNF)) throw new Error("não é uma NF-e.");
  const prot = o(o(proc.protNFe).infProt);
  const key = t(prot.chNFe).replace(/\D/g, "") || String(infNFe["@Id"] ?? "").replace(/\D/g, "");
  if (key.length !== 44) throw new Error("NF-e sem chave de acesso.");
  const dest = o(infNFe.dest);
  const total = t(o(o(infNFe.total).ICMSTot).vNF);
  if (!/^\d+(\.\d{1,2})?$/.test(total)) throw new Error("NF-e sem valor total.");
  const day = t(ide.dhEmi || ide.dEmi).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("NF-e sem data de emissão.");
  return {
    kind: "nfe", accessKey: key, number: Number(t(ide.nNF)), series: t(ide.serie) || null, issuedOn: day,
    emitDoc: digits(t(o(infNFe.emit).CNPJ) || t(o(infNFe.emit).CPF)), destDoc: digits(t(dest.CNPJ) || t(dest.CPF)) || null,
    destName: t(dest.xNome).slice(0, 200) || null, total: Number(total).toFixed(2), exit: t(ide.tpNF) !== "0",
    authorized: ["100", "150"].includes(t(prot.cStat)),
  };
}

/** Arquivos enviados (zip e/ou XML soltos) → XMLs. */
export function unpackNotes(files: { name: string; bytes: Buffer }[]) {
  const out: { name: string; content: string }[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name) || f.bytes.subarray(0, 2).toString("latin1") === "PK") {
      try { out.push(...zipTexts(f.bytes, (n) => /\.xml$/i.test(n), 2000)); }
      catch (e) { throw new DomainError("validation", e instanceof XlsxError ? `${f.name}: ${e.message.replace(/Excel|planilha/gi, "zip")}` : `${f.name}: zip inválido.`); }
    } else out.push({ name: f.name, content: f.bytes.toString("utf8") });
  }
  return out;
}

export type NotesReport = { read: number; created: number; repeated: number; linked: { number: number; order: number }[]; canceled: number; problems: string[] };

/** Importa as notas e liga aos pedidos. */
export async function importSaleInvoices(actor: Actor, files: { name: string; content: string }[]): Promise<NotesReport> {
  if (!files.length) throw new DomainError("validation", "Escolha o zip exportado do Base (ou os XML).");
  const rep: NotesReport = { read: 0, created: 0, repeated: 0, linked: [], canceled: 0, problems: [] };
  const notes: { note: SaleNote; xml: string }[] = [];
  const cancels: string[] = [];
  for (const f of files) {
    try {
      const n = parseSaleXml(f.content);
      if (n.kind === "cancel") cancels.push(n.accessKey);
      else if (!n.exit) rep.problems.push(`${f.name}: é nota de entrada (compra). Use Compras › Importar XML.`);
      else if (!n.authorized) rep.problems.push(`NF ${n.number}: não está autorizada pela Sefaz (ficou de fora).`);
      else if (f.content.length > 300_000) rep.problems.push(`NF ${n.number}: XML grande demais.`);
      else notes.push({ note: n, xml: f.content });
    } catch (e) { rep.problems.push(`${f.name}: ${e instanceof Error ? e.message : "não foi possível ler."}`); }
  }
  rep.read = notes.length;
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const own = new Set((await tx.select({ cnpj: companies.cnpj }).from(companies)).map((c) => digits(c.cnpj)).filter(Boolean));
    for (const { note: n, xml } of notes) {
      if (own.size && !own.has(n.emitDoc)) { rep.problems.push(`NF ${n.number}: emitida por outro CNPJ (${n.emitDoc}).`); continue; }
      const ins = await tx.insert(salesInvoices).values({
        orgId: ctx.orgId, accessKey: n.accessKey, number: n.number, series: n.series, issuedOn: n.issuedOn, destDoc: n.destDoc,
        destName: n.destName, total: n.total, xml, createdBy: ctx.userId,
      }).onConflictDoNothing().returning({ id: salesInvoices.id });
      if (ins.length) rep.created++; else rep.repeated++;
    }
    for (const key of cancels) {
      const r = await tx.update(salesInvoices).set({ canceled: true }).where(and(eq(salesInvoices.accessKey, key), eq(salesInvoices.canceled, false)))
        .returning({ id: salesInvoices.id, orderId: salesInvoices.orderId, number: salesInvoices.number });
      for (const c of r) {
        rep.canceled++;
        if (c.orderId) await unlinkTx(tx, ctx, actor, c.id, `NF ${c.number} cancelada no Base`);
      }
    }
    rep.linked = await autoLinkTx(tx, ctx, actor);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "sales.invoices.imported", entityType: "sales_invoice",
      data: { created: rep.created, repeated: rep.repeated, linked: rep.linked.length, canceled: rep.canceled }, ip: actor.ip });
    return rep;
  });
}

type Cand = { id: string; number: number; total: string; doc: string | null; day: string; modality: string; status: string;
  payment_due_on: string | null; paid_at: Date | null; prazo: number | null; customer_days: number | null; invoice_number: string | null };

async function candidatesTx(tx: Tx) {
  return (await tx.execute(sql`
    select o.id, o.number::int as number, o.total::text as total, c.doc, (o.created_at at time zone 'America/Sao_Paulo')::date::text as day,
           o.modality, o.status::text as status, o.payment_due_on::text as payment_due_on, o.paid_at, o.invoice_number,
           nullif(o.price_detail->>'prazoDias', '')::int as prazo, c.payment_days as customer_days
      from erp.orders o left join erp.customers c on c.id = o.customer_id
     where o.status <> 'cancelado' and o.modality <> 'cortesia' and o.total > 0
       and not exists (select 1 from erp.sales_invoices s where s.order_id = o.id and not s.canceled)`)) as unknown as Cand[];
}

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000;

/** Liga sozinho as notas soltas a UM pedido: mesmo CPF/CNPJ, mesmo valor, pedido de até 90 dias antes a 15 depois da nota (às vezes o pedido é lançado depois). */
async function autoLinkTx(tx: Tx, ctx: TenantCtx, actor: Actor) {
  const free = await tx.select().from(salesInvoices)
    .where(and(isNull(salesInvoices.orderId), eq(salesInvoices.canceled, false), eq(salesInvoices.noOrder, false))).orderBy(salesInvoices.issuedOn, salesInvoices.number);
  if (!free.length) return [];
  const cands = await candidatesTx(tx);
  const used = new Set<string>();
  const linked: { number: number; order: number }[] = [];
  for (const n of free) {
    const doc = digits(n.destDoc);
    if (doc.length < 11) continue;
    const same = cands.filter((c) => !used.has(c.id) && !c.invoice_number && digits(c.doc) === doc && parseMoney(c.total) === parseMoney(n.total)
      && c.day <= addDays(n.issuedOn, 15) && c.day >= addDays(n.issuedOn, -90));
    if (same.length === 0) continue;
    // duas notas iguais (mesmo cliente, valor e dia) disputando menos pedidos: não dá para saber qual é qual
    const twins = free.filter((x) => !x.orderId && digits(x.destDoc) === doc && x.total === n.total && x.issuedOn === n.issuedOn).length;
    if (twins > same.length) continue;
    // mais de um pedido igual: só liga se um deles for claramente o mais próximo da data da nota
    same.sort((a, b) => dayDiff(a.day, n.issuedOn) - dayDiff(b.day, n.issuedOn));
    if (same.length > 1 && dayDiff(same[0].day, n.issuedOn) === dayDiff(same[1].day, n.issuedOn)) continue;
    used.add(same[0].id);
    await linkTx(tx, ctx, actor, n, same[0], "auto");
    linked.push({ number: n.number, order: Number(same[0].number) });
  }
  return linked;
}

async function linkTx(tx: Tx, ctx: TenantCtx, actor: Actor, n: typeof salesInvoices.$inferSelect, c: Cand, kind: "auto" | "manual") {
  await tx.update(salesInvoices).set({ orderId: c.id, linkKind: kind }).where(eq(salesInvoices.id, n.id));
  const setDue = c.modality === "faturada" && !c.payment_due_on && !c.paid_at;
  const due = setDue ? addDays(n.issuedOn, c.prazo ?? (c.customer_days || 28)) : null;
  await tx.update(orders).set({ invoiceNumber: String(n.number), invoicedOn: n.issuedOn, ...(due ? { paymentDueOn: due } : {}) }).where(eq(orders.id, c.id));
  const br = (x: string) => x.split("-").reverse().join("/");
  await logEvent(tx, ctx, c.id, c.status as OrderStatus, c.status as OrderStatus,
    `Nota fiscal ${n.number} de ${br(n.issuedOn)} (importada do Base)${due ? `, vence em ${br(due)}` : ""}.`);
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "sales.invoice.linked", entityType: "order", entityId: c.id,
    data: { invoice: n.number, accessKey: n.accessKey, kind, dueOn: due }, ip: actor.ip });
}

async function unlinkTx(tx: Tx, ctx: TenantCtx, actor: Actor, invoiceId: string, why: string) {
  const [n] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId));
  if (!n?.orderId) return;
  const [ord] = await tx.select({ id: orders.id, status: orders.status, inv: orders.invoiceNumber }).from(orders).where(eq(orders.id, n.orderId));
  await tx.update(salesInvoices).set({ orderId: null, linkKind: null }).where(eq(salesInvoices.id, n.id));
  if (ord && ord.inv === String(n.number)) await tx.update(orders).set({ invoiceNumber: null, invoicedOn: null }).where(eq(orders.id, ord.id));
  if (ord) await logEvent(tx, ctx, ord.id, ord.status as OrderStatus, ord.status as OrderStatus, `${why}: nota desligada do pedido.`);
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "sales.invoice.unlinked", entityType: "order", entityId: n.orderId,
    data: { invoice: n.number, why }, ip: actor.ip });
}

const linkSchema = z.object({ invoiceId: z.uuid(), orderId: z.union([z.literal(""), z.uuid()]).transform((v) => v || null) });

/** "Não é de pedido" (nota de teste ou avulsa): sai da lista de pendências. Desfazer: noOrder=false. */
export async function markNoOrder(actor: Actor, invoiceId: string, noOrder: boolean) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [n] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId)).for("update");
    if (!n) throw new DomainError("not_found", "Nota não encontrada.");
    if (noOrder && n.orderId) await unlinkTx(tx, ctx, actor, n.id, "Marcada como nota sem pedido");
    await tx.update(salesInvoices).set({ noOrder }).where(eq(salesInvoices.id, n.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: noOrder ? "sales.invoice.no_order" : "sales.invoice.no_order_undone",
      entityType: "sales_invoice", entityId: n.id, data: { invoice: n.number }, ip: actor.ip });
  });
}

/** Liga (ou desliga) à mão uma nota a um pedido. */
export async function linkSaleInvoice(actor: Actor, input: z.input<typeof linkSchema>) {
  const d = parseOrThrow(linkSchema, input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [n] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, d.invoiceId)).for("update");
    if (!n) throw new DomainError("not_found", "Nota não encontrada.");
    if (n.orderId) await unlinkTx(tx, ctx, actor, n.id, "Ligação corrigida à mão");
    if (!d.orderId) return;
    if (n.canceled) throw new DomainError("invalid_state", "Nota cancelada não se liga a pedido.");
    const c = (await candidatesTx(tx)).find((x) => x.id === d.orderId);
    if (!c) throw new DomainError("validation", "Esse pedido já tem nota (ou está cancelado).");
    const [fresh] = await tx.select().from(salesInvoices).where(eq(salesInvoices.id, n.id));
    await linkTx(tx, ctx, actor, fresh, c, "manual");
  });
}

/** Tela Pedidos › Notas fiscais. */
export async function saleInvoicesBoard(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const notes = (await tx.execute(sql`
      select s.id, s.number, s.series, s.issued_on::text as issued, s.dest_name, s.dest_doc, s.total::text as total, s.canceled, s.no_order,
             s.link_kind, o.id as order_id, o.number::int as order_number
        from erp.sales_invoices s left join erp.orders o on o.id = s.order_id
       order by s.issued_on desc, s.number desc limit 500`)) as unknown as {
        id: string; number: number; series: string | null; issued: string; dest_name: string | null; dest_doc: string | null; total: string;
        canceled: boolean; no_order: boolean; link_kind: string | null; order_id: string | null; order_number: number | null }[];
    const missing = (await tx.execute(sql`
      select o.id, o.number::int as number, o.channel, o.modality, o.total::text as total, (o.created_at at time zone 'America/Sao_Paulo')::date::text as day,
             coalesce(c.trade_name, c.name, o.customer_name) as customer, c.doc
        from erp.orders o left join erp.customers c on c.id = o.customer_id
       where o.status <> 'cancelado' and o.modality not in ('cortesia', 'consignacao') and o.total > 0 and o.invoice_number is null
         and o.created_at >= now() - interval '120 days'
       order by o.number desc`)) as unknown as { id: string; number: number; channel: string; modality: string; total: string; day: string; customer: string | null; doc: string | null }[];
    return { notes, unlinked: notes.filter((n) => !n.order_id && !n.canceled && !n.no_order), missing };
  });
}

/** XML guardado de uma nota (para baixar). */
export async function saleInvoiceXml(actor: Actor, id: string) {
  return runAs(actor, "sales.read", async (tx) => {
    const [n] = await tx.select({ xml: salesInvoices.xml, key: salesInvoices.accessKey }).from(salesInvoices).where(eq(salesInvoices.id, id));
    if (!n) throw new DomainError("not_found", "Nota não encontrada.");
    return n;
  });
}
