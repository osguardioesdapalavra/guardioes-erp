/**
 * Cartão de crédito com fatura (0048).
 *
 * - Cartão = conta kind 'cartao' com limite, fechamento, vencimento, conta que paga e dono (empresa ou sócio).
 * - Compra no cartão: "a pagar" liquidado na conta do cartão, na data da compra (o gasto conta no mês da compra),
 *   com card_due_on = vencimento da fatura em que cai. Parcelada: uma linha por parcela, cada uma na sua fatura.
 * - Estorno: "a receber" liquidado no cartão, abate da fatura.
 * - Pagar a fatura: transferência da conta pagadora para o cartão (não é despesa de novo), marcada com card_due_on.
 * - Saldo do cartão negativo = o que se deve no cartão. Limite livre = limite + saldo.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { finAccounts, finEntries } from "@/server/db/schema";
import { todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { resolveCounterpartyTx } from "@/server/modules/finance/counterparty";

export const CARD_REFUND_CATEGORY = "Estornos no cartão";
export const CARD_BRANDS = ["Mastercard", "Visa", "Elo", "American Express", "Hipercard", "Outra"] as const;

export { closingFor, closingForDue, dueForClosing, invoiceDueFor } from "@/server/modules/finance/card-dates";
import { closingForDue, invoiceDueFor, parts, ymd } from "@/server/modules/finance/card-dates";

// ---------------------------------------------------------------- cadastro

const money0 = z.union([z.string(), z.number()]).optional().transform((v, c) => {
  const t = v === undefined ? "" : String(v).trim();
  if (!t) return null;
  try { return toDecimalString(parseMoney(t)); } catch { c.addIssue({ code: "custom", message: "Limite inválido." }); return z.NEVER; }
});

export const cardSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome ao cartão.").max(60),
  limit: money0,
  owner: z.enum(["empresa", "socio"], "Diga de quem é o cartão."),
  brand: z.union([z.literal(""), z.enum(CARD_BRANDS)]).optional().transform((v) => v || null),
  payAccountId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  closingDay: z.coerce.number().int().min(1, "Dia de 1 a 31.").max(31, "Dia de 1 a 31."),
  dueDay: z.coerce.number().int().min(1, "Dia de 1 a 31.").max(31, "Dia de 1 a 31."),
});

export async function saveCard(actor: Actor, id: string | null, input: z.input<typeof cardSchema>) {
  const d = parseOrThrow(cardSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    if (d.payAccountId) {
      const [pa] = await tx.select({ kind: finAccounts.kind }).from(finAccounts).where(and(eq(finAccounts.id, d.payAccountId), isNull(finAccounts.archivedAt)));
      if (!pa) throw new DomainError("not_found", "Conta que paga a fatura não encontrada.", { payAccountId: "Escolha outra conta." });
      if (pa.kind === "cartao") throw new DomainError("validation", "A fatura é paga por uma conta, não por outro cartão.", { payAccountId: "Escolha uma conta." });
    }
    const values = { name: d.name, kind: "cartao", cardLimit: d.limit, cardOwner: d.owner, brand: d.brand, payAccountId: d.payAccountId,
      closingDay: d.closingDay, dueDay: d.dueDay, updatedAt: new Date() };
    let saved;
    if (id) {
      const [old] = await tx.select().from(finAccounts).where(eq(finAccounts.id, id));
      if (!old || old.kind !== "cartao") throw new DomainError("not_found", "Cartão não encontrado.");
      [saved] = await tx.update(finAccounts).set(values).where(eq(finAccounts.id, id)).returning();
    } else {
      [saved] = await tx.insert(finAccounts).values({ orgId: ctx.orgId, ...values }).returning();
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "fin.card.updated" : "fin.card.created", entityType: "fin_account",
      entityId: saved.id, data: { ...values, updatedAt: undefined }, ip: actor.ip });
    return saved;
  });
}

async function cardTx(tx: Tx, cardId: string) {
  const [c] = await tx.select().from(finAccounts).where(and(eq(finAccounts.id, cardId), isNull(finAccounts.archivedAt)));
  if (!c || c.kind !== "cartao" || !c.closingDay || !c.dueDay) throw new DomainError("not_found", "Cartão não encontrado.");
  return c as typeof c & { closingDay: number; dueDay: number };
}

// ---------------------------------------------------------------- compra e estorno

const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");
const money = (label: string) => z.union([z.string(), z.number()]).transform((v, c): Cents => {
  try { const x = parseMoney(v); if (x <= 0n) throw new Error(); return x; }
  catch { c.addIssue({ code: "custom", message: `${label}: valor maior que zero.` }); return z.NEVER; }
});

export const cardPurchaseSchema = z.object({
  cardId: z.uuid("Escolha o cartão."),
  kind: z.enum(["compra", "estorno"]).default("compra"),
  description: z.string().trim().min(2, "Descreva a compra.").max(180),
  category: z.string().trim().max(60).default(""),
  counterparty: z.string().trim().max(160).optional().transform((v) => v || null),
  counterpartyNew: z.boolean().default(false),
  amount: money("Valor"),
  purchasedOn: dateStr,
  installments: z.coerce.number().int().min(1, "Mínimo 1 parcela.").max(24, "Até 24 parcelas.").default(1),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
}).refine((d) => d.kind === "estorno" || d.category.length >= 2, { message: "Escolha a categoria.", path: ["category"] });

type CardPurchase = Omit<z.output<typeof cardPurchaseSchema>, "counterpartyNew"> & { purchaseId?: string | null };

/** Grava uma compra (ou estorno) no cartão, já dividida nas faturas. Usado pela tela e pela nota de compra. */
export async function createCardPurchaseTx(tx: Tx, ctx: TenantCtx, d: CardPurchase) {
  const card = await cardTx(tx, d.cardId);
  if (d.purchasedOn > todayIn(ctx.timezone)) throw new DomainError("validation", "Compra no futuro? Use a data de hoje ou anterior.", { purchasedOn: "Data no futuro." });
  const refund = d.kind === "estorno";
  const n = refund ? 1 : d.installments;
  const each = d.amount / BigInt(n);
  const first = d.amount - each * BigInt(n - 1);
  const rows = Array.from({ length: n }, (_, i) => {
    const due = invoiceDueFor(d.purchasedOn, card.closingDay, card.dueDay, i);
    return {
      orgId: ctx.orgId, direction: refund ? "receber" as const : "pagar" as const, status: "liquidado" as const,
      description: n > 1 ? `${d.description} (${i + 1}/${n})` : d.description,
      category: refund ? CARD_REFUND_CATEGORY : d.category, counterparty: d.counterparty, amount: toDecimalString(i === 0 ? first : each),
      dueOn: due, settledOn: d.purchasedOn, accountId: card.id, cardDueOn: due, notes: d.notes, createdBy: ctx.userId,
      paymentMethod: "Cartão de crédito", paymentDetail: card.name.slice(0, 120), purchaseId: d.purchaseId ?? null,
    };
  });
  return tx.insert(finEntries).values(rows).returning();
}

