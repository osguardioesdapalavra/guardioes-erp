import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { ddmm, todayIn } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { envoyNo, housekeeping, listPayouts, monthLabel } from "@/server/modules/marketing/partners";
import { syncPayoutsToSite } from "@/server/modules/marketing/partner-site";
import { requireTenant } from "@/server/web/session";
import { AttachDialog, CloseMonthDialog, PayDialog } from "../forms";
import { PartnerTabs } from "../tabs";

export const metadata = { title: "Repasses dos Embaixadores" };
const brl = (v: string) => formatBRL(parseMoney(v));
const KIND: Record<string, string> = { nf: "NF", rpa: "RPA", comprovante: "Comprovante", outro: "Arquivo" };

export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const actor = { userId: t.userId, orgId: t.orgId, ip: t.ip };
  try { await housekeeping(actor); } catch { /* segue */ }
  // repasse pago pelo Financeiro (ou que o site não recebeu na hora) vai agora para o Painel do Embaixador
  if (can(t, "finance.manage")) try { await syncPayoutsToSite(actor); } catch { /* a rotina diária tenta de novo */ }
  const s = (await searchParams).s === "pago" ? "pago" : (await searchParams).s === "todos" ? "todos" : "aberto";
  const { rows, accounts } = await listPayouts(actor, { status: s });
  const fin = can(t, "finance.manage");
  const today = todayIn(t.timezone);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2 - i, 1));
    return { value: d.toISOString().slice(0, 7), label: d.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
  const total = rows.reduce((a, r) => a + parseMoney(r.x.net), 0n);
  return (
    <>
      <div className="page-head"><div><h1><span aria-hidden>👑</span> Embaixadores da Palavra</h1>
        <p>O sistema fecha o mês sozinho no começo de cada mês e gera os repasses do dia 10. Cada um já está no Contas a pagar (despesa comercial, não custo do produto): pague o Pix e anexe a NF ou o RPA.</p></div>
        {fin && <CloseMonthDialog months={months} />}</div>
      <PartnerTabs on="repasses" />
      <section className="card">
        <div className="card-head"><h2>{s === "aberto" ? `A pagar · ${formatBRL(total)}` : s === "pago" ? "Pagos" : "Todos"}</h2>
          <nav className="seg" aria-label="Filtro">
            <Link className={s === "aberto" ? "on" : ""} href="/app/influenciadores/repasses">A pagar</Link>
            <Link className={s === "pago" ? "on" : ""} href="/app/influenciadores/repasses?s=pago">Pagos</Link>
            <Link className={s === "todos" ? "on" : ""} href="/app/influenciadores/repasses?s=todos">Todos</Link></nav></div>
        {rows.length === 0 ? <p className="muted">{s === "aberto" ? "Nada a pagar agora." : "Nenhum repasse."}</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Repasse</th><th>Embaixador</th><th className="num">Bruto</th><th className="num">Retenções</th><th className="num">Pix</th><th>Vence</th><th>Documentos</th><th /></tr></thead>
            <tbody>{rows.map(({ x, name, instagram, pix, files, number }) => {
              const ret = parseMoney(x.inss) + parseMoney(x.irrf) + parseMoney(x.iss);
              const late = x.status === "aberto" && x.dueOn < today;
              return (
                <tr key={x.id}>
                  <td><b>#{x.number}</b><span className="sub">{monthLabel(x.refMonth.slice(0, 7))}</span></td>
                  <td><Link href={`/app/influenciadores/${x.partnerId}`}>{envoyNo(number) ? `${envoyNo(number)} · ` : ""}{name}</Link>{instagram && <span className="sub">@{instagram}</span>}</td>
                  <td className="num">{brl(x.gross)}</td><td className="num">{ret ? `−${formatBRL(ret)}` : "—"}</td><td className="num"><b>{brl(x.net)}</b></td>
                  <td className={late ? "warn-text" : ""}>{ddmm(x.dueOn)}{x.paidOn ? <span className="sub">pago {ddmm(x.paidOn)}</span> : late ? <span className="sub">atrasado</span> : null}</td>
                  <td className="small">{files.length ? files.map((f) => <a key={f.id} href={`/api/v1/anexos/${f.id}`} target="_blank" rel="noopener" style={{ display: "block" }}>{KIND[f.kind]}</a>)
                    : x.status === "pago" ? <span className="warn-text">falta {x.taxDoc === "rpa" ? "RPA" : "NF"}</span> : "—"}</td>
                  <td className="nowrap">{fin && x.status === "aberto" && <PayDialog partnerId={x.partnerId} accounts={accounts} today={today}
                      payout={{ id: x.id, number: x.number, net: x.net, taxDoc: x.taxDoc, who: instagram ? `@${instagram}` : name, pix }} />}
                    {fin && x.status !== "cancelado" && <AttachDialog payoutId={x.id} partnerId={x.partnerId} taxDoc={x.taxDoc} />}</td>
                </tr>);
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
