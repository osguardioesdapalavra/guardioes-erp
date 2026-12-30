/**
 * Rotina diária (tarefa agendada do Netlify, ~6h de Brasília), por organização, com as permissões de um administrador:
 *  1. traz pedidos e Embaixadores do site (comissões em dia);
 *  2. fecha o mês anterior se ainda não fechou: no dia 1 saem os repasses com vencimento no dia 10
 *     (e quem fechou recebe o resumo por e-mail);
 *  3. leva ao Painel do Embaixador os Pix já pagos no ERP.
 * Tudo idempotente: rodar de novo (ou abrir a tela) não duplica nada.
 */
import { closeSellerCommissions } from "@/server/modules/commercial/commercial";
import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { partnerPayouts, partners, users } from "@/server/db/schema";
import { todayIn } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { runAs, type Actor } from "@/server/modules/access/context";
import { sendMail } from "@/server/modules/identity/mailer";
import { syncFromSite } from "@/server/modules/sales/site-import";
import { syncAsaasIfConfigured } from "@/server/modules/finance/asaas";
import { closeMonth, monthLabel, settingsTx } from "./partners";
import { syncPayoutsToSite } from "./partner-site";

/** Senha da tarefa agendada: derivada de um segredo que só o ambiente do ERP tem (nada novo para configurar). */
export function cronKey() {
  const src = process.env.CRON_SECRET || process.env.DATABASE_URL;
  if (!src) return null;
  return createHash("sha256").update(`erp-cron:${src}`).digest("hex");
}
export function cronKeyOk(got: string | null) {
  const k = cronKey();
  if (!k || !got || got.length !== k.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(k));
}

export async function dailyRoutine(fetcher: typeof fetch = fetch) {
  const rows = (await getDb().execute(sql`select org_id, user_id from erp.cron_actors()`)) as unknown as { org_id: string; user_id: string }[];
  const report: Record<string, unknown>[] = [];
  for (const r of rows) {
    const actor: Actor = { orgId: r.org_id, userId: r.user_id, ip: null };
    const done: Record<string, unknown> = { org: r.org_id };
    const before = await monthPayouts(actor).catch(() => null);   // a importação do site também pode fechar o mês
    try { await syncFromSite(actor, fetcher); done.site = "ok"; } catch (e) { done.site = e instanceof Error ? e.message.slice(0, 120) : "erro"; }
    try {
      const c = await closeMonth(actor);
      const after = await monthPayouts(actor);
      done.closed = { month: c.month, payouts: after.rows.length };
      // o resumo sai uma vez: no dia em que os repasses do mês nasceram
      if (before && before.rows.length === 0 && after.rows.length > 0) await mailSummary(actor, after.month, after.rows, c.carried);
    } catch (e) { done.closed = e instanceof Error ? e.message.slice(0, 120) : "erro"; }
    try { done.site_payments = await syncPayoutsToSite(actor, fetcher); } catch { done.site_payments = "erro"; }
    // Asaas (só leitura): cobranças recebidas dão baixa; o aviso na hora (webhook) cobre o resto do dia
    try { done.asaas = await syncAsaasIfConfigured(actor, fetcher); } catch (e) { done.asaas = e instanceof Error ? e.message.slice(0, 120) : "erro"; }
    // comissão dos vendedores do mês anterior (idempotente: só fecha quem ainda não foi fechado)
    try { done.sellers = (await closeSellerCommissions(actor)).closed.length; } catch (e) { done.sellers = e instanceof Error ? e.message.slice(0, 120) : "erro"; }
    report.push(done);
  }
  return report;
}

/** Repasses (não cancelados) do mês anterior. */
async function monthPayouts(actor: Actor) {
  return runAs(actor, "finance.read", async (tx, ctx) => {
    const today = todayIn(ctx.timezone);
    const [y, mo] = today.split("-").map(Number);
    const month = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
    const rows = await tx.select({ number: partnerPayouts.number, net: partnerPayouts.net, partner: partners.name }).from(partnerPayouts)
      .innerJoin(partners, eq(partners.id, partnerPayouts.partnerId))
      .where(and(eq(partnerPayouts.refMonth, `${month}-01`), sql`${partnerPayouts.status} <> 'cancelado'`)).orderBy(partnerPayouts.number);
    return { month, rows };
  });
}

async function mailSummary(actor: Actor, month: string, created: { number: number; net: string; partner: string }[], carried: { partner: string; total: string }[]) {
  // quem fechou (o administrador) + os e-mails dos relatórios (sócios), sem repetir
  const to = await runAs(actor, null, async (tx, ctx) => {
    const me = (await tx.select({ e: users.email }).from(users).where(eq(users.id, actor.userId)))[0]?.e;
    const s = await settingsTx(tx, ctx.orgId);
    return [...new Set([me, ...s.reportEmails].filter((x): x is string => !!x).map((x) => x.toLowerCase()))];
  });
  if (!to.length) return;
  const c = { month, created, carried };
  const total = c.created.reduce((a, x) => a + parseMoney(x.net), 0n);
  const [y, m] = c.month.split("-").map(Number);
  const due = `10/${String(m === 12 ? 1 : m + 1).padStart(2, "0")}/${m === 12 ? y + 1 : y}`;
  const app = (process.env.APP_URL ?? "https://guardioes-erp.netlify.app").replace(/\/$/, "");
  const text = [
    `Fechamento dos Embaixadores da Palavra · ${monthLabel(c.month)}`, "",
    c.created.length ? `${c.created.length} repasse(s), total ${formatBRL(total)}, com pagamento previsto para ${due}:` : "Nenhum repasse neste mês.",
    ...c.created.map((x) => `  • #${x.number} · ${x.partner}: ${formatBRL(parseMoney(x.net))}`),
    ...(c.carried.length ? ["", "Abaixo do mínimo (passa para o mês seguinte):", ...c.carried.map((x) => `  • ${x.partner}: ${formatBRL(parseMoney(x.total))}`)] : []),
    "", `Já estão no Contas a pagar. Pague o Pix e anexe a NF ou o RPA: ${app}/app/influenciadores/repasses`,
  ].join("\n");
  for (const addr of to) try { await sendMail({ to: addr, subject: `Repasses dos Embaixadores · ${monthLabel(c.month)} · pagar até ${due}`, text }); } catch { /* o fechamento já está feito */ }
}