export async function createCardPurchase(actor: Actor, input: z.input<typeof cardPurchaseSchema>) {
  const d = parseOrThrow(cardPurchaseSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const counterparty = await resolveCounterpartyTx(tx, ctx.orgId, d.kind === "estorno" ? "receber" : "pagar", d.counterparty, d.counterpartyNew);
    const saved = await createCardPurchaseTx(tx, ctx, { ...d, counterparty });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: d.kind === "estorno" ? "fin.card.refund" : "fin.card.purchase",
      entityType: "fin_entry", entityId: saved[0].id,
      data: { cardId: d.cardId, amount: toDecimalString(d.amount), installments: saved.length, purchasedOn: d.purchasedOn }, ip: actor.ip });
    return saved;
  });
}

// ---------------------------------------------------------------- pagar a fatura

export const payInvoiceSchema = z.object({
  cardId: z.uuid(),
  dueOn: dateStr,
  fromId: z.uuid("Escolha de qual conta saiu."),
  amount: money("Valor"),
  on: dateStr,
});

/** Pagamento (inteiro ou parte) de uma fatura: transferência da conta para o cartão, marcada com a fatura. */
export async function payInvoice(actor: Actor, input: z.input<typeof payInvoiceSchema>) {
  const d = parseOrThrow(payInvoiceSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    if (d.on > todayIn(ctx.timezone)) throw new DomainError("validation", "A data não pode ser no futuro.", { on: "No futuro." });
    const card = await cardTx(tx, d.cardId);
    const [from] = await tx.select().from(finAccounts).where(and(eq(finAccounts.id, d.fromId), isNull(finAccounts.archivedAt)));
    if (!from || from.kind === "cartao") throw new DomainError("validation", "Escolha uma conta (não um cartão).", { fromId: "Escolha uma conta." });
    const [{ id: transferId }] = await tx.execute(sql`select gen_random_uuid() as id`) as unknown as [{ id: string }];
    const socio = card.cardOwner === "socio";
    const label = `${socio ? "Reembolso ao sócio" : "Fatura"} ${card.name} · vence ${d.dueOn.split("-").reverse().join("/")}`;
    const base = { orgId: ctx.orgId, status: "liquidado" as const, category: "Transferência entre contas", amount: toDecimalString(d.amount),
      dueOn: d.on, settledOn: d.on, createdBy: ctx.userId, transferId, paymentMethod: "Transferência", cardDueOn: d.dueOn };
    await tx.insert(finEntries).values([
      { ...base, direction: "pagar" as const, description: label.slice(0, 200), accountId: from.id, counterparty: card.name },
      { ...base, direction: "receber" as const, description: `Pagamento recebido de ${from.name}`.slice(0, 200), accountId: card.id, counterparty: from.name },
    ]);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.card.invoice_paid", entityType: "fin_account", entityId: card.id,
      data: { dueOn: d.dueOn, from: from.name, amount: toDecimalString(d.amount), on: d.on, transferId }, ip: actor.ip });
    return transferId;
  });
}

