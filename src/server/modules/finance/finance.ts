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
import { resolveCounterpartyTx } from "@/server/modules/finance/counterparty";
import { invoiceDueFor, openInvoicesTx } from "@/server/modules/finance/cards";

const CARD_MSG = "Compra no cartão de crédito: use “Despesa no cartão”, que já põe na fatura certa.";
async function assertNotCard(tx: Tx, accountId: string | null) {
  if (!accountId) return;
  const [a] = await tx.select({ kind: finAccounts.kind }).from(finAccounts).where(eq(finAccounts.id, accountId));
  if (a?.kind === "cartao") throw new DomainError("validation", CARD_MSG, { accountId: "Escolha uma conta (não um cartão)." });
}

export const RECEIVE_CATEGORIES = ["Vendas", "Vendas consignado", "Outras receitas", "Aporte do sócio"] as const;
export const SHIPPING_LABEL_CATEGORY = "Frete de entrega (etiquetas)";
export const PAY_CATEGORIES = ["Compras de material", "Embalagem", "Frete e envio", SHIPPING_LABEL_CATEGORY, "Tarifas de venda", "Marketing e anúncios",
  "Comissões de Embaixadores", "Marketing · Embaixadores", "Marketing · Arca do Embaixador", "Ferramentas e sistemas", "Contador", "Impostos", "Equipamentos", "Retirada do sócio", "Outras despesas"] as const;
/** Como foi pago/recebido (fica gravado na baixa). */
export const PAYMENT_FORMS = ["Pix", "Boleto", "Cartão de crédito", "Cartão de débito", "Transferência", "Dinheiro", "Débito automático", "Outro"] as const;
export const ACCOUNT_KINDS = { banco: "Banco", carteira: "Carteira digital", dinheiro: "Dinheiro", marketplace: "Marketplace", cartao: "Cartão de crédito" } as const;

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
      // Mercado Livre só libera depois da entrega: a data é estimativa, a baixa é conferida (tela Mercado Livre)
      autoSettle: marketplace && !!paidDay && o.channel !== "mercado_livre", createdBy: ctx.userId,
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
  // 6) etiquetas de envio (Melhor Envio): despesa já paga pela carteira; cancelada → cancela a despesa (o valor volta à carteira)
  const labels = await tx.execute(sql`
    select s.id, s.price::text as price, s.carrier, s.service, s.created_at, o.number
      from erp.shipments s join erp.orders o on o.id = s.order_id
     where s.status = 'gerada' and s.price > 0
       and not exists (select 1 from erp.fin_entries e where e.shipment_id = s.id and e.status <> 'cancelado')`) as unknown as
    { id: string; price: string; carrier: string; service: string; created_at: Date; number: number }[];
  if (labels.length) {
    let wallet = acc.find((a) => a.name.toLowerCase() === "carteira melhor envio");
    if (!wallet) {
      [wallet] = await tx.insert(finAccounts).values({ orgId: ctx.orgId, name: "Carteira Melhor Envio", kind: "carteira" }).returning();
      acc.push(wallet);
    }
    for (const l of labels) {
      const d = day(new Date(l.created_at), tz)!;
      await tx.insert(finEntries).values({
        orgId: ctx.orgId, direction: "pagar", status: "liquidado", description: `Etiqueta P${String(l.number).padStart(5, "0")} · ${l.carrier} ${l.service}`.slice(0, 200),
        category: SHIPPING_LABEL_CATEGORY, counterparty: "Melhor Envio", amount: l.price, dueOn: d, settledOn: d, accountId: wallet.id,
        paymentMethod: "Saldo da carteira", shipmentId: l.id, createdBy: ctx.userId,
      }).onConflictDoNothing();
    }
  }
  await tx.execute(sql`
    update erp.fin_entries e set status = 'cancelado', canceled_at = now()
      from erp.shipments s where e.shipment_id = s.id and s.status = 'cancelada' and e.status <> 'cancelado'`);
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
    // faturas de cartão em aberto entram no "a pagar" pelo vencimento da fatura
    const inv = await openInvoicesTx(tx);
    const invSum = (p: (x: (typeof inv)[number]) => boolean) => inv.filter(p).reduce((a, x) => a + x.open, 0n);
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
        cash: accounts.filter((a) => a.kind !== "cartao").reduce((s, a) => s + a.balance, 0n),
        recOpen: m("rec_open"), recLate: m("rec_late"), recLateN: Number(t.rec_late_n), rec30: m("rec_30"),
        payOpen: m("pay_open") + invSum(() => true), payLate: m("pay_late") + invSum((x) => x.dueOn < today),
        payLateN: Number(t.pay_late_n) + inv.filter((x) => x.dueOn < today).length,
        pay30: m("pay_30") + invSum((x) => x.dueOn >= today && x.dueOn <= in30),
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
  counterpartyNew: z.boolean().default(false),   // "é outro fornecedor": grava mesmo parecido com um existente
  amount: money("Valor"),
  dueOn: dateStr,
  repeatMonths: z.coerce.number().int().min(1).max(24).default(1),   // despesa fixa: repete o MESMO valor todo mês
  installments: z.coerce.number().int().min(1, "Mínimo 1 parcela.").max(48, "Até 48 parcelas.").default(1),   // divide o valor em N meses
  settleNow: z.boolean().default(false),
  accountId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  paymentMethod: z.union([z.literal(""), z.enum(PAYMENT_FORMS)]).optional().transform((v) => v || null),
  paymentDetail: z.string().trim().max(120, "Detalhe: até 120 caracteres.").optional().transform((v) => v || null),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
});

