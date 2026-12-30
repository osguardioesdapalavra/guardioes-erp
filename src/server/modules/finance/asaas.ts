/**
 * Asaas, SÓ LEITURA (30/12). As cobranças e boletos são criados à mão no Asaas; aqui o ERP:
 *  1) lê as cobranças (GET /payments), os clientes delas (GET /customers/{id}) e o saldo (GET /finance/balance);
 *  2) liga cada cobrança à conta a receber do pedido (mesmo valor + mesmo CNPJ/CPF ou nome; ou à mão);
 *  3) quando o Asaas recebe (RECEIVED), dá baixa na conta "Asaas" com o líquido (a diferença vira tarifa).
 *
 * Segurança (o medo é alguém mexer no dinheiro):
 *  - este arquivo só sabe fazer GET: não existe código no ERP que crie, altere ou mova nada no Asaas;
 *  - a chave (ASAAS_API_KEY) é criada pelo Daniel só com permissão de LEITURA e fica só na variável de ambiente;
 *  - o host é fixo (produção ou sandbox): uma variável trocada não manda a chave para outro lugar;
 *  - qualquer saque pedido pela API é recusado pelo webhook de validação de saque (rota /api/integracoes/asaas/saque).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { asaasPayments, asaasSync, asaasTransactions, finAccounts, finEntries } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { parseMoney, toDecimalString } from "@/server/lib/money";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { settleEntries, syncFromOperations } from "@/server/modules/finance/finance";

const HOSTS = { producao: "https://api.asaas.com/v3", sandbox: "https://api-sandbox.asaas.com/v3" } as const;
const base = () => (process.env.ASAAS_AMBIENTE === "sandbox" ? HOSTS.sandbox : HOSTS.producao);
const key = () => (process.env.ASAAS_API_KEY ?? "").trim();
export const asaasConfigured = () => key().length >= 20;
export const ACCOUNT_NAME = "Asaas";

/** Cobrança como o Asaas devolve (só os campos usados). */
export type AsaasPayment = {
  id: string; customer?: string | null; value: number | string; netValue?: number | string | null; status: string;
  billingType?: string | null; dueDate?: string | null; paymentDate?: string | null; clientPaymentDate?: string | null;
  description?: string | null; externalReference?: string | null; invoiceUrl?: string | null; deleted?: boolean | null;
};
type AsaasCustomer = { id: string; name?: string | null; cpfCnpj?: string | null };
/** Linha do extrato (GET /financialTransactions) */
export type AsaasTransaction = { id: string; type?: string | null; value: number | string; date?: string | null; description?: string | null;
  paymentId?: string | null; payment?: string | null };

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Aguardando pagamento", OVERDUE: "Vencida", RECEIVED: "Recebida", CONFIRMED: "Confirmada (aguardando crédito)",
  RECEIVED_IN_CASH: "Marcada como recebida em dinheiro", REFUNDED: "Estornada", REFUND_REQUESTED: "Estorno pedido",
  CHARGEBACK_REQUESTED: "Contestação", AWAITING_RISK_ANALYSIS: "Em análise", DUNNING_REQUESTED: "Em negativação",
};
export const asaasStatusLabel = (s: string) => STATUS_LABEL[s] ?? s;
const OPEN = new Set(["PENDING", "OVERDUE", "AWAITING_RISK_ANALYSIS", "DUNNING_REQUESTED", "CONFIRMED"]);
const FORM: Record<string, string> = { BOLETO: "Boleto", PIX: "Pix", CREDIT_CARD: "Cartão de crédito", DEBIT_CARD: "Cartão de débito" };

/** O único jeito de o ERP falar com o Asaas: GET. */
async function asaasGet<T>(path: string, f: typeof fetch): Promise<T> {
  if (!path.startsWith("/") || path.includes("://")) throw new Error("caminho inválido");
  let res: Response;
  try {
    res = await f(`${base()}${path}`, { method: "GET", headers: { access_token: key(), accept: "application/json", "user-agent": "guardioes-erp" },
      signal: AbortSignal.timeout(15_000) });
  } catch { throw new DomainError("validation", "Não consegui falar com o Asaas agora. Tente de novo em alguns minutos."); }
  if (res.status === 401) throw new DomainError("validation", "O Asaas recusou a chave (desabilitada, vencida ou errada). Gere outra só de leitura.");
  if (res.status === 403) throw new DomainError("validation", "A chave não tem permissão de leitura para isso. Marque Leitura em Cobranças, Clientes e Extrato.");
  if (!res.ok) throw new DomainError("validation", `O Asaas respondeu com erro ${res.status}.`);
  return res.json() as Promise<T>;
}