// ---------------------------------------------------------------- consultas

export type InvoiceStatus = "aberta" | "fechada" | "vencida" | "paga" | "zerada";

type InvoiceSum = { account_id: string; card_due_on: string; spent: string; paid: string };

/** Total de cada fatura (compras − estornos) e quanto já foi pago dela. */
async function invoiceSums(tx: Tx, where = sql`true`) {
  return tx.execute(sql`
    select e.account_id, e.card_due_on::text as card_due_on,
           coalesce(sum(case when e.transfer_id is null then (case when e.direction = 'pagar' then e.amount + e.fee else -(e.amount - e.fee) end) end), 0)::text as spent,
           coalesce(sum(case when e.transfer_id is not null and e.direction = 'receber' then e.amount end), 0)::text as paid
      from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
     where a.kind = 'cartao' and a.archived_at is null and e.status = 'liquidado' and e.card_due_on is not null and ${where}
     group by e.account_id, e.card_due_on`) as unknown as Promise<InvoiceSum[]>;
}

function statusOf(today: string, closingOn: string, dueOn: string, spent: bigint, paid: bigint): InvoiceStatus {
  if (spent <= 0n) return "zerada";
  if (paid >= spent) return "paga";
  if (today > dueOn) return "vencida";
  return today >= closingOn ? "fechada" : "aberta";
}

/** Faturas que ainda falta pagar (para o painel, a visão de caixa e o "a pagar"). */
export async function openInvoicesTx(tx: Tx) {
  const cards = await tx.select().from(finAccounts).where(and(eq(finAccounts.kind, "cartao"), isNull(finAccounts.archivedAt)));
  const sums = await invoiceSums(tx);
  return sums.flatMap((s) => {
    const c = cards.find((x) => x.id === s.account_id);
    const open = parseMoney(s.spent) - parseMoney(s.paid);
    return c && open > 0n ? [{ cardId: c.id, cardName: c.name, owner: c.cardOwner, dueOn: s.card_due_on, open }] : [];
  });
}

