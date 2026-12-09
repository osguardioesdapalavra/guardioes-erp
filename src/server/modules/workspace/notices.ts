/**
 * Avisos (o sininho do topo): tudo o que pede atenção num lugar só, com "não lido / lido" por pessoa.
 * Cada aviso tem uma chave estável. Quando a situação muda (ex.: mais uma conta venceu), a chave muda e o aviso volta
 * a aparecer como não lido. Cada pessoa só vê os avisos das áreas que o papel dela permite.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { noticeReads } from "@/server/db/schema";
import { addDays, todayIn } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { can, runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { SETTLE_DAYS, type SETTLE_RULES } from "@/server/modules/sales/format";

export type Notice = { key: string; urgent: boolean; area: string; title: string; text: string; href: string; cta: string; day: string };

const q = async <T>(tx: Tx, s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as T[];
const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

async function compute(tx: Tx, ctx: TenantCtx): Promise<Notice[]> {
  const today = todayIn(ctx.timezone);
  const tz = ctx.timezone;
  const out: Notice[] = [];
  if (can(ctx, "sales.read")) {
    const waiting = await q<{ id: string; number: number; customer_name: string; days: number }>(tx, sql`
      select id, number, customer_name, (current_date - (created_at at time zone ${tz})::date)::int as days
        from erp.orders where status = 'aberto' and modality = 'venda' and created_at < now() - interval '2 days'
         and (price_detail->'portal'->>'status') is distinct from 'aguardando' order by created_at limit 20`);
    // Portal do Lojista: pedidos esperando confirmação
    const portal = await q<{ id: string; number: number; customer_name: string; total: string }>(tx, sql`
      select id, number, customer_name, total::text from erp.orders
       where channel = 'portal' and status = 'aberto' and price_detail->'portal'->>'status' = 'aguardando' order by created_at limit 20`);
    for (const o of portal) out.push({ key: `portal:${o.id}`, urgent: true, area: "Portal do Lojista", day: today,
      title: `Pedido do portal P${String(o.number).padStart(5, "0")} para confirmar`, text: `${o.customer_name} · ${formatBRL(parseMoney(o.total))}`,
      href: `/app/pedidos/${o.id}`, cta: "Confirmar" });
    for (const o of waiting) out.push({ key: `aguardando:${o.id}`, urgent: o.days >= 5, area: "Pedidos", day: today,
      title: `P${String(o.number).padStart(5, "0")} aguardando pagamento há ${o.days} dias`, text: `${o.customer_name}: cobrar ou cancelar.`,
      href: `/app/pedidos/${o.id}`, cta: "Abrir" });
    const [flow] = await q<{ to_make: number; ready: number }>(tx, sql`
      select count(*) filter (where status in ('pago','em_producao') and modality <> 'consignacao')::int as to_make,
             count(*) filter (where status = 'pronto')::int as ready from erp.orders`);
    if (flow.to_make) out.push({ key: `separar:${today}:${flow.to_make}`, urgent: false, area: "Envios", day: today,
      title: `${flow.to_make} pedido(s) para produzir ou separar`, text: "Veja na esteira o que já dá para separar.", href: "/app/envios", cta: "Separar" });
    if (flow.ready) out.push({ key: `postar:${today}:${flow.ready}`, urgent: false, area: "Envios", day: today,
      title: `${flow.ready} pedido(s) separado(s) esperando envio`, text: "Gerar as etiquetas, imprimir e postar.", href: "/app/envios", cta: "Enviar" });
    // ERP → site: envio/desfazer/nota que o site ainda não recebeu há mais de 1 h
    const [ob] = await q<{ n: number; refs: string | null }>(tx, sql`
      select count(*)::int as n, string_agg(distinct external_ref, ', ') as refs from erp.site_outbox
       where status = 'pendente' and created_at < now() - interval '1 hour'`);
    if (ob.n) out.push({ key: `site-fila:${today}:${ob.n}`, urgent: true, area: "Site", day: today,
      title: `${ob.n} atualização(ões) não chegaram ao site`, text: `${ob.refs ?? ""}: o ERP tenta de novo a cada 5 minutos.`, href: "/app/pedidos/conferencia", cta: "Ver" });
    // conferência site × ERP: a última não bateu
    const [ck] = await q<{ id: string; ok: boolean; at: string }>(tx, sql`select id, ok, checked_at::text as at from erp.site_checks order by checked_at desc limit 1`);
    if (ck && !ck.ok) out.push({ key: `conferencia:${ck.id}`, urgent: true, area: "Site", day: today,
      title: "Conferência site × ERP não bateu", text: "Algum pedido pago ou enviado está diferente entre o site e o ERP.", href: "/app/pedidos/conferencia", cta: "Conferir" });
    const consig = await q<{ id: string; number: number; customer_name: string; rule: keyof typeof SETTLE_RULES; last: string }>(tx, sql`
      select o.id, o.number, o.customer_name, coalesce(o.price_detail->>'acerto', c.settle_rule) as rule,
             coalesce((select max(s.settled_on) from erp.consignment_settlements s where s.consignment_order_id = o.id), (o.shipped_at at time zone ${tz})::date)::text as last
        from erp.orders o join erp.customers c on c.id = o.customer_id where o.modality = 'consignacao' and o.status = 'enviado'`);
    for (const c of consig) {
      const every = SETTLE_DAYS[c.rule];
      const next = every ? addDays(c.last, every) : null;
      if (next && next < today) out.push({ key: `acerto:${c.id}:${next}`, urgent: true, area: "Consignado", day: next,
        title: `Acerto atrasado: ${c.customer_name}`, text: `Era para ${br(next)}. Visite, conte o que sobrou e registre o acerto.`, href: `/app/pedidos/${c.id}`, cta: "Acertar" });
    }
  }
  if (can(ctx, "crm.read")) {
    const [r] = await q<{ n: number }>(tx, sql`select count(*)::int as n from erp.reseller_applications where status in ('novo', 'em_analise')`);
    if (r.n) out.push({ key: `revendedores:${r.n}`, urgent: false, area: "Portal do Lojista", day: today,
      title: `${r.n} loja(s) querendo revender`, text: "Cadastro feito pelo site: aprove ou recuse.", href: "/app/comercial/revendedores?status=novo", cta: "Analisar" });
  }
  if (can(ctx, "finance.read")) {
    const [f] = await q<{ rec_n: number; rec: string; pay_n: number; pay: string; today_n: number; today_v: string }>(tx, sql`
      select count(*) filter (where direction = 'receber' and due_on < current_date)::int as rec_n,
             coalesce(sum(amount) filter (where direction = 'receber' and due_on < current_date), 0)::text as rec,
             count(*) filter (where direction = 'pagar' and due_on < current_date)::int as pay_n,
             coalesce(sum(amount) filter (where direction = 'pagar' and due_on < current_date), 0)::text as pay,
             count(*) filter (where direction = 'pagar' and due_on = current_date)::int as today_n,
             coalesce(sum(amount) filter (where direction = 'pagar' and due_on = current_date), 0)::text as today_v
        from erp.fin_entries where status = 'aberto'`);
    if (f.rec_n) out.push({ key: `rec-vencido:${today}:${f.rec_n}`, urgent: true, area: "Financeiro", day: today,
      title: `${f.rec_n} recebimento(s) vencido(s)`, text: `${formatBRL(parseMoney(f.rec))} para cobrar ou dar baixa.`, href: "/app/financeiro?d=receber&st=vencidos", cta: "Cobrar" });
    if (f.pay_n) out.push({ key: `pag-vencido:${today}:${f.pay_n}`, urgent: true, area: "Financeiro", day: today,
      title: `${f.pay_n} conta(s) a pagar vencida(s)`, text: `${formatBRL(parseMoney(f.pay))} em aberto.`, href: "/app/financeiro?d=pagar&st=vencidos", cta: "Pagar" });
    if (f.today_n) out.push({ key: `pag-hoje:${today}:${f.today_n}`, urgent: false, area: "Financeiro", day: today,
      title: `${f.today_n} conta(s) vencem hoje`, text: `${formatBRL(parseMoney(f.today_v))} a pagar hoje.`, href: "/app/financeiro?d=pagar&st=hoje", cta: "Ver" });
    const comm = await q<{ id: string; name: string; amount: string; ref: string }>(tx, sql`
      select c.id, s.name, c.amount::text, c.ref_month::text as ref from erp.seller_commissions c join erp.sellers s on s.id = c.seller_id
       where c.status = 'fechada' and c.created_at > now() - interval '20 days'`);
    for (const c of comm) out.push({ key: `comissao:${c.id}`, urgent: false, area: "Comercial", day: today,
      title: `Comissão de ${c.name} fechada`, text: `${formatBRL(parseMoney(c.amount))} referente a ${c.ref.slice(5, 7)}/${c.ref.slice(0, 4)}, a pagar dia 10.`,
      href: "/app/comercial/comissoes", cta: "Ver" });
  }
  if (can(ctx, "inventory.read")) {
    const low = await q<{ id: string; sku: string; name: string; on_hand: string; min: string }>(tx, sql`
      select i.id, i.sku, i.name, coalesce(sum(b.on_hand), 0)::text as on_hand, i.min_stock::text as min
        from erp.items i left join erp.stock_balances b on b.item_id = i.id
          left join erp.units u on u.id = b.unit_id
       where i.archived_at is null and i.stock_tracked and i.min_stock is not null and i.min_stock > 0 and coalesce(u.kind::text, '') <> 'consignacao'
       group by i.id having coalesce(sum(b.on_hand), 0) < i.min_stock limit 30`);
    for (const i of low) out.push({ key: `estoque:${i.id}:${today.slice(0, 7)}`, urgent: Number(i.on_hand) <= 0, area: "Estoque", day: today,
      title: `${i.sku} abaixo do mínimo`, text: `${i.name}: ${Math.round(Number(i.on_hand))} de mínimo ${Math.round(Number(i.min))}.`, href: `/app/catalogo/${i.id}`, cta: "Repor" });
  }
  if (can(ctx, "purchasing.read")) {
    const drafts = await q<{ id: string; label: string }>(tx, sql`
      select p.id, coalesce(s.name, 'compra') || coalesce(' · NF ' || p.number, '') as label
        from erp.purchases p left join erp.suppliers s on s.id = p.supplier_id where p.status = 'rascunho' limit 10`);
    for (const d of drafts) out.push({ key: `compra:${d.id}`, urgent: false, area: "Compras", day: today,
      title: "Compra em rascunho", text: `${d.label}: ligue os itens e lance para atualizar estoque e custo.`, href: `/app/compras/${d.id}`, cta: "Lançar" });
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/** Avisos da pessoa, com o que ela já marcou como lido. */
export async function myNotices(actor: Actor) {
  return runAs(actor, null, async (tx, ctx) => {
    const all = await compute(tx, ctx);
    const reads = all.length ? await tx.select({ k: noticeReads.noticeKey }).from(noticeReads)
      .where(and(eq(noticeReads.userId, ctx.userId), inArray(noticeReads.noticeKey, all.map((n) => n.key)))) : [];
    const read = new Set(reads.map((r) => r.k));
    return all.map((n) => ({ ...n, read: read.has(n.key) }));
  });
}

export async function unreadCount(actor: Actor) {
  const n = await myNotices(actor);
  return { unread: n.filter((x) => !x.read).length, urgent: n.filter((x) => !x.read && x.urgent).length };
}

export async function markNotices(actor: Actor, keys: string[], read: boolean) {
  return runAs(actor, null, async (tx, ctx) => {
    const ks = keys.filter((k) => k && k.length <= 160).slice(0, 200);
    if (!ks.length) return;
    if (read) await tx.insert(noticeReads).values(ks.map((k) => ({ orgId: ctx.orgId, userId: ctx.userId, noticeKey: k }))).onConflictDoNothing();
    else await tx.delete(noticeReads).where(and(eq(noticeReads.userId, ctx.userId), inArray(noticeReads.noticeKey, ks)));
  });
}
