/**
 * Financeiro: contas, a receber, a pagar.
 *
 * - Todo pedido não cancelado que foi pago ou tem vencimento (a prazo, consignado) tem UM lançamento a receber.
 *   O lançamento nasce sozinho (syncFromOperations) — inclusive para pedidos que já existiam antes deste módulo.
 * - Pedido pago em canal de marketplace (site/Mercado Pago, Mercado Livre): fica "aberto" até o dinheiro ser
 *   liberado (vencimento = data do pagamento + dias de liberação do canal) e se liquida SOZINHO nessa data
 *   (auto_settle). Desfazer a baixa desliga a automática daquele lançamento.
 *   Pedido pago direto (pix, dinheiro…): já nasce liquidado na conta da forma de pagamento.
 * - Tarifa (fee) = bruto − líquido conhecido (o MP/ML informam). Na baixa dá para corrigir pelo valor que entrou.
 * - Baixar um a receber de pedido a prazo também marca o pedido como pago (os dois contam a mesma história).
 * - Compra lançada gera um a pagar (vencimento = data da nota).
 * Saldo da conta = saldo inicial + recebido líquido − pago.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { finAccounts, finEntries, orders } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString, type Cents } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

export const RECEIVE_CATEGORIES = ["Vendas", "Vendas consignado", "Outras receitas", "Aporte do sócio"] as const;
export const PAY_CATEGORIES = ["Compras de material", "Embalagem", "Frete e envio", "Tarifas de venda", "Marketing e anúncios",
  "Ferramentas e sistemas", "Contador", "Impostos", "Equipamentos", "Retirada do sócio", "Outras despesas"] as const;
/** Como foi pago/recebido (fica gravado na baixa). */
export const PAYMENT_FORMS = ["Pix", "Boleto", "Cartão de crédito", "Cartão de débito", "Transferência", "Dinheiro", "Débito automático", "Outro"] as const;
export const ACCOUNT_KINDS = { banco: "Banco", carteira: "Carteira digital", dinheiro: "Dinheiro", marketplace: "Marketplace" } as const;

/** Dias até o canal liberar o dinheiro (padrão; o vencimento pode ser editado no lançamento). */
const RELEASE_DAYS: Record<string, number> = { site: 0, mercado_livre: 13, shopee: 15, tiktok: 15 };
const DEFAULT_ACCOUNTS = [
  { name: "Mercado Pago", kind: "marketplace" }, { name: "Mercado Livre", kind: "marketplace" },
  { name: "Banco", kind: "banco" }, { name: "Dinheiro", kind: "dinheiro" },
] as const;

const day = (d: Date | null | undefined, tz: string) =>
  d ? new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d) : null;

export async function accountsTx(tx: Tx, orgId: string) {
  let acc = await tx.select().from(finAccounts).where(isNull(finAccounts.archivedAt)).orderBy(asc(finAccounts.createdAt));
  if (!acc.length) {
    await tx.insert(finAccounts).values(DEFAULT_ACCOUNTS.map((a) => ({ orgId, ...a }))).onConflictDoNothing();
    acc = await tx.select().from(finAccounts).where(isNull(finAccounts.archivedAt)).orderBy(asc(finAccounts.createdAt));
  }
  return acc;
}

function accountFor(acc: { id: string; name: string; kind: string }[], channel: string, method: string | null) {
  const by = (n: string) => acc.find((a) => a.name.toLowerCase() === n.toLowerCase());
  const m = (method ?? "").toLowerCase();
  return (channel === "site" || m.includes("mercado pago") ? by("Mercado Pago")
    : channel === "mercado_livre" || m.includes("mercado livre") ? by("Mercado Livre")
    : m.includes("dinheiro") ? by("Dinheiro") : by("Banco")) ?? acc.find((a) => a.kind === "banco") ?? acc[0];
}