const money = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v).toFixed(2));
const digits = (s: string | null | undefined) => (s ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();   // CNPJ alfanumérico (2026)
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Busca tudo no Asaas (sem tocar no banco). */
async function fetchAll(f: typeof fetch, since: string, knownCustomers: Set<string>, today: string) {
  const payments: AsaasPayment[] = [];
  for (let offset = 0; offset < 3000; offset += 100) {
    const page = await asaasGet<{ data: AsaasPayment[]; hasMore: boolean }>(`/payments?limit=100&offset=${offset}&dateCreated%5Bge%5D=${since}`, f);
    payments.push(...(page.data ?? []));
    if (!page.hasMore) break;
  }
  const customers = new Map<string, AsaasCustomer>();
  const want = [...new Set(payments.map((p) => p.customer).filter((c): c is string => !!c && !knownCustomers.has(c)))].slice(0, 300);
  for (const id of want) {
    if (!/^[A-Za-z0-9_]{3,60}$/.test(id)) continue;
    try { customers.set(id, await asaasGet<AsaasCustomer>(`/customers/${id}`, f)); } catch { /* sem nome: liga só à mão */ }
  }
  let balance: string | null = null;
  try { balance = money((await asaasGet<{ balance: number }>("/finance/balance", f)).balance); } catch { /* sem permissão de extrato */ }
  // extrato: as tarifas cobradas fora das cobranças (nota fiscal, notificações…) entram como despesa, conferidas aqui
  const statement: AsaasTransaction[] = [];
  try {
    for (let offset = 0; offset < 5000; offset += 100) {
      const page = await asaasGet<{ data: AsaasTransaction[]; hasMore: boolean }>(
        `/financialTransactions?startDate=${since}&finishDate=${today}&limit=100&offset=${offset}`, f);
      statement.push(...(page.data ?? []));
      if (!page.hasMore) break;
    }
  } catch { /* sem permissão de extrato: segue só com as cobranças */ }
  return { payments, customers, balance, statement };
}

/** Grava as cobranças (insere ou atualiza) e liga às contas a receber. */
async function ingestTx(tx: Tx, ctx: TenantCtx, payments: AsaasPayment[], customers: Map<string, AsaasCustomer>) {
  for (const p of payments) {
    if (!p?.id || !/^[A-Za-z0-9_]{3,60}$/.test(p.id) || money(p.value) === null) continue;
    const c = p.customer ? customers.get(p.customer) : undefined;
    const vals = {
      asaasCustomer: p.customer ?? null, value: money(p.value)!, netValue: money(p.netValue), status: String(p.status ?? "PENDING").slice(0, 40),
      billingType: p.billingType ?? null, dueDate: p.dueDate ?? null, paymentDate: p.paymentDate ?? p.clientPaymentDate ?? null,
      description: p.description?.slice(0, 300) ?? null, externalReference: p.externalReference?.slice(0, 100) ?? null,
      invoiceUrl: p.invoiceUrl && /^https:\/\/[a-z0-9.-]*asaas\.com\//.test(p.invoiceUrl) ? p.invoiceUrl : null, deleted: !!p.deleted, syncedAt: new Date(),
      ...(c ? { customerName: c.name?.slice(0, 200) ?? null, customerDoc: digits(c.cpfCnpj) || null } : {}),
    };
    await tx.insert(asaasPayments).values({ orgId: ctx.orgId, asaasId: p.id, ...vals })
      .onConflictDoUpdate({ target: [asaasPayments.orgId, asaasPayments.asaasId], set: vals });
  }
  // nome/CNPJ de cobranças do mesmo cliente que já conhecíamos
  await tx.execute(sql`update erp.asaas_payments p set customer_name = k.customer_name, customer_doc = k.customer_doc
      from (select distinct on (asaas_customer) asaas_customer, customer_name, customer_doc from erp.asaas_payments
             where customer_name is not null order by asaas_customer, synced_at desc) k
     where p.asaas_customer = k.asaas_customer and p.customer_name is null`);
  await syncFromOperations(tx, ctx);   // garante que os pedidos já viraram conta a receber
  await autoLinkTx(tx);
}

/** Liga sozinho quando só existe UMA conta a receber possível: mesmo valor e mesmo CNPJ/CPF (ou mesmo nome). */
async function autoLinkTx(tx: Tx) {
  const pend = await tx.select().from(asaasPayments).where(and(isNull(asaasPayments.finEntryId), eq(asaasPayments.deleted, false)));
  if (!pend.length) return;
  const cands = (await tx.execute(sql`
    select e.id, e.amount::text as amount, e.due_on::text as due, e.status::text as status, e.counterparty,
           c.doc, c.name, c.trade_name
      from erp.fin_entries e left join erp.orders o on o.id = e.order_id left join erp.customers c on c.id = o.customer_id
     where e.direction = 'receber' and e.canceled_at is null and e.transfer_id is null and e.status in ('aberto', 'liquidado')
       and not exists (select 1 from erp.asaas_payments a where a.fin_entry_id = e.id)`)) as unknown as
    { id: string; amount: string; due: string; status: string; counterparty: string | null; doc: string | null; name: string | null; trade_name: string | null }[];
  const used = new Set<string>();
  for (const p of pend) {
    if (["REFUNDED", "REFUND_REQUESTED", "CHARGEBACK_REQUESTED"].includes(p.status)) continue;
    const doc = digits(p.customerDoc);
    const nm = norm(p.customerName);
    const same = cands.filter((e) => !used.has(e.id) && parseMoney(e.amount) === parseMoney(p.value)
      && ((doc.length >= 11 && digits(e.doc) === doc) || (nm.length >= 4 && [e.name, e.trade_name, e.counterparty].some((n) => norm(n) === nm))));
    // prefere a que está em aberto; empate desfeito pelo vencimento igual
    let pick = same.filter((e) => e.status === "aberto");
    if (pick.length === 0) pick = same;
    if (pick.length > 1 && p.dueDate) pick = pick.filter((e) => e.due === p.dueDate);
    if (pick.length !== 1) continue;
    used.add(pick[0].id);
    await tx.update(asaasPayments).set({ finEntryId: pick[0].id, linkKind: "auto" }).where(eq(asaasPayments.id, p.id));
  }
}

/** Classifica e grava o extrato; tarifa fora de cobrança vira despesa liquidada na conta Asaas (uma vez só). */
async function ingestStatementTx(tx: Tx, ctx: TenantCtx, lines: AsaasTransaction[]) {
  if (!lines.length) return 0;
  const known = new Set((await tx.select({ id: asaasPayments.asaasId }).from(asaasPayments)).map((x) => x.id));
  for (const l of lines) {
    if (!l?.id || !/^[A-Za-z0-9_-]{3,80}$/.test(String(l.id)) || money(l.value) === null || !/^\d{4}-\d{2}-\d{2}/.test(String(l.date ?? ""))) continue;
    const type = String(l.type ?? "").toUpperCase().slice(0, 60);
    const v = Number(l.value);
    const ref = (l.paymentId ?? l.payment ?? null)?.toString().slice(0, 60) ?? null;
    const desc = (l.description ?? "").slice(0, 300) || null;
    const isFee = v < 0 && (type.includes("FEE") || /^(taxa|tarifa)/i.test(desc ?? ""));
    // tarifa de cobrança que o ERP conhece: já sai no líquido da baixa (não lança de novo); recebimentos idem
    const handling = (type.startsWith("PAYMENT_") && !type.includes("FEE")) || (isFee && ref && known.has(ref)) ? "cobranca"
      : isFee ? "tarifa" : "conferir";
    await tx.insert(asaasTransactions).values({ orgId: ctx.orgId, asaasId: String(l.id), happenedOn: String(l.date).slice(0, 10), type: type || "?",
      value: money(l.value)!, description: desc, paymentRef: ref, handling }).onConflictDoNothing();
  }
  const pending = await tx.select().from(asaasTransactions)
    .where(and(eq(asaasTransactions.handling, "tarifa"), isNull(asaasTransactions.finEntryId)));
  if (!pending.length) return 0;
  const accountId = await asaasAccountTx(tx, ctx);
  for (const t of pending) {
    const amount = toDecimalString(-parseMoney(t.value));
    const [e] = await tx.insert(finEntries).values({
      orgId: ctx.orgId, direction: "pagar", status: "liquidado", description: `Asaas · ${t.description ?? t.type}`.slice(0, 200), category: "Tarifas de venda",
      counterparty: "Asaas", amount, dueOn: t.happenedOn, settledOn: t.happenedOn, accountId, createdBy: ctx.userId,
      paymentMethod: "Débito automático", paymentDetail: `extrato Asaas ${t.asaasId}`.slice(0, 120),
    }).returning({ id: finEntries.id });
    await tx.update(asaasTransactions).set({ finEntryId: e.id }).where(eq(asaasTransactions.id, t.id));
  }
  await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "asaas.fees.imported", entityType: "asaas_transaction",
    data: { count: pending.length }, ip: null });
  return pending.length;
}