/** Mesmo dia em outro mês (31/01 + 1 mês = 28/02). */
function plusMonths(day: string, i: number) {
  const [y, mo, da] = day.split("-").map(Number);
  const due = new Date(Date.UTC(y, mo - 1 + i, 1));
  const last = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate();
  return `${due.getUTCFullYear()}-${String(due.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(da, last)).padStart(2, "0")}`;
}

export async function createEntry(actor: Actor, input: z.input<typeof entrySchema>) {
  const d = parseOrThrow(entrySchema, input);
  if (d.repeatMonths > 1 && d.installments > 1) throw new DomainError("validation", "Escolha parcelado OU repetir todo mês, não os dois.");
  const n = Math.max(d.repeatMonths, d.installments);
  if (d.settleNow && !d.accountId) throw new DomainError("validation", "Escolha a conta.", { accountId: "Escolha a conta." });
  if (d.settleNow && n > 1) throw new DomainError("validation", "Lançamento em várias vezes não pode nascer pago: lance e dê baixa na primeira.");
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    await accountsTx(tx, ctx.orgId);
    if (d.settleNow) await assertNotCard(tx, d.accountId);
    const counterparty = await resolveCounterpartyTx(tx, ctx.orgId, d.direction, d.counterparty, d.counterpartyNew);
    // parcelado: divide em centavos; a diferença do arredondamento vai na primeira parcela
    const each = d.installments > 1 ? d.amount / BigInt(d.installments) : d.amount;
    const first = d.installments > 1 ? d.amount - each * BigInt(d.installments - 1) : d.amount;
    const rows = Array.from({ length: n }, (_, i) => ({
      orgId: ctx.orgId, direction: d.direction, status: d.settleNow ? "liquidado" as const : "aberto" as const,
      description: n > 1 ? `${d.description} (${i + 1}/${n})` : d.description,
      category: d.category, counterparty, amount: toDecimalString(i === 0 ? first : each), dueOn: plusMonths(d.dueOn, i),
      settledOn: d.settleNow ? d.dueOn : null, accountId: d.settleNow ? d.accountId : null, notes: d.notes, createdBy: ctx.userId,
      paymentMethod: d.settleNow ? d.paymentMethod : null, paymentDetail: d.settleNow ? d.paymentDetail : null,
    }));
    if (d.settleNow && d.dueOn > todayIn(ctx.timezone)) throw new DomainError("validation", "Pago no futuro? Use a data de hoje ou anterior.", { dueOn: "Data no futuro." });
    const saved = await tx.insert(finEntries).values(rows).returning();
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.created", entityType: "fin_entry", entityId: saved[0].id,
      data: { direction: d.direction, amount: toDecimalString(d.amount), repeat: d.repeatMonths, installments: d.installments }, ip: actor.ip });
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
    await assertNotCard(tx, d.accountId);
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
    if (r.transferId) throw new DomainError("invalid_state", "É uma transferência entre contas: cancele a transferência.");
    if (r.cardDueOn) throw new DomainError("invalid_state", "Compra no cartão: edite ou cancele a compra.");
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
    if (r.status === "cancelado") return;
    if (r.transferId) {   // transferência: as duas pontas juntas
      await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date() }).where(eq(finEntries.transferId, r.transferId));
    } else {
      if (r.orderId || r.purchaseId) throw new DomainError("invalid_state", "Este lançamento vem de um pedido ou compra: cancele lá.");
      await tx.update(finEntries).set({ status: "cancelado", canceledAt: new Date() }).where(eq(finEntries.id, id));
    }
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
    if (id) {
      const [old] = await tx.select({ kind: finAccounts.kind }).from(finAccounts).where(eq(finAccounts.id, id));
      if (old?.kind === "cartao") throw new DomainError("invalid_state", "Cartão se edita em “Editar cartão”.");
    }
    const [a] = id
      ? await tx.update(finAccounts).set(values).where(eq(finAccounts.id, id)).returning()
      : await tx.insert(finAccounts).values({ orgId: ctx.orgId, ...values }).returning();
    if (!a) throw new DomainError("not_found", "Conta não encontrada.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "fin.account.updated" : "fin.account.created", entityType: "fin_account",
      entityId: a.id, data: values, ip: actor.ip });
    return a;
  });
}

