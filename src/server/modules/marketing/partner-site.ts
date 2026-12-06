/**
 * O ERP cuida do cadastro dos Embaixadores da Palavra (desde 05/12/2026) e envia cada mudança ao site pela mesma API
 * do painel de admin (POST /.netlify/functions/parceiros, header x-senha = SITE_PEDIDOS_SENHA):
 *   salvar (convocar/editar) · ativo (pausar/retomar a missão) · link (novo token do painel) · evento · evento-status.
 * O site continua com a cópia dele (o checkout valida o cupom e o Painel do Embaixador roda lá); a resposta do site
 * volta para o ERP pelo mesmo importador, então ERP e site ficam iguais. O número do Embaixador é gerado aqui.
 * Primeiro confere a permissão (sales.manage) no banco, depois chama o site, depois grava a resposta.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { partnerContents, partnerPayouts, partners } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";
import { siteUrl } from "@/server/modules/sales/site-import";
import { CONTENT_KINDS, importPartnersTx, monthLabel, type SiteCoupon, type SitePartner } from "./partners";

const opt = (n: number) => z.string().trim().max(n).optional().transform((v) => v || "");
const pct = z.union([z.string(), z.number()]).transform((v, c) => {
  const n = Number(String(v).replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 50) { c.addIssue({ code: "custom", message: "Entre 0 e 50%." }); return z.NEVER; }
  return n;
});

export const envoySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome.").max(80),
  gender: z.enum(["o", "a"]),
  instagram: opt(40).transform((v) => v.replace(/^@+/, "")),
  whatsapp: opt(20).transform((v) => v.replace(/\D/g, "")),
  email: z.union([z.literal(""), z.string().trim().email("E-mail inválido.").max(120)]).optional().transform((v) => (v ?? "").toLowerCase()),
  pix: opt(120), city: opt(60), notes: opt(300),
  // endereço para a Arca (fica só no ERP)
  cep: z.string().optional().transform((v) => (v ?? "").replace(/\D/g, "")).refine((v) => v === "" || v.length === 8, "CEP com 8 números."),
  street: opt(200), number: opt(20), complement: opt(100), district: opt(100),
  uf: z.string().optional().transform((v) => (v ?? "").trim().toUpperCase()).refine((v) => v === "" || /^[A-Z]{2}$/.test(v), "UF inválida."),
  model: z.enum(["comissao", "evento", "ambos"]),
  discountPct: pct, commissionPct: pct,
  coupon: z.string().trim().optional().transform((v, c) => {
    const k = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (k && (k.length < 4 || k.length > 30)) { c.addIssue({ code: "custom", message: "O cupom precisa ter de 4 a 30 letras ou números." }); return z.NEVER; }
    return k;
  }),
});

export const contentSchema = z.object({
  kind: z.string().refine((k) => !!CONTENT_KINDS[k], "Escolha o tipo (Reel, Stories, Post…)."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  value: z.union([z.string(), z.number()]).transform((v, c) => {
    const n = Number(String(v ?? "0").replace(/\./g, "").replace(",", ".")) || 0;
    if (n < 0 || n > 100000) { c.addIssue({ code: "custom", message: "Valor inválido." }); return z.NEVER; }
    return Math.round(n * 100) / 100;
  }),
  link: opt(300), notes: opt(200),
});

type SiteReply = { ok?: boolean; erro?: string; parceiro?: SitePartner & { resumo?: unknown; vendas?: unknown } };

async function siteAdmin(body: Record<string, unknown>, fetcher: typeof fetch): Promise<SitePartner> {
  const secret = process.env.SITE_PEDIDOS_SENHA;
  if (!secret) throw new DomainError("invalid_state", "Falta a variável SITE_PEDIDOS_SENHA na Netlify do ERP.");
  let r: Response;
  try {
    r = await fetcher(siteUrl("parceiros"), { method: "POST", headers: { "x-senha": secret, "content-type": "application/json" },
      body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch { throw new DomainError("invalid_state", "Não consegui falar com o site agora. Nada foi alterado: tente de novo em instantes."); }
  const j = (await r.json().catch(() => ({}))) as SiteReply;
  if (r.status === 401) throw new DomainError("invalid_state", "O site recusou a senha. Confira a variável SITE_PEDIDOS_SENHA na Netlify do ERP.");
  if (!r.ok || !j.parceiro) throw new DomainError(r.status === 409 ? "conflict" : "invalid_state", `O site não aceitou: ${j.erro ?? `erro ${r.status}`}`);
  const { resumo: _r, vendas: _v, ...p } = j.parceiro;
  void _r; void _v;
  return p;
}

/** Cupom do Embaixador como o site monta (porcentagem, não acumula; ativo só com a missão ativa e desconto > 0). */
const couponsOf = (p: SitePartner): SiteCoupon[] => [
  ...(p.cupom ? [{ codigo: p.cupom, tipo: "porcentagem", valor: Number(p.descontoPct ?? 0), combina: false, parceiro: p.id,
    ativo: p.ativo !== false && Number(p.descontoPct ?? 0) > 0 }] : []),
  ...(p.cuponsAntigos ?? []).map((c) => ({ codigo: c, tipo: "porcentagem", valor: Number(p.descontoPct ?? 0), parceiro: p.id, ativo: false })),
];