/** Cria/atualiza os lançamentos que nascem das operações (pedidos e compras). Idempotente. */
export async function syncFromOperations(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId" | "timezone">) {
  const acc = await accountsTx(tx, ctx.orgId);
  const tz = ctx.timezone;
  // 1) pedido cancelado → a receber em aberto cancelado
  await tx.execute(sql`
    update erp.fin_entries e set status = 'cancelado', canceled_at = now()
      from erp.orders o
     where e.order_id = o.id and e.status = 'aberto' and o.status = 'cancelado'`);
  // 2) pedidos sem lançamento
  const missing = await tx.execute(sql`
    select o.id, o.number, o.channel::text as channel, o.customer_name, o.total::text as total, o.paid_at, o.payment_method,
           o.payment_due_on::text as due, o.price_detail, o.status::text as status
      from erp.orders o
     where o.status <> 'cancelado' and (o.paid_at is not null or o.payment_due_on is not null)
       and not exists (select 1 from erp.fin_entries e where e.order_id = o.id and e.status <> 'cancelado')`) as unknown as {
    id: string; number: number; channel: string; customer_name: string; total: string; paid_at: Date | null; payment_method: string | null;
    due: string | null; price_detail: Record<string, unknown> | null; status: string }[];
  for (const o of missing) {
    const total = parseMoney(o.total);
    if (total <= 0n) continue;                     // pedido de R$ 0 não gera a receber
    const pd = o.price_detail ?? {};
    const net = pd.liquido ?? (pd.pagamento as { liquido?: number | null } | undefined)?.liquido;
    const fee = net !== undefined && net !== null ? (() => { const f = total - parseMoney(String(net)); return f > 0n ? f : 0n; })() : 0n;
    const account = accountFor(acc, o.channel, o.payment_method);
    const marketplace = account?.kind === "marketplace";
    const paidDay = day(o.paid_at ? new Date(o.paid_at) : null, tz);
    const settledNow = !!paidDay && !marketplace;
    const dueOn = o.due ?? (paidDay ? addDays(paidDay, marketplace ? RELEASE_DAYS[o.channel] ?? 0 : 0) : todayIn(tz));
    await tx.insert(finEntries).values({
      orgId: ctx.orgId, direction: "receber", status: settledNow ? "liquidado" : "aberto",
      description: `Pedido P${String(o.number).padStart(5, "0")}`, category: o.channel === "ponto_venda" ? "Vendas consignado" : "Vendas",
      counterparty: o.customer_name, amount: toDecimalString(total), fee: toDecimalString(fee), dueOn,
      settledOn: settledNow ? paidDay : null, accountId: settledNow || marketplace ? account?.id ?? null : null, orderId: o.id,
      autoSettle: marketplace && !!paidDay, createdBy: ctx.userId,
    }).onConflictDoNothing();
  }
  // 3) pedido a prazo pago pela tela do pedido → baixa o a receber na data do pagamento
  const paidLater = await tx.execute(sql`
    select e.id, o.paid_at, o.channel::text as channel, o.payment_method from erp.fin_entries e join erp.orders o on o.id = e.order_id
     where e.status = 'aberto' and o.paid_at is not null and o.payment_due_on is not null`) as unknown as
    { id: string; paid_at: Date; channel: string; payment_method: string | null }[];
  for (const p of paidLater) {
    const a = accountFor(acc, p.channel, p.payment_method);
    if (a?.kind === "marketplace") continue;
    await tx.update(finEntries).set({ status: "liquidado", settledOn: day(new Date(p.paid_at), tz), accountId: a?.id ?? null }).where(eq(finEntries.id, p.id));
  }
  // 4) dinheiro de marketplace liberado: liquida sozinho na data de liberação (o Daniel só trata exceção)
  await tx.execute(sql`
    update erp.fin_entries set status = 'liquidado', settled_on = due_on
     where auto_settle and status = 'aberto' and account_id is not null and due_on <= ${todayIn(tz)}::date`);
  // 5) compras lançadas sem a pagar; compra cancelada cancela o a pagar em aberto
  await tx.execute(sql`
    update erp.fin_entries e set status = 'cancelado', canceled_at = now()
      from erp.purchases p where e.purchase_id = p.id and e.status = 'aberto' and p.status = 'cancelada'`);
  await tx.execute(sql`
    insert into erp.fin_entries (org_id, direction, status, description, category, counterparty, amount, due_on, purchase_id, created_by)
    select p.org_id, 'pagar', 'aberto', 'Compra ' || coalesce('NF ' || p.number, 'sem nota'), 'Compras de material', s.name, p.total,
           coalesce(p.issued_on, (p.posted_at at time zone ${tz})::date), p.id, ${ctx.userId}
      from erp.purchases p join erp.suppliers s on s.id = p.supplier_id
     where p.status = 'lancada' and p.total > 0
       and not exists (select 1 from erp.fin_entries e where e.purchase_id = p.id and e.status <> 'cancelado')
    on conflict do nothing`);
  return acc;
}