// ---------------------------------------------------------------- edição

export const updateSchema = z.object({
  description: z.string().trim().min(2, "Descreva o lançamento.").max(200),
  category: z.string().trim().min(2, "Escolha a categoria.").max(60),
  counterparty: z.string().trim().max(160).optional().transform((v) => v || null),
  counterpartyNew: z.boolean().default(false),
  amount: z.union([z.string(), z.number()]).optional(),       // só em aberto e que não venha de pedido
  dueOn: dateStr,
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
  // só para liquidado
  settledOn: z.union([z.literal(""), dateStr]).optional().transform((v) => v || null),
  accountId: z.union([z.literal(""), z.uuid()]).optional().transform((v) => v || null),
  paymentMethod: z.union([z.literal(""), z.enum(PAYMENT_FORMS)]).optional().transform((v) => v || null),
  paymentDetail: z.string().trim().max(120, "Detalhe: até 120 caracteres.").optional().transform((v) => v || null),
});

/** Edita um lançamento. O que já foi pago muda data/conta/forma; o valor só muda em aberto (para pago: desfazer a baixa). */
export async function updateEntry(actor: Actor, id: string, input: z.input<typeof updateSchema>) {
  const d = parseOrThrow(updateSchema, input);
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(finEntries).where(eq(finEntries.id, id)).for("update");
    if (!r) throw new DomainError("not_found", "Lançamento não encontrado.");
    if (r.status === "cancelado") throw new DomainError("invalid_state", "Lançamento cancelado não se edita.");
    if (r.transferId) throw new DomainError("invalid_state", "Transferência: cancele e faça de novo.");
    const counterparty = d.counterparty === r.counterparty ? d.counterparty
      : await resolveCounterpartyTx(tx, ctx.orgId, r.direction, d.counterparty, d.counterpartyNew);
    const set: Partial<typeof finEntries.$inferInsert> = {
      description: d.description, category: d.category, counterparty, notes: d.notes, dueOn: d.dueOn, updatedAt: new Date(),
    };
    const amountTxt = d.amount === undefined ? "" : String(d.amount).trim();
    if (amountTxt) {
      let v: bigint;
      try { v = parseMoney(amountTxt); } catch { v = 0n; }
      if (v <= 0n) throw new DomainError("validation", "Valor inválido.", { amount: "Valor maior que zero." });
      if (toDecimalString(v) !== r.amount) {
        if (r.status !== "aberto") throw new DomainError("invalid_state", "Para mudar o valor de algo já pago, desfaça a baixa primeiro.", { amount: "Desfaça a baixa antes." });
        if (r.orderId) throw new DomainError("invalid_state", "O valor vem do pedido: ajuste no pedido.", { amount: "Vem do pedido." });
        if (v < parseMoney(r.fee)) throw new DomainError("validation", "Valor menor que a tarifa.", { amount: "Menor que a tarifa." });
        set.amount = toDecimalString(v);
      }
    }
    if (r.status === "liquidado" && r.cardDueOn) {
      // compra no cartão: fica no cartão; mudar a data de uma compra à vista muda a fatura
      if (!d.settledOn) throw new DomainError("validation", "Informe a data da compra.", { settledOn: "Obrigatório." });
      if (d.settledOn > todayIn(ctx.timezone)) throw new DomainError("validation", "A data não pode ser no futuro.", { settledOn: "No futuro." });
      set.dueOn = r.dueOn;
      if (d.settledOn !== r.settledOn) {
        if (/\(\d+\/\d+\)$/.test(r.description)) throw new DomainError("invalid_state", "Compra parcelada: para mudar a data, cancele as parcelas e lance de novo.", { settledOn: "Parcelada." });
        const [c] = await tx.select().from(finAccounts).where(eq(finAccounts.id, r.accountId!));
        const due = invoiceDueFor(d.settledOn, c.closingDay ?? 1, c.dueDay ?? 10);
        Object.assign(set, { settledOn: d.settledOn, cardDueOn: due, dueOn: due });
      }
    } else if (r.status === "liquidado") {
      if (!d.settledOn) throw new DomainError("validation", "Informe a data do pagamento.", { settledOn: "Obrigatório." });
      if (d.settledOn > todayIn(ctx.timezone)) throw new DomainError("validation", "A data não pode ser no futuro.", { settledOn: "No futuro." });
      if (!d.accountId) throw new DomainError("validation", "Escolha a conta.", { accountId: "Escolha a conta." });
      await assertNotCard(tx, d.accountId);
      Object.assign(set, { settledOn: d.settledOn, accountId: d.accountId, paymentMethod: d.paymentMethod, paymentDetail: d.paymentDetail });
    }
    await tx.update(finEntries).set(set).where(eq(finEntries.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.entry.updated", entityType: "fin_entry", entityId: id,
      data: { before: { description: r.description, category: r.category, amount: r.amount, dueOn: r.dueOn, settledOn: r.settledOn, accountId: r.accountId },
        after: set }, ip: actor.ip });
  });
}