async function asaasAccountTx(tx: Tx, ctx: TenantCtx) {
  const [a] = await tx.select({ id: finAccounts.id }).from(finAccounts)
    .where(and(eq(finAccounts.name, ACCOUNT_NAME), isNull(finAccounts.archivedAt))).limit(1);
  if (a) return a.id;
  const [n] = await tx.insert(finAccounts).values({ orgId: ctx.orgId, name: ACCOUNT_NAME, kind: "banco" }).returning({ id: finAccounts.id });
  return n.id;
}

/** Dá baixa no ERP das cobranças ligadas que o Asaas já recebeu. */
async function settleReceived(actor: Actor) {
  const todo = await runAs(actor, "finance.manage", async (tx, ctx) => {
    const accountId = await asaasAccountTx(tx, ctx);
    const today = todayIn(ctx.timezone);
    const rows = (await tx.execute(sql`
      select a.id, a.fin_entry_id, a.value::text as value, a.net_value::text as net, a.payment_date::text as paid, a.billing_type, a.asaas_id
        from erp.asaas_payments a join erp.fin_entries e on e.id = a.fin_entry_id
       where a.status = 'RECEIVED' and a.deleted = false and not a.settled_by_erp and e.status = 'aberto' and e.canceled_at is null`)) as unknown as
      { id: string; fin_entry_id: string; value: string; net: string | null; paid: string | null; billing_type: string | null; asaas_id: string }[];
    return { accountId, today, rows };
  });
  let n = 0;
  for (const r of todo.rows) {
    const day = r.paid && r.paid <= todo.today ? r.paid : todo.today;
    const amount = parseMoney(r.value);
    const net = r.net ? parseMoney(r.net) : amount;
    try {
      await settleEntries(actor, { ids: [r.fin_entry_id], settledOn: day, accountId: todo.accountId, received: toDecimalString(net < amount ? net : amount),
        paymentMethod: (FORM[r.billing_type ?? ""] ?? "Boleto") as never, paymentDetail: `Asaas ${r.asaas_id}`.slice(0, 120) });
      await runAs(actor, "finance.manage", (tx) => tx.update(asaasPayments).set({ settledByErp: true }).where(eq(asaasPayments.id, r.id)));
      n++;
    } catch (e) { console.error("baixa Asaas", r.asaas_id, e); }
  }
  return n;
}