type Addr = { cep: string; street: string; number: string; complement: string; district: string; uf: string };
async function store(actor: Actor, p: SitePartner, action: string, data: Record<string, unknown>, addr?: Addr) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    await importPartnersTx(tx, ctx, [p], couponsOf(p));
    const [row] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.externalId, String(p.id)));
    if (addr) await tx.update(partners).set({ addrCep: addr.cep || null, addrStreet: addr.street || null, addrNumber: addr.number || null,
      addrComplement: addr.complement || null, addrDistrict: addr.district || null, addrUf: addr.uf || null }).where(eq(partners.id, row.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action, entityType: "partner", entityId: row.id, data: { via: "erp → site", ...data }, ip: actor.ip });
    return row.id;
  });
}

/** Mesmo Embaixador no site (id externo) + dados atuais; sem permissão, nem chama o site. */
async function siteIdOf(actor: Actor, id: string) {
  return runAs(actor, "sales.manage", async (tx) => {
    const [p] = await tx.select().from(partners).where(eq(partners.id, id));
    if (!p) throw new DomainError("not_found", "Embaixador não encontrado.");
    if (!p.externalId) throw new DomainError("invalid_state", "Este Embaixador não está ligado ao site.");
    return p;
  });
}

/** Convocar (id null) ou editar. O número sai do ERP: o próximo depois do maior. */
export async function saveEnvoy(actor: Actor, id: string | null, input: z.input<typeof envoySchema>, fetcher: typeof fetch = fetch) {
  const d = parseOrThrow(envoySchema, input);
  const cur = id ? await siteIdOf(actor, id) : null;
  const number = cur?.number ?? await runAs(actor, "sales.manage", async (tx) => {
    const [r] = await tx.select({ n: sql<number>`coalesce(max(${partners.number}), 0)::int + 1` }).from(partners);
    return r.n;
  });
  const p = await siteAdmin({ acao: "salvar", parceiro: {
    ...(cur ? { id: cur.externalId } : {}), nome: d.name, genero: d.gender, numero: number, instagram: d.instagram, whatsapp: d.whatsapp,
    email: d.email, pix: d.pix, cidade: d.city, nota: d.notes, modelo: d.model, descontoPct: d.discountPct, comissaoPct: d.commissionPct,
    ...(d.coupon ? { cupom: d.coupon } : {}),
  } }, fetcher);
  const rid = await store(actor, p, cur ? "partner.edited" : "partner.created", {
    endereco: [d.street, d.number, d.district, d.city, d.uf].filter(Boolean).join(", ") || null, numero: p.numero, nome: p.nome, cupom: p.cupom,
    ...(cur ? { antes: { nome: cur.name, cupom: cur.couponCode, desconto: cur.discountPct, comissao: cur.commissionPct } } : {}) },
    { cep: d.cep, street: d.street, number: d.number, complement: d.complement, district: d.district, uf: d.uf });
  return { id: rid, number: p.numero ?? number, coupon: p.cupom ?? null };
}

export async function setEnvoyActive(actor: Actor, id: string, active: boolean, fetcher: typeof fetch = fetch) {
  const cur = await siteIdOf(actor, id);
  const p = await siteAdmin({ acao: "ativo", id: cur.externalId, ativo: active }, fetcher);
  await store(actor, p, "partner.active", { ativo: active });
}

/** Novo link do Painel do Embaixador: o antigo para de funcionar na hora. */
export async function newPanelLink(actor: Actor, id: string, fetcher: typeof fetch = fetch) {
  const cur = await siteIdOf(actor, id);
  const p = await siteAdmin({ acao: "link", id: cur.externalId }, fetcher);
  await store(actor, p, "partner.link", { novoLink: true });
}

export async function addEnvoyContent(actor: Actor, id: string, input: z.input<typeof contentSchema>, fetcher: typeof fetch = fetch) {
  const d = parseOrThrow(contentSchema, input);
  const cur = await siteIdOf(actor, id);
  const p = await siteAdmin({ acao: "evento", id: cur.externalId, evento: { tipo: d.kind, data: d.date, valor: d.value, link: d.link, obs: d.notes } }, fetcher);
  await store(actor, p, "partner.content", { tipo: d.kind, data: d.date, valor: d.value });
}

