import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { markRecoverySeen, recoveryList, templates, type RecoveryFilter } from "@/server/modules/sales/recovery";
import { requireTenant } from "@/server/web/session";
import { ArchiveButton, ContactForm, RecoveryWhats, TemplateForm } from "./client";

export const metadata = { title: "Recuperar vendas" };

const STATE: Record<string, { label: string; cls: string }> = {
  aguardando: { label: "Aguardando pagamento", cls: "info" }, abandonado: { label: "Abandonado", cls: "warn" }, recusado: { label: "Recusado", cls: "danger" },
  pago: { label: "Pago", cls: "ok" }, recuperado: { label: "Recuperado", cls: "ok" }, cancelado: { label: "Cancelado", cls: "" }, substituido: { label: "Substituído", cls: "" },
};
const RESULT: Record<string, string> = { vai_pagar: "vai pagar", sem_resposta: "sem resposta", desistiu: "desistiu" };
const TABS: { k: RecoveryFilter; label: string }[] = [
  { k: "contatar", label: "Para contatar" }, { k: "contatados", label: "Contatados" }, { k: "recuperados", label: "Recuperados" }, { k: "arquivados", label: "Arquivados" }, { k: "todos", label: "Todos" },
];
const brl = (v: number | string) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dt = (d: Date | null) => d ? d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "";

export default async function Page({ searchParams }: { searchParams: Promise<{ f?: string; m?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { f, m } = await searchParams;
  const filter = (TABS.some((x) => x.k === f) ? f : "contatar") as RecoveryFilter;
  const [r, tpl] = await Promise.all([recoveryList(t, filter, m), templates(t)]);
  await markRecoverySeen(t);
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="page-head">
        <div><h1>Recuperar vendas</h1>
          <p>Pedidos do site que começaram e não foram pagos. Ficam só aqui: não entram em faturamento, estoque, contas nem clientes. Quando pagam, o pedido entra normalmente em Pedidos.</p></div>
      </div>
      <section className="fin-kpis" aria-label="Resumo do mês">
        <div className="tile"><div className="label">Para contatar</div><div className="value sm">{r.counts.contatar}</div><div className="hint">pessoas</div></div>
        <div className="tile"><div className="label">Recuperadas no mês</div><div className="value sm">{brl(r.summary.recoveredAmount)}</div><div className="hint">{r.summary.recoveredCount} {r.summary.recoveredCount === 1 ? "venda" : "vendas"}</div></div>
        <div className="tile"><div className="label">Contatos no mês</div><div className="value sm">{r.summary.contacted}</div><div className="hint">registrados</div></div>
        <div className="tile"><div className="label">Taxa de recuperação</div><div className="value sm">{r.summary.rate === null ? "—" : `${r.summary.rate}%`}</div><div className="hint">recuperadas ÷ contatadas</div></div>
      </section>
      <nav className="row" style={{ gap: 8, margin: "16px 0 12px", flexWrap: "wrap" }} aria-label="Filtro">
        {TABS.map((x) => (
          <Link key={x.k} href={x.k === "contatar" ? "/app/recuperar" : `/app/recuperar?f=${x.k}`} className={`btn btn-sm ${filter === x.k ? "btn-primary" : "btn-ghost"}`}>
            {x.label} <span className="badge" style={{ marginLeft: 4, color: "var(--navy)" }}>{r.counts[x.k]}</span>
          </Link>
        ))}
      </nav>
      <section className="card">
        {r.rows.length === 0 ? (
          <div className="empty"><h3>{filter === "contatar" ? "Ninguém para contatar agora" : "Nada por aqui"}</h3>
            <p>A lista se atualiza junto com a importação dos pedidos do site.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Quando</th><th>Cliente</th><th>Kit</th><th className="num">Valor</th><th>Situação</th><th>Contato</th>{manage && <th></th>}</tr></thead>
            <tbody>{r.rows.map((x) => {
              const st = STATE[x.payState];
              const open = ["aguardando", "abandonado", "recusado"].includes(x.payState);
              return (
                <tr key={x.id}>
                  <td>{dt(x.createdOnSite)}<span className="sub mono">{x.externalRef}</span></td>
                  <td>{x.customerName ?? <span className="sub">dados apagados (LGPD)</span>}
                    {x.extraTries > 0 && <span className="sub">+{x.extraTries} {x.extraTries === 1 ? "tentativa" : "tentativas"}</span>}</td>
                  <td>{x.kitName}{x.couponCode && <span className="sub mono">cupom {x.couponCode}</span>}</td>
                  <td className="num">{brl(x.amount)}</td>
                  <td><span className={`badge ${st.cls}`}>{st.label}</span>{x.archivedAt && <span className="sub">arquivado</span>}
                    {x.payState === "substituido" && x.replacedBy && <span className="sub">pago no {x.replacedBy}</span>}
                    {(x.payState === "pago" || x.payState === "recuperado") && x.paidAt && <span className="sub">pago {dt(x.paidAt)}</span>}</td>
                  <td>{x.contactedAt ? <>{dt(x.contactedAt)}{x.contactResult && <span className="sub">{RESULT[x.contactResult]}</span>}</>
                    : x.whatsAt ? <span className="sub">WhatsApp aberto {dt(x.whatsAt)}</span> : <span className="sub">—</span>}</td>
                  {manage && <td>
                    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      {open && !x.archivedAt && <RecoveryWhats id={x.id} disabled={x.phone ? null : "Sem WhatsApp neste pedido"} />}
                      {open && !x.archivedAt && <ContactForm id={x.id} result={x.contactResult} />}
                      {(open || x.payState === "substituido" || x.archivedAt) && <ArchiveButton id={x.id} archived={!!x.archivedAt} />}
                    </div></td>}
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>
      <details className="card" style={{ marginTop: 16 }}>
        <summary><b>Mensagens do WhatsApp</b> <span className="sub">editáveis (recuperação e pedido pago/enviado) · use {"{primeiro_nome}"}, {"{pedido}"}, {"{kit}"}, {"{total}"}, {"{cupom}"}, {"{link}"} e {"{rastreio}"}</span></summary>
        <p className="sub" style={{ margin: "8px 0" }}>O {"{link}"} leva ao site com o kit (e o cupom, se a pessoa usou): o link antigo do Mercado Pago expira, então não é enviado.</p>
        {manage ? tpl.map((x) => <TemplateForm key={x.key} k={x.key} label={x.label} body={x.body} />)
          : tpl.map((x) => <p key={x.key}><b>{x.label}</b><br />{x.body}</p>)}
      </details>
      <p className="sub" style={{ marginTop: 12 }}>LGPD: o contato é só sobre esse pedido. Depois de 90 dias sem pagamento, nome, CPF, endereço, telefone e e-mail são apagados automaticamente.</p>
    </>
  );
}
