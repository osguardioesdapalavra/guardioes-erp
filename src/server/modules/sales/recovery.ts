/**
 * Recuperar vendas: pedidos do site iniciados e não pagos (09/12/2026).
 *
 * Fica numa tabela própria (site_checkouts), FORA de erp.orders: por construção não entra em faturamento, DRE,
 * metas, estoque, contas a receber, comissões nem cadastro de clientes. Os pedidos pagos continuam sendo importados
 * para erp.orders pela importação de sempre (site-import.ts), sem nenhuma mudança.
 *
 * Uma linha por GP-XXXXX (pago ou não), atualizada a cada importação (upsert, idempotente). Vale o mp_status mais recente do site.
 *   aguardando  sem pagamento (ou Pix/boleto pendente) há até 48 h
 *   abandonado  sem pagamento há mais de 48 h
 *   recusado    cartão recusado (rejected)
 *   pago        pagou sem contato nosso antes
 *   recuperado  pagou DEPOIS de registrarmos o contato
 *   cancelado   cancelado/estornado
 *   substituido a mesma pessoa tem um pedido pago até 7 dias antes ou depois desta tentativa
 * LGPD: contato só sobre aquele pedido; depois de 90 dias sem pagar, apaga nome, CPF, endereço, telefone e e-mail.
 */