// ---------------------------------------------------------------- transferência entre contas

export const TRANSFER_CATEGORY = "Transferência entre contas";

export const transferSchema = z.object({
  fromId: z.uuid("Escolha a conta de origem."),
  toId: z.uuid("Escolha a conta de destino."),
  amount: money("Valor"),
  on: dateStr,
  notes: z.string().trim().max(200).optional().transform((v) => v || null),
});

/** Ex.: saque do Mercado Pago para o Banco. Duas pontas liquidadas, ligadas pelo transfer_id. */
export async function createTransfer(actor: Actor, input: z.input<typeof transferSchema>) {
  const d = parseOrThrow(transferSchema, input);
  if (d.fromId === d.toId) throw new DomainError("validation", "Origem e destino são a mesma conta.", { toId: "Escolha outra conta." });
  return runAs(actor, "finance.manage", async (tx, ctx) => {
    if (d.on > todayIn(ctx.timezone)) throw new DomainError("validation", "A data não pode ser no futuro.", { on: "No futuro." });
    const acc = await accountsTx(tx, ctx.orgId);
    const from = acc.find((a) => a.id === d.fromId), to = acc.find((a) => a.id === d.toId);
    if (!from || !to) throw new DomainError("not_found", "Conta não encontrada.");
    const [{ id: transferId }] = await tx.execute(sql`select gen_random_uuid() as id`) as unknown as [{ id: string }];
    const base = { orgId: ctx.orgId, status: "liquidado" as const, category: TRANSFER_CATEGORY, amount: toDecimalString(d.amount),
      dueOn: d.on, settledOn: d.on, notes: d.notes, createdBy: ctx.userId, transferId, paymentMethod: "Transferência" };
    await tx.insert(finEntries).values([
      { ...base, direction: "pagar" as const, description: `Transferência para ${to.name}`, accountId: from.id, counterparty: to.name },
      { ...base, direction: "receber" as const, description: `Transferência de ${from.name}`, accountId: to.id, counterparty: from.name },
    ]);
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "fin.transfer.created", entityType: "fin_entry", entityId: transferId,
      data: { from: from.name, to: to.name, amount: toDecimalString(d.amount), on: d.on }, ip: actor.ip });
    return transferId;
  });
}

// ---------------------------------------------------------------- lista por mês (tela principal)

export type EntryStatusFilter = "vencidos" | "hoje" | "avencer" | "liquidados";
export type EntryFilter = {
  month?: string;                       // AAAA-MM (padrão: mês atual)
  dir?: "receber" | "pagar";
  st?: EntryStatusFilter;
  q?: string; category?: string; accountId?: string;
};