/** Resumo de cada cartão: fatura atual (a que recebe as compras de hoje), faturas vencidas, limite. */
export async function cardsSummary(actor: Actor) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const cards = await tx.select().from(finAccounts).where(and(eq(finAccounts.kind, "cartao"), isNull(finAccounts.archivedAt))).orderBy(finAccounts.createdAt);
    const sums = await invoiceSums(tx);
    const bal = await tx.execute(sql`
      select e.account_id, coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end), 0)::text as moved
        from erp.fin_entries e join erp.fin_accounts a on a.id = e.account_id
       where a.kind = 'cartao' and e.status = 'liquidado' group by e.account_id`) as unknown as { account_id: string; moved: string }[];
    return cards.map((c) => {
      const closingDay = c.closingDay ?? 1, dueDay = c.dueDay ?? 10;
      const currentDue = invoiceDueFor(today, closingDay, dueDay);
      const mine = sums.filter((s) => s.account_id === c.id);
      const open = (s: InvoiceSum) => parseMoney(s.spent) - parseMoney(s.paid);
      const cur = mine.find((s) => s.card_due_on === currentDue);
      // a fatura a pagar agora: a mais antiga não paga (fechada ou vencida); senão, a atual
      const pending = mine.filter((s) => open(s) > 0n && s.card_due_on < currentDue).sort((a, b) => a.card_due_on.localeCompare(b.card_due_on));
      const focus = pending[0] ?? cur;
      const focusDue = focus?.card_due_on ?? currentDue;
      const closingOn = closingForDue(focusDue, closingDay, dueDay);
      const spent = focus ? parseMoney(focus.spent) : 0n, paid = focus ? parseMoney(focus.paid) : 0n;
      const balance = parseMoney(c.openingBalance) + parseMoney(bal.find((b) => b.account_id === c.id)?.moved ?? "0");
      const limit = c.cardLimit ? parseMoney(c.cardLimit) : null;
      return {
        id: c.id, name: c.name, owner: c.cardOwner as "empresa" | "socio", brand: c.brand, closingDay, dueDay, payAccountId: c.payAccountId,
        limit, used: balance < 0n ? -balance : 0n, free: limit === null ? null : limit + balance,
        invoice: { dueOn: focusDue, closingOn, spent, paid, open: spent - paid, status: statusOf(today, closingOn, focusDue, spent, paid) },
        overdue: pending.filter((s) => s.card_due_on < today).reduce((a, s) => a + open(s), 0n),
        bestDay: closingDay,
      };
    });
  });
}

/** Fatura de um mês (pelo mês do vencimento): compras, estornos, pagamentos e a situação. */
export async function cardInvoice(actor: Actor, cardId: string, monthIn?: string) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const card = await cardTx(tx, cardId);
    const today = todayIn(ctx.timezone);
    const month = monthIn && /^\d{4}-\d{2}$/.test(monthIn) ? monthIn : invoiceDueFor(today, card.closingDay, card.dueDay).slice(0, 7);
    const { y, m } = parts(`${month}-01`);
    const dueOn = ymd(y, m, card.dueDay);
    const closingOn = closingForDue(dueOn, card.closingDay, card.dueDay);
    const start = `${month}-01`, end = ymd(y, m, 31);
    const rows = await tx.execute(sql`
      select e.id, e.direction::text as direction, e.description, e.category, e.counterparty, e.settled_on::text as settled_on,
             e.amount::text as amount, e.fee::text as fee, e.purchase_id, e.transfer_id, e.notes, e.card_due_on::text as card_due_on,
             p.number as nf
        from erp.fin_entries e left join erp.purchases p on p.id = e.purchase_id
       where e.account_id = ${card.id}::uuid and e.status = 'liquidado' and e.card_due_on between ${start}::date and ${end}::date
       order by e.settled_on, e.created_at`) as unknown as {
      id: string; direction: "pagar" | "receber"; description: string; category: string; counterparty: string | null; settled_on: string;
      amount: string; fee: string; purchase_id: string | null; transfer_id: string | null; notes: string | null; card_due_on: string; nf: string | null }[];
    const items = rows.filter((r) => !r.transfer_id);
    const payments = rows.filter((r) => r.transfer_id);
    const spent = items.reduce((a, r) => a + (r.direction === "pagar" ? 1n : -1n) * parseMoney(r.amount), 0n);
    const paid = payments.reduce((a, r) => a + parseMoney(r.amount), 0n);
    const [b] = await tx.execute(sql`
      select coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end), 0)::text as moved
        from erp.fin_entries e where e.account_id = ${card.id}::uuid and e.status = 'liquidado'`) as unknown as [{ moved: string }];
    const balance = parseMoney(card.openingBalance) + parseMoney(b.moved);
    const limit = card.cardLimit ? parseMoney(card.cardLimit) : null;
    return {
      card, month, today, dueOn, closingOn, items, payments, spent, paid, open: spent - paid,
      status: statusOf(today, closingOn, dueOn, spent, paid),
      limit, used: balance < 0n ? -balance : 0n, free: limit === null ? null : limit + balance,
      currentMonth: invoiceDueFor(today, card.closingDay, card.dueDay).slice(0, 7),
    };
  });
}