import { and, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { messageTemplates, orders, recoverySeen, siteCheckouts } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import type { SitePayload } from "./site-import";
import { enqueueSiteTx, flushSiteOutbox } from "./site-outbox";

const DAY = 86400_000;
const OPEN = ["aguardando", "abandonado", "recusado"] as const;
const KIT_NAME: Record<string, string> = { k1: "1 Blind Box", k3: "3 Blind Boxes", k6: "6 Blind Boxes" };
const REFUNDED = new Set(["refunded", "charged_back", "cancelled"]);
const PENDING = new Set(["pending", "in_process", "authorized", "in_mediation"]);
/** pedidos de teste do Daniel: nunca entram */
const TEST_EMAILS = new Set(["teste@osguardioesdapalavra.com.br"]);
const isTestOrder = (p: SitePayload["pedidos"][number]) =>
  !!p.teste || TEST_EMAILS.has(String(p.cliente?.email ?? "").trim().toLowerCase()) || /^teste do daniel$/i.test(String(p.cliente?.nome ?? "").trim());

export const SITE_LINK = "https://osguardioesdapalavra.com.br";
export const DEFAULT_TEMPLATES: Record<string, { label: string; body: string }> = {
  "recuperacao.aguardando": { label: "Aguardando pagamento",
    body: "Oi, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra. Vi que o seu pedido {pedido} ({kit}) ficou aguardando o pagamento. Ficou alguma dúvida ou posso te ajudar a concluir? 🙂\nSe quiser fazer de novo, é por aqui: {link}" },
  "recuperacao.abandonado": { label: "Abandonado",
    body: "Oi, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊 Vi que você começou um pedido ({kit}) e ele não foi concluído. Ficou alguma dúvida? Se ainda quiser, é só fazer por aqui: {link}" },
  "pedido.pago": { label: "Pedido pago (separando)",
    body: "Oi, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊 Recebemos o pagamento do seu pedido {pedido} ({kit}). Já estamos separando com carinho e te aviso quando for postado!" },
  "pedido.enviado": { label: "Pedido enviado (rastreio)",
    body: "Oi, {primeiro_nome}! Seu pedido {pedido} foi postado 🎉 Código de rastreio: {rastreio}. Qualquer dúvida, é só me chamar por aqui!" },
  "recuperacao.recusado": { label: "Pagamento recusado",
    body: "Oi, {primeiro_nome}! O pagamento do pedido {pedido} não foi aprovado pelo cartão. Acontece bastante, fica tranquilo(a) 🙂 Se quiser, dá para pagar por Pix pelo site: {link}\nPosso te ajudar?" },
};

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const phoneOf = (v: unknown) => { const d = digits(v).replace(/^55(?=\d{10,11}$)/, ""); return d.length >= 10 && d.length <= 11 ? d : null; };
/** a mesma pessoa: CPF, senão WhatsApp, senão e-mail */
const groupKeyOf = (p: SitePayload["pedidos"][number]) => {
  const cpf = digits(p.cliente?.cpf); if (cpf.length === 11) return `cpf:${cpf}`;
  const ph = phoneOf(p.cliente?.whatsapp); if (ph) return `tel:${ph}`;
  const em = String(p.cliente?.email ?? "").trim().toLowerCase(); return em ? `email:${em}` : null;
};
const isPaid = (p: SitePayload["pedidos"][number]) => p.mp_status === "approved" || p.status === "enviado";

/** situação pelo que veio do site (antes de olhar contato e substituição) */
function baseState(p: SitePayload["pedidos"][number], now: number): (typeof siteCheckouts.$inferSelect)["payState"] {
  const mp = String(p.mp_status ?? "");
  if (REFUNDED.has(mp)) return "cancelado";
  if (isPaid(p)) return "pago";
  if (mp === "rejected") return "recusado";
  const created = Date.parse(p.criado ?? "") || now;
  return now - created > 2 * DAY && (!mp || PENDING.has(mp) || p.status === "aguardando" || p.status === "abandonado") ? "abandonado" : "aguardando";
}

export type RecoveryImport = { created: number; updated: number; replaced: number; recovered: number; anonymized: number };

/** Atualiza a lista de recuperação com o que veio do site. Idempotente; não toca em erp.orders. */
export async function importCheckouts(actor: Actor, payload: SitePayload, now = Date.now()): Promise<RecoveryImport> {
  const mode = payload.modo ?? "producao";
  const relevant = payload.pedidos.filter((p) => p && p.id && (p.modo ?? mode) === mode && KIT_NAME[p.kit] && !isTestOrder(p));
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const out: RecoveryImport = { created: 0, updated: 0, replaced: 0, recovered: 0, anonymized: 0 };
    const existing = new Map((await tx.select().from(siteCheckouts)).map((r) => [r.externalRef, r]));
    const refs = relevant.map((p) => p.id);
    const ordersByRef = new Map(refs.length ? (await tx.select({ id: orders.id, ref: orders.externalRef }).from(orders)
      .where(and(eq(orders.channel, "site"), inArray(orders.externalRef, refs)))).map((o) => [o.ref!, o.id]) : []);
    for (const p of relevant) {
      const prev = existing.get(p.id);
      const state = baseState(p, now);
      const paidAt = state === "pago" ? new Date(p.pagamento?.data || p.criado || now) : null;
      const anonym = !!prev?.anonymizedAt;
      const c = p.cliente ?? {}, a = p.endereco ?? {};
      const row = {
        kit: p.kit, kitName: KIT_NAME[p.kit], amount: Number(p.total ?? p.preco ?? 0).toFixed(2), couponCode: p.cupom?.codigo?.toUpperCase().slice(0, 30) ?? null,
        mpStatus: p.mp_status ?? null, siteStatus: p.status ?? null, createdOnSite: new Date(p.criado || now), orderId: ordersByRef.get(p.id) ?? prev?.orderId ?? null,
        // arquivado no /pedidos do site (ou daqui, já mandado): fica arquivado aqui também
        ...((p as { arquivado?: boolean }).arquivado && !prev?.archivedAt ? { archivedAt: new Date(now) } : {}),
        ...(anonym ? {} : {
          customerName: c.nome?.slice(0, 160) || null, email: c.email?.trim().toLowerCase().slice(0, 160) || null, phone: phoneOf(c.whatsapp),
          doc: digits(c.cpf).length === 11 ? digits(c.cpf) : null, groupKey: groupKeyOf(p),
          address: { cep: a.cep, rua: a.rua, numero: a.numero, complemento: a.complemento, bairro: a.bairro, cidade: a.cidade, uf: a.uf },
        }),
      };
      // pago depois do contato registrado = recuperado; senão pago
      let payState = state;
      if (state === "pago" && prev?.contactedAt && paidAt && paidAt > prev.contactedAt) payState = "recuperado";
      if (state === "pago" && prev?.payState === "recuperado") payState = "recuperado";
      if (!prev) {
        await tx.insert(siteCheckouts).values({ orgId: ctx.orgId, externalRef: p.id, ...row, payState, paidAt });
        out.created++;
      } else {
        const keepReplaced = prev.payState === "substituido" && OPEN.includes(state as (typeof OPEN)[number]);
        const next = keepReplaced ? "substituido" : payState;
        const changed = next !== prev.payState || ("archivedAt" in row) || row.mpStatus !== prev.mpStatus || row.siteStatus !== prev.siteStatus || row.orderId !== prev.orderId
          || (!prev.paidAt && paidAt) || (!anonym && (row.phone !== prev.phone || row.email !== prev.email || row.customerName !== prev.customerName));
        if (changed) {
          await tx.update(siteCheckouts).set({ ...row, payState: next, paidAt: prev.paidAt ?? paidAt }).where(eq(siteCheckouts.id, prev.id));
          out.updated++;
          if (next === "recuperado" && prev.payState !== "recuperado") {
            out.recovered++;
            await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "recovery.recovered", entityType: "site_checkout", entityId: prev.id,
              data: { ref: p.id, amount: row.amount }, ip: actor.ip });
          }
        }
      }
    }
    out.replaced = await markReplacedTx(tx);
    out.anonymized = await anonymizeTx(tx, now);
    return out;
  });
}