/** Atualiza tudo pelo Asaas (botão "Atualizar agora", rotina diária). */
export async function syncAsaas(actor: Actor, f: typeof fetch = fetch) {
  if (!asaasConfigured()) throw new DomainError("validation", "O Asaas ainda não está ligado: falta cadastrar a chave só de leitura (ASAAS_API_KEY) no Netlify.");
  const prep = await runAs(actor, "finance.manage", async (tx, ctx) => {
    const known = await tx.selectDistinct({ c: asaasPayments.asaasCustomer }).from(asaasPayments).where(sql`${asaasPayments.customerName} is not null`);
    const today = todayIn(ctx.timezone);
    return { since: addDays(today, -365), today, known: new Set(known.map((k) => k.c).filter((c): c is string => !!c)) };
  });
  let got: Awaited<ReturnType<typeof fetchAll>>;
  try { got = await fetchAll(f, prep.since, prep.known, prep.today); } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : "erro";
    await runAs(actor, "finance.manage", (tx, ctx) => tx.insert(asaasSync).values({ orgId: ctx.orgId, error: msg })
      .onConflictDoUpdate({ target: asaasSync.orgId, set: { error: msg } }));
    throw e;
  }
  let fees = 0;
  await runAs(actor, "finance.manage", async (tx, ctx) => {
    await ingestTx(tx, ctx, got.payments, got.customers);
    fees = await ingestStatementTx(tx, ctx, got.statement);
    const now = new Date();
    await tx.insert(asaasSync).values({ orgId: ctx.orgId, syncedAt: now, balance: got.balance, error: null })
      .onConflictDoUpdate({ target: asaasSync.orgId, set: { syncedAt: now, balance: got.balance, error: null } });
  });
  const settled = await settleReceived(actor);
  return { payments: got.payments.length, settled, fees };
}