// ---------------------------------------------------------------- consultas

export type EntryRow = Awaited<ReturnType<typeof financeOverview>>["entries"][number];

export async function financeOverview(actor: Actor, f: { view?: "receber" | "pagar" | "liquidados" } = {}) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const acc = await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const in30 = addDays(today, 30);
    const [t] = await tx.execute(sql`
      select
        coalesce(sum(amount - fee) filter (where direction = 'receber' and status = 'aberto'), 0)::text as rec_open,
        coalesce(sum(amount - fee) filter (where direction = 'receber' and status = 'aberto' and due_on < ${today}::date), 0)::text as rec_late,
        count(*) filter (where direction = 'receber' and status = 'aberto' and due_on < ${today}::date)::int as rec_late_n,
        coalesce(sum(amount - fee) filter (where direction = 'receber' and status = 'aberto' and due_on between ${today}::date and ${in30}::date), 0)::text as rec_30,
        coalesce(sum(amount) filter (where direction = 'pagar' and status = 'aberto'), 0)::text as pay_open,
        coalesce(sum(amount) filter (where direction = 'pagar' and status = 'aberto' and due_on < ${today}::date), 0)::text as pay_late,
        count(*) filter (where direction = 'pagar' and status = 'aberto' and due_on < ${today}::date)::int as pay_late_n,
        coalesce(sum(amount) filter (where direction = 'pagar' and status = 'aberto' and due_on between ${today}::date and ${in30}::date), 0)::text as pay_30
      from erp.fin_entries`) as unknown as [Record<string, string | number>];
    const bal = await tx.execute(sql`
      select a.id, coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end)
             filter (where e.status = 'liquidado'), 0)::text as moved
        from erp.fin_accounts a left join erp.fin_entries e on e.account_id = a.id
       where a.archived_at is null group by a.id`) as unknown as { id: string; moved: string }[];
    const accounts = acc.map((a) => ({ ...a, balance: parseMoney(a.openingBalance) + parseMoney(bal.find((b) => b.id === a.id)?.moved ?? "0") }));
    const view = f.view ?? "receber";
    const where = view === "liquidados" ? eq(finEntries.status, "liquidado")
      : and(eq(finEntries.status, "aberto"), eq(finEntries.direction, view));
    const entries = await tx.select({ e: finEntries, account: finAccounts.name, orderNumber: orders.number, orderStatus: orders.status })
      .from(finEntries).leftJoin(finAccounts, eq(finAccounts.id, finEntries.accountId)).leftJoin(orders, eq(orders.id, finEntries.orderId))
      .where(where).orderBy(view === "liquidados" ? desc(finEntries.settledOn) : asc(finEntries.dueOn), asc(finEntries.createdAt)).limit(300);
    const m = (k: string) => parseMoney(String(t[k]));
    return {
      today, accounts, entries, view,
      totals: {
        cash: accounts.reduce((s, a) => s + a.balance, 0n),
        recOpen: m("rec_open"), recLate: m("rec_late"), recLateN: Number(t.rec_late_n), rec30: m("rec_30"),
        payOpen: m("pay_open"), payLate: m("pay_late"), payLateN: Number(t.pay_late_n), pay30: m("pay_30"),
      },
    };
  });
}

// ---------------------------------------------------------------- lançamentos manuais

const money = (label: string) => z.union([z.string(), z.number()]).transform((v, c): Cents => {
  try { const x = parseMoney(v); if (x <= 0n) throw new Error(); return x; }
  catch { c.addIssue({ code: "custom", message: `${label}: valor maior que zero.` }); return z.NEVER; }
});
const dateStr = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

export const entrySchema = z.object({
  direction: z.enum(["receber", "pagar"]),
  description: z.string().trim().min(2, "Descreva o lançamento.").max(200),
  category: z.string().trim().min(2, "Escolha a categoria.").max(60),
  counterparty: z.string().trim().max(160).optional().transform((v) => v || null),
  amount: money("Valor"),
  dueOn: dateStr,
  repeatMonths: z.coerce.number().int().min(1).max(24).default(1),   // despesa fixa: repete todo mês
  settleNow: z.boolean().default(false),
  accountId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
});