/** Tentativas não pagas de quem tem um pedido pago até 7 dias antes ou depois: "Substituído pelo GP-…". */
async function markReplacedTx(tx: Tx) {
  const r = await tx.execute(sql`
    update erp.site_checkouts u set pay_state = 'substituido', replaced_by = x.ref
      from (select distinct on (o.id) o.id, p.external_ref as ref
              from erp.site_checkouts o
              join erp.site_checkouts p on p.group_key = o.group_key and p.id <> o.id and p.pay_state in ('pago', 'recuperado')
               and abs(extract(epoch from (p.created_on_site - o.created_on_site))) <= 7 * 86400
             where o.pay_state in ('aguardando', 'abandonado', 'recusado') and o.group_key is not null
             order by o.id, abs(extract(epoch from (p.created_on_site - o.created_on_site)))) x
     where u.id = x.id`) as unknown as { count?: number };
  return Number((r as { count?: number }).count ?? 0);
}

/** LGPD: 90 dias sem pagar → apaga nome, CPF, endereço, telefone e e-mail (fica id, data, kit, valor e situação). */
async function anonymizeTx(tx: Tx, now: number) {
  const r = await tx.update(siteCheckouts).set({ customerName: null, email: null, phone: null, doc: null, address: null, groupKey: null,
    contactNote: null, anonymizedAt: new Date(now) })
    .where(and(isNull(siteCheckouts.anonymizedAt), inArray(siteCheckouts.payState, ["aguardando", "abandonado", "recusado", "substituido", "cancelado"]),
      lt(siteCheckouts.createdOnSite, new Date(now - 90 * DAY)))).returning({ id: siteCheckouts.id });
  return r.length;
}

// ---------------------------------------------------------------- tela

export type RecoveryFilter = "contatar" | "contatados" | "recuperados" | "arquivados" | "todos";

export async function recoveryList(actor: Actor, filter: RecoveryFilter = "contatar", monthIn?: string) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const all = await tx.select().from(siteCheckouts).orderBy(desc(siteCheckouts.createdOnSite)).limit(2000);
    // uma linha por pessoa entre as tentativas em aberto: a mais recente, com "+N tentativas"
    const openRows = all.filter((r) => (OPEN as readonly string[]).includes(r.payState) && !r.archivedAt);
    const tries = new Map<string, number>();
    for (const r of openRows) if (r.groupKey) tries.set(r.groupKey, (tries.get(r.groupKey) ?? 0) + 1);
    const seenGroup = new Set<string>();
    const openLatest = openRows.filter((r) => { if (!r.groupKey) return true; if (seenGroup.has(r.groupKey)) return false; seenGroup.add(r.groupKey); return true; });
    const withTries = (r: typeof all[number]) => ({ ...r, extraTries: r.groupKey && (OPEN as readonly string[]).includes(r.payState) ? (tries.get(r.groupKey) ?? 1) - 1 : 0 });
    const rows = filter === "contatar" ? openLatest.filter((r) => !r.contactedAt)
      : filter === "contatados" ? openLatest.filter((r) => r.contactedAt)
      : filter === "recuperados" ? all.filter((r) => r.payState === "recuperado")
      : filter === "arquivados" ? all.filter((r) => r.archivedAt)
      : all;
    // resumo do mês: recuperadas (R$ e quantidade) e taxa = recuperados / contatados
    const today = new Date().toISOString().slice(0, 7);
    const month = monthIn && /^\d{4}-\d{2}$/.test(monthIn) ? monthIn : today;
    const inMonth = (d: Date | null) => !!d && d.toISOString().slice(0, 7) === month;
    const recovered = all.filter((r) => r.payState === "recuperado" && inMonth(r.paidAt));
    const contacted = all.filter((r) => inMonth(r.contactedAt));
    const [seen] = await tx.select().from(recoverySeen).where(eq(recoverySeen.userId, ctx.userId));
    return {
      rows: rows.slice(0, 300).map(withTries), month,
      counts: { contatar: openLatest.filter((r) => !r.contactedAt).length, contatados: openLatest.filter((r) => r.contactedAt).length,
        recuperados: all.filter((r) => r.payState === "recuperado").length, arquivados: all.filter((r) => r.archivedAt).length, todos: all.length },
      summary: { recoveredCount: recovered.length, recoveredAmount: recovered.reduce((a, r) => a + Number(r.amount), 0),
        contacted: contacted.length, rate: contacted.length ? Math.round((contacted.filter((r) => r.payState === "recuperado").length / contacted.length) * 100) : null },
      lastSeen: seen?.seenAt ?? null,
    };
  });
}