/** Aviso do Asaas (webhook) de UMA cobrança: grava, liga e dá baixa. Busca o cliente só se houver chave. */
export async function ingestAsaasEvent(actor: Actor, p: AsaasPayment, f: typeof fetch = fetch) {
  const customers = new Map<string, AsaasCustomer>();
  if (p.customer && asaasConfigured() && /^[A-Za-z0-9_]{3,60}$/.test(p.customer)) {
    const known = await runAs(actor, "finance.read", async (tx) =>
      (await tx.select({ id: asaasPayments.id }).from(asaasPayments).where(and(eq(asaasPayments.asaasCustomer, p.customer!), sql`${asaasPayments.customerName} is not null`)).limit(1)).length > 0);
    if (!known) { try { customers.set(p.customer, await asaasGet<AsaasCustomer>(`/customers/${p.customer}`, f)); } catch { /* segue sem nome */ } }
  }
  await runAs(actor, "finance.manage", (tx, ctx) => ingestTx(tx, ctx, [p], customers));
  return settleReceived(actor);
}

const linkSchema = z.object({ paymentId: z.uuid(), entryId: z.union([z.literal(""), z.uuid()]).transform((v) => v || null) });

/** Liga (ou desliga) à mão uma cobrança do Asaas a uma conta a receber. */
export async function linkAsaasPayment(actor: Actor, input: z.input<typeof linkSchema>) {
  const d = parseOrThrow(linkSchema, input);
  await runAs(actor, "finance.manage", async (tx, ctx) => {
    const [p] = await tx.select().from(asaasPayments).where(eq(asaasPayments.id, d.paymentId)).for("update");
    if (!p) throw new DomainError("not_found", "Cobrança não encontrada.");
    if (p.settledByErp) throw new DomainError("invalid_state", "Esta cobrança já deu baixa no ERP: desfaça a baixa no lançamento antes.");
    if (d.entryId) {
      const [e] = await tx.select({ dir: finEntries.direction, status: finEntries.status }).from(finEntries).where(eq(finEntries.id, d.entryId));
      if (!e || e.dir !== "receber" || e.status === "cancelado") throw new DomainError("validation", "Escolha uma conta a receber.");
      const [other] = await tx.select({ id: asaasPayments.id }).from(asaasPayments).where(eq(asaasPayments.finEntryId, d.entryId));
      if (other && other.id !== p.id) throw new DomainError("validation", "Essa conta a receber já está ligada a outra cobrança do Asaas.");
    }
    await tx.update(asaasPayments).set({ finEntryId: d.entryId, linkKind: d.entryId ? "manual" : null }).where(eq(asaasPayments.id, p.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: d.entryId ? "asaas.linked" : "asaas.unlinked", entityType: "asaas_payment",
      entityId: p.id, data: { asaasId: p.asaasId, entryId: d.entryId }, ip: actor.ip });
  });
  return settleReceived(actor);
}