/** Entregue (com o link da publicação) ou cancelado. "Pago" é o repasse do ERP que marca. */
export async function setEnvoyContentStatus(actor: Actor, contentId: string, status: "entregue" | "cancelado" | "combinado", link: string | undefined,
  fetcher: typeof fetch = fetch) {
  const c = await runAs(actor, "sales.manage", async (tx) => {
    const [x] = await tx.select({ c: partnerContents, ext: partners.externalId, pid: partners.id }).from(partnerContents)
      .innerJoin(partners, eq(partners.id, partnerContents.partnerId)).where(and(eq(partnerContents.id, contentId)));
    if (!x) throw new DomainError("not_found", "Conteúdo não encontrado.");
    if (!x.c.externalId || !x.ext) throw new DomainError("invalid_state", "Este conteúdo não está ligado ao site.");
    if (x.c.payoutId && status !== "entregue") throw new DomainError("invalid_state", "Este conteúdo já entrou num repasse: para cancelar, faça um ajuste.");
    return x;
  });
  const p = await siteAdmin({ acao: "evento-status", id: c.ext, evento: c.c.externalId, status, ...(link !== undefined ? { link: link.trim().slice(0, 300) } : {}) }, fetcher);
  await store(actor, p, "partner.content_status", { conteudo: contentId, status });
}

/**
 * Repasses pagos no ERP aparecem em "Recebimentos" no Painel do Embaixador: a comissão vira um "pagamento" no site
 * (obs "[ERP] repasse #N", que o importador ignora para não descontar duas vezes) e cada conteúdo do repasse vira "pago".
 * Repasse que voltou a aberto/cancelado tira o pagamento do site. Melhor esforço: o que falhar tenta de novo no próximo
 * acesso à tela e na tarefa diária. Devolve quantos foram enviados, retirados e falharam.
 */
export async function syncPayoutsToSite(actor: Actor, fetcher: typeof fetch = fetch) {
  const out = { sent: 0, removed: 0, failed: 0 };
  if (!process.env.SITE_PEDIDOS_SENHA) return out;
  const todo = await runAs(actor, "finance.manage", (tx) => tx.select({ po: partnerPayouts, ext: partners.externalId })
    .from(partnerPayouts).innerJoin(partners, eq(partners.id, partnerPayouts.partnerId))
    .where(sql`${partners.externalId} is not null and (
      (${partnerPayouts.status} = 'pago' and ${partnerPayouts.siteSyncedAt} is null)
      or (${partnerPayouts.status} <> 'pago' and ${partnerPayouts.sitePaymentId} is not null))`));
  for (const { po, ext } of todo) {
    try {
      if (po.status !== "pago") {
        await siteAdmin({ acao: "pagamento-excluir", id: ext, pagamento: po.sitePaymentId }, fetcher);
        await runAs(actor, "finance.manage", (tx) => tx.update(partnerPayouts).set({ sitePaymentId: null, siteSyncedAt: null }).where(eq(partnerPayouts.id, po.id)));
        out.removed++; continue;
      }
      const conts = await runAs(actor, "finance.manage", (tx) => tx.select({ ext: partnerContents.externalId }).from(partnerContents)
        .where(and(eq(partnerContents.payoutId, po.id), sql`${partnerContents.externalId} is not null`, eq(partnerContents.status, "entregue"))));
      for (const c of conts) await siteAdmin({ acao: "evento-status", id: ext, evento: c.ext, status: "pago" }, fetcher);
      let paymentId: string | null = null;
      if (Number(po.commissionAmount) > 0) {
        const obs = `[ERP] repasse #${po.number} · comissões de ${monthLabel(po.refMonth.slice(0, 7))} · Pix R$ ${Number(po.net).toFixed(2).replace(".", ",")}`;
        const p = await siteAdmin({ acao: "pagamento", id: ext, valor: Number(po.commissionAmount), data: po.paidOn, obs }, fetcher);
        paymentId = [...(p.pagamentos ?? [])].reverse().find((x) => x.obs === obs)?.id ?? null;
      }
      await runAs(actor, "finance.manage", async (tx, ctx) => {
        await tx.update(partnerPayouts).set({ sitePaymentId: paymentId, siteSyncedAt: new Date() }).where(eq(partnerPayouts.id, po.id));
        await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "partner.payout.site", entityType: "partner_payout", entityId: po.id,
          data: { number: po.number, comissao: po.commissionAmount, conteudos: conts.length }, ip: actor.ip });
      });
      out.sent++;
    } catch { out.failed++; }
  }
  return out;
}