/** Bolinha do menu: quantos "Para contatar" entraram desde a última vez que a pessoa abriu a tela. */
export async function recoveryBadge(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [seen] = await tx.select().from(recoverySeen).where(eq(recoverySeen.userId, ctx.userId));
    const [{ n }] = await tx.select({ n: sql<number>`count(distinct coalesce(${siteCheckouts.groupKey}, ${siteCheckouts.id}::text))::int` }).from(siteCheckouts)
      .where(and(inArray(siteCheckouts.payState, [...OPEN]), isNull(siteCheckouts.contactedAt), isNull(siteCheckouts.archivedAt),
        seen ? gt(siteCheckouts.createdAt, seen.seenAt) : undefined));
    return n;
  });
}

export async function markRecoverySeen(actor: Actor) {
  return runAs(actor, "sales.read", async (tx, ctx) => {
    await tx.insert(recoverySeen).values({ orgId: ctx.orgId, userId: ctx.userId, seenAt: new Date() })
      .onConflictDoUpdate({ target: [recoverySeen.orgId, recoverySeen.userId], set: { seenAt: new Date() } });
  });
}

export const contactSchema = z.object({
  result: z.enum(["vai_pagar", "desistiu", "sem_resposta"]).nullish(),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
});

/** "Contatado em…": marca o contato (e o resultado, se já tiver). Pagamento depois disso conta como recuperado. */
export async function registerContact(actor: Actor, id: string, input: z.input<typeof contactSchema>) {
  const d = contactSchema.parse(input);
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(siteCheckouts).where(eq(siteCheckouts.id, id)).for("update");
    if (!r) throw new DomainError("not_found", "Pedido não encontrado.");
    await tx.update(siteCheckouts).set({ contactedAt: r.contactedAt ?? new Date(), contactedBy: r.contactedBy ?? ctx.userId,
      contactResult: d.result ?? r.contactResult, contactNote: d.note ?? r.contactNote }).where(eq(siteCheckouts.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "recovery.contacted", entityType: "site_checkout", entityId: id,
      data: { ref: r.externalRef, result: d.result ?? null }, ip: actor.ip });
  });
}

// ---------------------------------------------------------------- mensagens

export async function templates(actor: Actor) {
  return runAs(actor, "sales.read", async (tx) => {
    const saved = await tx.select().from(messageTemplates);
    return Object.entries(DEFAULT_TEMPLATES).map(([key, t]) => ({ key, label: t.label, body: saved.find((s) => s.key === key)?.body ?? t.body, custom: saved.some((s) => s.key === key) }));
  });
}

export async function saveTemplate(actor: Actor, key: string, body: string) {
  if (!DEFAULT_TEMPLATES[key]) throw new DomainError("validation", "Modelo desconhecido.");
  const b = body.trim();
  if (b.length < 5 || b.length > 2000) throw new DomainError("validation", "A mensagem precisa ter entre 5 e 2.000 caracteres.");
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    await tx.insert(messageTemplates).values({ orgId: ctx.orgId, key, body: b, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: [messageTemplates.orgId, messageTemplates.key], set: { body: b, updatedBy: ctx.userId, updatedAt: new Date() } });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "template.updated", entityType: "message_template", data: { key }, ip: actor.ip });
  });
}