/** Tela Financeiro › Asaas. */
export async function asaasBoard(actor: Actor) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const [st] = await tx.select().from(asaasSync).limit(1);
    const [acc] = (await tx.execute(sql`select a.id,
        (a.opening_balance + coalesce((select sum(case when e.direction = 'receber' then e.amount - e.fee else -(e.amount + e.fee) end)
           from erp.fin_entries e where e.account_id = a.id and e.status = 'liquidado' and e.canceled_at is null), 0))::text as balance
      from erp.fin_accounts a where a.name = ${ACCOUNT_NAME} and a.archived_at is null limit 1`)) as unknown as [{ id: string; balance: string } | undefined];
    const rows = (await tx.execute(sql`
      select a.id, a.asaas_id, a.customer_name, a.value::text as value, a.net_value::text as net, a.status, a.billing_type,
             a.due_date::text as due, a.payment_date::text as paid, a.description, a.invoice_url, a.fin_entry_id, a.link_kind, a.settled_by_erp,
             e.description as entry_desc, e.status::text as entry_status, o.id as order_id, o.number::int as order_number
        from erp.asaas_payments a left join erp.fin_entries e on e.id = a.fin_entry_id left join erp.orders o on o.id = e.order_id
       where a.deleted = false and (a.status in ('PENDING', 'OVERDUE', 'CONFIRMED', 'AWAITING_RISK_ANALYSIS') or a.due_date >= ${addDays(today, -120)}::date
             or a.payment_date >= ${addDays(today, -60)}::date)
       order by coalesce(a.payment_date, a.due_date) desc nulls last limit 400`)) as unknown as {
        id: string; asaas_id: string; customer_name: string | null; value: string; net: string | null; status: string; billing_type: string | null;
        due: string | null; paid: string | null; description: string | null; invoice_url: string | null; fin_entry_id: string | null; link_kind: string | null;
        settled_by_erp: boolean; entry_desc: string | null; entry_status: string | null; order_id: string | null; order_number: number | null }[];
    const open = rows.filter((r) => OPEN.has(r.status)).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
    const late = open.filter((r) => r.status === "OVERDUE" || (r.due !== null && r.due < today && r.status === "PENDING"));
    const month = today.slice(0, 7);
    const received = rows.filter((r) => r.status === "RECEIVED" && (r.paid ?? "").startsWith(month));
    const unlinked = rows.filter((r) => !r.fin_entry_id && !["REFUNDED"].includes(r.status));
    const options = (await tx.execute(sql`
      select e.id, e.description, e.counterparty, e.amount::text as amount, e.due_on::text as due, e.status::text as status
        from erp.fin_entries e
       where e.direction = 'receber' and e.canceled_at is null and e.transfer_id is null
         and (e.status = 'aberto' or e.settled_on >= ${addDays(today, -60)}::date)
         and not exists (select 1 from erp.asaas_payments a where a.fin_entry_id = e.id)
       order by e.status, e.due_on limit 300`)) as unknown as { id: string; description: string; counterparty: string | null; amount: string; due: string; status: string }[];
    const sum = (xs: { value: string }[]) => xs.reduce((a, x) => a + parseMoney(x.value), 0n);
    const toCheck = (await tx.execute(sql`
      select id, happened_on::text as day, type, value::text as value, description from erp.asaas_transactions
       where handling = 'conferir' and happened_on >= ${addDays(today, -60)}::date order by happened_on desc limit 50`)) as unknown as
      { id: string; day: string; type: string; value: string; description: string | null }[];
    const [feeRow] = (await tx.execute(sql`
      select coalesce(sum(-value), 0)::text as v, count(*)::int as n from erp.asaas_transactions
       where handling = 'tarifa' and to_char(happened_on, 'YYYY-MM') = ${today.slice(0, 7)}`)) as unknown as [{ v: string; n: number }];
    return {
      toCheck, feesMonth: { total: parseMoney(feeRow?.v ?? "0"), count: feeRow?.n ?? 0 },
      today, configured: asaasConfigured(), webhookConfigured: (process.env.ASAAS_WEBHOOK_TOKEN ?? "").length >= 32,
      syncedAt: st?.syncedAt ?? null, error: st?.error ?? null, asaasBalance: st?.balance ? parseMoney(st.balance) : null,
      erpBalance: acc ? parseMoney(acc.balance) : 0n, open, late, received, unlinked, options,
      totals: { open: sum(open), late: sum(late), received: received.reduce((a, r) => a + parseMoney(r.net ?? r.value), 0n) },
    };
  });
}

/** Para a rotina diária: só roda se a chave estiver cadastrada. */
export async function syncAsaasIfConfigured(actor: Actor, f: typeof fetch = fetch) {
  if (!asaasConfigured()) return "sem chave";
  const r = await syncAsaas(actor, f);
  return `${r.payments} cobranças, ${r.settled} baixas, ${r.fees} tarifas`;
}