const monthBounds = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { start: `${m}-01`, end: `${m}-${String(last).padStart(2, "0")}` };
};

/**
 * Lançamentos do mês: em aberto pela data de VENCIMENTO, pagos/recebidos pela data do PAGAMENTO.
 * Os "Vencidos" pegam qualquer mês (conta atrasada não some ao virar o mês). Transferências ficam só no extrato.
 * Os totalizadores usam os mesmos filtros (menos a situação) e servem de filtro.
 */
export async function listEntries(actor: Actor, f: EntryFilter = {}) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const acc = await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const month = f.month && /^\d{4}-\d{2}$/.test(f.month) ? f.month : today.slice(0, 7);
    const { start, end } = monthBounds(month);
    const base = [sql`e.status <> 'cancelado'`, sql`e.transfer_id is null`];
    if (f.dir) base.push(sql`e.direction = ${f.dir}::erp.fin_direction`);
    if (f.category) base.push(sql`e.category = ${f.category}`);
    if (f.accountId) base.push(sql`e.account_id = ${f.accountId}::uuid`);
    const q = f.q?.trim();
    if (q) {
      const like = `%${q}%`;
      const n = Number(q.replace(/^p0*/i, ""));
      base.push(sql`(e.description ilike ${like} or e.counterparty ilike ${like} or e.notes ilike ${like} or e.payment_detail ilike ${like}
        ${Number.isInteger(n) && n > 0 ? sql`or o.number = ${n}` : sql``})`);
    }
    const cond = {
      vencidos: sql`e.status = 'aberto' and e.due_on < ${today}::date`,
      hoje: sql`e.status = 'aberto' and e.due_on = ${today}::date`,
      avencer: sql`e.status = 'aberto' and e.due_on > ${today}::date and e.due_on between ${start}::date and ${end}::date`,
      liquidados: sql`e.status = 'liquidado' and e.settled_on between ${start}::date and ${end}::date`,
      mes: sql`((e.status = 'aberto' and e.due_on between ${start}::date and ${end}::date)
             or (e.status = 'liquidado' and e.settled_on between ${start}::date and ${end}::date))`,
    };
    // busca sem situação escolhida procura em todos os meses ("onde está aquele lançamento?")
    const scope = f.st ? cond[f.st] : q ? sql`true` : cond.mes;
    const where = sql.join([...base, scope], sql` and `);
    const baseWhere = sql.join(base, sql` and `);
    // valor que conta: a receber = líquido (bruto − tarifa); a pagar = bruto + juros
    const val = sql`case when e.direction = 'receber' then e.amount - e.fee else e.amount + e.fee end`;
    const [chips] = await tx.execute(sql`
      select
        count(*) filter (where ${cond.vencidos})::int as vencidos_n,
        coalesce(sum(${val}) filter (where ${cond.vencidos} and e.direction = 'receber'), 0)::text as vencidos_in,
        coalesce(sum(${val}) filter (where ${cond.vencidos} and e.direction = 'pagar'), 0)::text as vencidos_out,
        count(*) filter (where ${cond.hoje})::int as hoje_n,
        coalesce(sum(${val}) filter (where ${cond.hoje} and e.direction = 'receber'), 0)::text as hoje_in,
        coalesce(sum(${val}) filter (where ${cond.hoje} and e.direction = 'pagar'), 0)::text as hoje_out,
        count(*) filter (where ${cond.avencer})::int as avencer_n,
        coalesce(sum(${val}) filter (where ${cond.avencer} and e.direction = 'receber'), 0)::text as avencer_in,
        coalesce(sum(${val}) filter (where ${cond.avencer} and e.direction = 'pagar'), 0)::text as avencer_out,
        count(*) filter (where ${cond.liquidados})::int as liquidados_n,
        coalesce(sum(${val}) filter (where ${cond.liquidados} and e.direction = 'receber'), 0)::text as liquidados_in,
        coalesce(sum(${val}) filter (where ${cond.liquidados} and e.direction = 'pagar'), 0)::text as liquidados_out,
        count(*) filter (where ${cond.mes})::int as mes_n
      from erp.fin_entries e left join erp.orders o on o.id = e.order_id where ${baseWhere}`) as unknown as [Record<string, string | number>];
    const rows = await tx.execute(sql`
      select e.id, e.direction::text as direction, e.status::text as status, e.description, e.category, e.counterparty,
             e.amount::text as amount, e.fee::text as fee, e.due_on::text as due_on, e.settled_on::text as settled_on,
             e.account_id, a.name as account_name, e.order_id, e.purchase_id, e.notes, e.payment_method, e.payment_detail, e.auto_settle,
             o.number as order_number, a.kind as account_kind, e.card_due_on::text as card_due_on
        from erp.fin_entries e
        left join erp.fin_accounts a on a.id = e.account_id
        left join erp.orders o on o.id = e.order_id
       where ${where}
       order by coalesce(o.created_at, e.created_at) desc, e.created_at desc   -- o mais recente sempre no topo (pedido do Daniel em 07/12)
       limit 1000`) as unknown as {
      id: string; direction: "receber" | "pagar"; status: "aberto" | "liquidado"; description: string; category: string; counterparty: string | null;
      amount: string; fee: string; due_on: string; settled_on: string | null; account_id: string | null; account_name: string | null;
      order_id: string | null; purchase_id: string | null; notes: string | null; payment_method: string | null; payment_detail: string | null;
      auto_settle: boolean; order_number: number | null; account_kind: string | null; card_due_on: string | null }[];
    const cats = await tx.execute(sql`select distinct category from erp.fin_entries where status <> 'cancelado' and transfer_id is null order by 1`) as unknown as { category: string }[];
    const value = (r: (typeof rows)[number]) => r.direction === "receber" ? parseMoney(r.amount) - parseMoney(r.fee) : parseMoney(r.amount) + parseMoney(r.fee);
    const m = (k: string) => parseMoney(String(chips[k]));
    return {
      today, month, accounts: acc, categories: cats.map((c) => c.category),
      rows: rows.map((r) => ({ ...r, value: value(r) })),
      chips: {
        ...Object.fromEntries((["vencidos", "hoje", "avencer", "liquidados"] as const).map((k) => [k, {
          n: Number(chips[`${k}_n`]), in: m(`${k}_in`), out: m(`${k}_out`), v: m(`${k}_in`) + m(`${k}_out`) }])) as
          Record<"vencidos" | "hoje" | "avencer" | "liquidados", { n: number; in: bigint; out: bigint; v: bigint }>,
        mes: { n: Number(chips.mes_n) },
      },
      totals: {
        in: rows.filter((r) => r.direction === "receber").reduce((a, r) => a + value(r), 0n),
        out: rows.filter((r) => r.direction === "pagar").reduce((a, r) => a + value(r), 0n),
      },
    };
  });
}