export async function createEntry(actor: Actor, input: z.input<typeof entrySchema>) {
  const d = parseOrThrow(entrySchema, input);
  if (d.settleNow && !d.accountId) throw new DomainError("validation", "Escolha a conta.", { accountId: "Escolha a conta." });
  if (d.settleNow && d.repeatMonths > 1) throw new DomainError("validation", "Lançamento repetido não pode nascer pago (só o primeiro).");
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    await accountsTx(tx, ctx.orgId);
    const rows = Array.from({ length: d.repeatMonths }, (_, i) => {
      const [y, mo, da] = d.dueOn.split("-").map(Number);
      const due = new Date(Date.UTC(y, mo - 1 + i, 1));
      const last = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate();
      const dueOn = `${due.getUTCFullYear()}-${String(due.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(da, last)).padStart(2, "0")}`;
      return {
        orgId: ctx.orgId, direction: d.direction, status: d.settleNow ? "liquidado" as const : "aberto" as const,
        description: d.repeatMonths > 1 ? `${d.description} (${i + 1}/${d.repeatMonths})` : d.description,
        category: d.category, counterparty: d.counterparty, amount: toDecimalString(d.amount), dueOn,
        settledOn: d.settleNow ? d.dueOn : null, accountId: d.settleNow ? d.accountId : null, notes: d.notes, createdBy: ctx.userId,
      };
    });
    const saved = await tx.insert(finEntries).values(rows).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.created", entityType: "fin_entry", entityId: saved[0].id,
      data: { direction: d.direction, amount: toDecimalString(d.amount), repeat: d.repeatMonths }, ip: actor.ip });
    return saved;
  });
}

export const settleSchema = z.object({
  ids: z.array(z.uuid()).min(1, "Escolha pelo menos um lançamento.").max(300),
  settledOn: dateStr,
  accountId: z.uuid("Escolha a conta."),
  received: z.union([z.string(), z.number()]).optional(),   // só para um lançamento: valor que entrou/saiu de fato
  paymentMethod: z.union([z.literal(""), z.enum(PAYMENT_FORMS)]).optional().transform((v) => v || null),
  paymentDetail: z.string().trim().max(120, "Detalhe: até 120 caracteres.").optional().transform((v) => v || null),
});

/** Baixa (liquida) um ou vários lançamentos na mesma data e conta. */
export async function settleEntries(actor: Actor, input: z.input<typeof settleSchema>) {
  const d = parseOrThrow(settleSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    if (d.settledOn > addDays(todayIn(ctx.timezone), 0)) throw new DomainError("validation", "A data não pode ser no futuro.");
    const rows = await tx.select().from(finEntries).where(inArray(finEntries.id, d.ids)).for("update");
    if (rows.length !== d.ids.length) throw new DomainError("not_found", "Lançamento não encontrado.");
    if (rows.some((r) => r.status !== "aberto")) throw new DomainError("invalid_state", "Algum lançamento escolhido já não está em aberto.");
    for (const r of rows) {
      let fee = r.fee;
      let amountOut = r.amount;
      let notes = r.notes;
      let rec: bigint | null = null;
      if (d.received !== undefined && String(d.received).trim() !== "" && rows.length === 1) {
        try { rec = parseMoney(String(d.received)); } catch { rec = -1n; }
        if (rec <= 0n) throw new DomainError("validation", "Valor inválido.", { received: "Valor inválido." });
      }
      if (rec !== null) {
        const amount = parseMoney(r.amount);
        if (r.direction === "receber") {
          if (rec > amount) throw new DomainError("validation", "Entrou mais que o valor do lançamento: ajuste o valor do pedido.", { received: "Maior que o lançamento." });
          fee = toDecimalString(amount - rec);
        } else if (rec > amount) {   // pagou a mais: a diferença é juros/multa
          fee = toDecimalString(rec - amount);
        } else if (rec < amount) {   // pagou a menos: desconto
          amountOut = toDecimalString(rec);
          notes = [notes, `Desconto de ${toDecimalString(amount - rec).replace(".", ",")} (valor original ${r.amount.replace(".", ",")})`].filter(Boolean).join(" · ");
        }
      }
      await tx.update(finEntries).set({ status: "liquidado", settledOn: d.settledOn, accountId: d.accountId, fee, amount: amountOut, notes,
        paymentMethod: d.paymentMethod, paymentDetail: d.paymentDetail }).where(eq(finEntries.id, r.id));
      if (r.orderId) {   // a prazo: o pedido passa a constar como pago
        await tx.update(orders).set({ paidAt: sql`coalesce(paid_at, (${d.settledOn}::date + time '12:00') at time zone ${ctx.timezone})`,
          paymentMethod: sql`coalesce(payment_method, 'recebido no financeiro')` }).where(eq(orders.id, r.orderId));
      }
    }
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.settled", entityType: "fin_entry", entityId: d.ids[0],
      data: { ids: d.ids, settledOn: d.settledOn, accountId: d.accountId, paymentMethod: d.paymentMethod, paymentDetail: d.paymentDetail, received: d.received ?? null }, ip: actor.ip });
    return rows.length;
  });
}