/** link do site para refazer o pedido (o link do Mercado Pago expira): com o cupom, se tinha */
export const retryLink = (coupon: string | null) => coupon ? `${SITE_LINK}/?cupom=${encodeURIComponent(coupon)}#kits` : `${SITE_LINK}/#kits`;

export function fillTemplate(body: string, r: { customerName: string | null; externalRef: string; kitName: string | null; amount: string; couponCode: string | null; tracking?: string | null }) {
  const first = (r.customerName ?? "").trim().split(/\s+/)[0] || "tudo bem";
  const v: Record<string, string> = { primeiro_nome: first, pedido: r.externalRef, kit: r.kitName ?? "", cupom: r.couponCode ?? "",
    total: `R$ ${Number(r.amount).toFixed(2).replace(".", ",")}`, link: retryLink(r.couponCode), rastreio: r.tracking || "(em breve)" };
  return body.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
}

/** mensagem pronta para o botão de WhatsApp (registra que foi aberto) */
export async function recoveryWhatsapp(actor: Actor, id: string) {
  const tpl = Object.fromEntries((await templates(actor)).map((t) => [t.key, t.body]));
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(siteCheckouts).where(eq(siteCheckouts.id, id));
    if (!r) throw new DomainError("not_found", "Pedido não encontrado.");
    if (!r.phone) throw new DomainError("validation", "Este pedido não tem WhatsApp (ou os dados já foram apagados).");
    const key = r.payState === "recusado" ? "recuperacao.recusado" : r.payState === "abandonado" ? "recuperacao.abandonado" : "recuperacao.aguardando";
    await tx.update(siteCheckouts).set({ whatsAt: new Date() }).where(eq(siteCheckouts.id, id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "recovery.whatsapp", entityType: "site_checkout", entityId: id, data: { ref: r.externalRef, key }, ip: actor.ip });
    return { phone: `55${r.phone}`, text: fillTemplate(tpl[key], r) };
  });
}

/** Arquivar (teste, abandonado que não interessa) ou desarquivar. Vai também para o /pedidos do site. */
export async function archiveCheckout(actor: Actor, id: string, archived: boolean) {
  const ref = await runAs(actor, "sales.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(siteCheckouts).where(eq(siteCheckouts.id, id)).for("update");
    if (!r) throw new DomainError("not_found", "Pedido não encontrado.");
    await tx.update(siteCheckouts).set({ archivedAt: archived ? new Date() : null }).where(eq(siteCheckouts.id, id));
    await enqueueSiteTx(tx, ctx, { externalRef: r.externalRef, action: archived ? "arquivar" : "desarquivar" });
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: archived ? "recovery.archived" : "recovery.unarchived", entityType: "site_checkout",
      entityId: id, data: { ref: r.externalRef }, ip: actor.ip });
    return r.externalRef;
  });
  await flushSiteOutbox(actor, { ref });
}

/** WhatsApp no pedido pago: mensagem pela situação (pago/separando ou enviado com rastreio), com os textos editáveis. */
export async function orderWhatsapp(actor: Actor, orderId: string) {
  const tpl = Object.fromEntries((await templates(actor)).map((t) => [t.key, t.body]));
  return runAs(actor, "sales.read", async (tx, ctx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw new DomainError("not_found", "Pedido não encontrado.");
    const phone = phoneOf(o.customerPhone);
    if (!phone) throw new DomainError("validation", "Este pedido não tem WhatsApp do cliente.");
    const key = o.status === "enviado" || o.status === "entregue" ? "pedido.enviado" : "pedido.pago";
    const lines = (await tx.execute(sql`select description, qty from erp.order_items where order_id = ${o.id} order by id`)) as unknown as { description: string; qty: number }[];
    const kit = lines.map((l) => (l.qty > 1 ? `${l.qty} × ${l.description}` : l.description)).join(", ");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "order.whatsapp", entityType: "order", entityId: o.id, data: { key }, ip: actor.ip });
    return { phone: `55${phone}`, text: fillTemplate(tpl[key], { customerName: o.customerName, externalRef: o.externalRef ?? `P${String(o.number).padStart(5, "0")}`,
      kitName: kit, amount: o.total, couponCode: o.couponCode, tracking: o.trackingCode }) };
  });
}