/** Saldo de cada conta (inicial + tudo que foi baixado nela, inclusive transferências). */
export async function accountBalances(actor: Actor) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const acc = await accountsTx(tx, ctx.orgId);
    const bal = await tx.execute(sql`
      select a.id, coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end)
             filter (where e.status = 'liquidado'), 0)::text as moved,
             coalesce(sum(case when e.direction = 'receber' then e.amount - e.fee else 0 end) filter (where e.status = 'aberto'), 0)::text as incoming
        from erp.fin_accounts a left join erp.fin_entries e on e.account_id = a.id
       where a.archived_at is null group by a.id`) as unknown as { id: string; moved: string; incoming: string }[];
    return acc.map((a) => {
      const b = bal.find((x) => x.id === a.id);
      return { ...a, balance: parseMoney(a.openingBalance) + parseMoney(b?.moved ?? "0"), incoming: parseMoney(b?.incoming ?? "0") };
    });
  });
}

// ---------------------------------------------------------------- extrato da conta

/** Extrato do mês: saldo anterior, cada entrada/saída com saldo depois dela, saldo final; e o que ainda vai cair nela. */
export async function accountStatement(actor: Actor, accountId: string, monthIn?: string) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    await syncFromOperations(tx, ctx);
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, accountId));
    if (!a) throw new DomainError("not_found", "Conta não encontrada.");
    const today = todayIn(ctx.timezone);
    const month = monthIn && /^\d{4}-\d{2}$/.test(monthIn) ? monthIn : today.slice(0, 7);
    const { start, end } = monthBounds(month);
    const signed = sql`case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end`;
    const [{ before }] = await tx.execute(sql`
      select coalesce(sum(${signed}), 0)::text as before from erp.fin_entries e
       where e.account_id = ${accountId}::uuid and e.status = 'liquidado' and e.settled_on < ${start}::date`) as unknown as [{ before: string }];
    const rows = await tx.execute(sql`
      select e.id, e.direction::text as direction, e.description, e.category, e.counterparty, e.settled_on::text as settled_on,
             e.amount::text as amount, e.fee::text as fee, (${signed})::text as signed, e.payment_method, e.payment_detail,
             e.order_id, e.transfer_id
        from erp.fin_entries e
       where e.account_id = ${accountId}::uuid and e.status = 'liquidado' and e.settled_on between ${start}::date and ${end}::date
       order by e.settled_on, e.created_at`) as unknown as {
      id: string; direction: "receber" | "pagar"; description: string; category: string; counterparty: string | null; settled_on: string;
      amount: string; fee: string; signed: string; payment_method: string | null; payment_detail: string | null; order_id: string | null; transfer_id: string | null }[];
    const pending = await tx.execute(sql`
      select coalesce(sum(e.amount - e.fee), 0)::text as v, count(*)::int as n from erp.fin_entries e
       where e.account_id = ${accountId}::uuid and e.status = 'aberto' and e.direction = 'receber'`) as unknown as [{ v: string; n: number }];
    const opening = parseMoney(a.openingBalance);
    let running = opening + parseMoney(before);
    const startBalance = running;
    const lines = rows.map((r) => { running += parseMoney(r.signed); return { ...r, value: parseMoney(r.signed), balance: running }; });
    return {
      account: a, month, today, startBalance, endBalance: running, lines,
      inflow: lines.filter((l) => l.value > 0n).reduce((s2, l) => s2 + l.value, 0n),
      outflow: lines.filter((l) => l.value < 0n).reduce((s2, l) => s2 - l.value, 0n),
      pending: { value: parseMoney(pending[0].v), n: pending[0].n },
    };
  });
}