export async function reopenEntry(actor: Actor, id: string) {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(finEntries).where(eq(finEntries.id, id)).for("update");
    if (!r || r.status !== "liquidado") throw new DomainError("invalid_state", "Só dá para desfazer a baixa de um lançamento liquidado.");
    // desfaz também o desconto dado na baixa (volta ao valor original anotado)
    const disc = /\s*(?:· )?Desconto de [\d.,]+ \(valor original ([\d.,]+)\)/.exec(r.notes ?? "");
    const amount = disc ? disc[1].replace(",", ".") : r.amount;
    const notes = disc ? (r.notes ?? "").replace(disc[0], "").replace(/^ · /, "").trim() || null : r.notes;
    await tx.update(finEntries).set({ status: "aberto", settledOn: null, accountId: r.accountId && r.orderId ? r.accountId : null, autoSettle: false,
      paymentMethod: null, paymentDetail: null, amount, notes, fee: r.direction === "pagar" ? "0" : r.fee })
      .where(eq(finEntries.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.reopened", entityType: "fin_entry", entityId: id, ip: actor.ip });
  });
}

export async function updateEntryDue(actor: Actor, id: string, dueOn: string) {
  const due = parseOrThrow(dateStr, dueOn);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [r] = await tx.update(finEntries).set({ dueOn: due }).where(and(eq(finEntries.id, id), eq(finEntries.status, "aberto"))).returning();
    if (!r) throw new DomainError("invalid_state", "Lançamento não está em aberto.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.due", entityType: "fin_entry", entityId: id, data: { dueOn: due }, ip: actor.ip });
  });
}

/** Cancela lançamento manual. O que vem de pedido/compra se desfaz cancelando o pedido/compra. */
export async function cancelEntry(actor: Actor, id: string) {
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(finEntries).where(eq(finEntries.id, id)).for("update");
    if (!r) throw new DomainError("not_found", "Lançamento não encontrado.");
    if (r.orderId || r.purchaseId) throw new DomainError("invalid_state", "Este lançamento vem de um pedido ou compra: cancele lá.");
    if (r.status === "cancelado") return;
    await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date() }).where(eq(finEntries.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.canceled", entityType: "fin_entry", entityId: id, ip: actor.ip });
  });
}

// ---------------------------------------------------------------- contas

export const accountSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome à conta.").max(60),
  kind: z.enum(["banco", "carteira", "dinheiro", "marketplace"]),
  openingBalance: z.union([z.string(), z.number()]).optional().transform((v, c) => {
    const t = v === undefined ? "" : String(v).trim();
    if (!t) return "0.00";
    const neg = t.startsWith("-");
    try { return `${neg ? "-" : ""}${toDecimalString(parseMoney(neg ? t.slice(1) : t))}`; }
    catch { c.addIssue({ code: "custom", message: "Saldo inválido." }); return z.NEVER; }
  }),
  openingOn: z.union([z.literal(""), dateStr]).optional().transform((v) => v || null),
});

export async function saveAccount(actor: Actor, id: string | null, input: z.input<typeof accountSchema>) {
  const d = parseOrThrow(accountSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const values = { name: d.name, kind: d.kind, openingBalance: d.openingBalance, openingOn: d.openingOn };
    const [a] = id
      ? await tx.update(finAccounts).set(values).where(eq(finAccounts.id, id)).returning()
      : await tx.insert(finAccounts).values({ orgId: ctx.orgId, ...values }).returning();
    if (!a) throw new DomainError("not_found", "Conta não encontrada.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "fin.account.updated" : "fin.account.created", entityType: "fin_account",
      entityId: a.id, data: values, ip: actor.ip });
    return a;
  });
}