/**
 * Mercado Livre: o que está a liberar (pedido a pedido, pela previsão), atrasado e o saldo disponível na conta.
 * A baixa é feita quando o Mercado Livre libera de verdade (conferido no app ou no relatório), não pela data.
 */
export async function mercadoLivreBoard(actor: Actor) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    await syncFromOperations(tx, ctx);
    const today = todayIn(ctx.timezone);
    const [acc] = await tx.execute(sql`select a.id, a.name,
        coalesce((select sum(case when e.direction = 'receber' then e.amount - e.fee else -e.amount end) from erp.fin_entries e
                   where e.account_id = a.id and e.status = 'liquidado' and e.canceled_at is null), 0)::text as balance
      from erp.fin_accounts a where a.kind = 'marketplace' and a.name ilike '%mercado livre%' and a.archived_at is null order by a.created_at limit 1`) as unknown as [{ id: string; name: string; balance: string } | undefined];
    const rows = await tx.execute(sql`
      select e.id, e.description, e.counterparty, e.amount::text as amount, e.fee::text as fee, (e.amount - e.fee)::text as net, e.due_on::text as due,
             o.id as order_id, o.number, o.status::text as order_status, o.delivered_at, o.price_detail->>'situacaoMl' as ml_state
        from erp.fin_entries e join erp.orders o on o.id = e.order_id
       where o.channel = 'mercado_livre' and e.direction = 'receber' and e.status = 'aberto' and e.canceled_at is null
       order by e.due_on, o.number`) as unknown as { id: string; description: string; counterparty: string | null; amount: string; fee: string; net: string;
         due: string; order_id: string; number: number; order_status: string; delivered_at: Date | null; ml_state: string | null }[];
    const recent = await tx.execute(sql`
      select e.id, e.description, e.counterparty, (e.amount - e.fee)::text as net, e.settled_on::text as settled, o.number
        from erp.fin_entries e join erp.orders o on o.id = e.order_id
       where o.channel = 'mercado_livre' and e.direction = 'receber' and e.status = 'liquidado' and e.settled_on >= ${addDays(today, -30)}::date
       order by e.settled_on desc limit 20`) as unknown as { id: string; description: string; counterparty: string | null; net: string; settled: string; number: number }[];
    const sum = (xs: { net: string }[]) => xs.reduce((a, x) => a + parseMoney(x.net), 0n);
    const late = rows.filter((r) => r.due < today);
    return { today, account: acc ?? null, balance: parseMoney(acc?.balance ?? "0"), rows, pending: sum(rows), late: sum(late), lateCount: late.length, recent };
  });
}
