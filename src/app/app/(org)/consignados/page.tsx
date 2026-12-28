import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { formatBRL } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { CONTACT_KINDS, consignmentBoard } from "@/server/modules/consignment/consignment";
import { formatOrderNumber, SETTLE_RULES } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { ContactDialog } from "./contact-form";

export const metadata = { title: "Consignados" };

const br = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const digits = (p: string | null) => (p ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
const ago = (n: number | null) => (n === null ? "" : n === 0 ? "hoje" : n === 1 ? "ontem" : `há ${n} dias`);

/** Todos os consignados num lugar: para ligar, visitar e saber quanto está "na rua". */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const b = await consignmentBoard(t);
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="page-head">
        <div><h1>Consignados</h1>
          <p>Onde estão os pacotes que deixamos nas lojas, quanto vale o que está lá e quanto dos acertos falta receber. Quem precisa de atenção aparece primeiro.</p></div>
        {manage && <div className="row" style={{ gap: 8 }}><Link className="btn btn-accent" href="/app/pedidos/novo?modalidade=consignacao">Novo consignado</Link></div>}
      </div>

      <section className="fin-kpis" aria-label="Resumo">
        <div className="tile"><div className="label">Pontos com consignado</div><div className="value sm">{b.points}</div>
          <div className="hint">{b.attention ? `${b.attention} precisam de atenção` : "tudo em dia"}</div></div>
        <div className="tile"><div className="label">Pacotes nas lojas</div><div className="value sm">{b.packs.toLocaleString("pt-BR")}</div><div className="hint">continuam nossos até o acerto</div></div>
        <div className="tile"><div className="label">Valor nas lojas</div><div className="value sm">{formatBRL(b.value)}</div><div className="hint">se vender tudo, pelo preço combinado</div></div>
        <div className={`tile ${b.late > 0n ? "warn" : ""}`}><div className="label">A receber dos acertos</div><div className="value sm">{formatBRL(b.open)}</div>
          <div className="hint">{b.late > 0n ? `${formatBRL(b.late)} atrasado` : "nada atrasado"}</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        {b.list.length === 0 ? (
          <div className="empty"><h3>Nenhum consignado aberto</h3><p>Quando deixar pacotes numa loja (Pedido › Consignação), ela aparece aqui.</p></div>
        ) : (
          <div className="table-wrap scroll-x"><table className="consig-table">
            <thead><tr><th>Ponto</th><th>Na loja</th><th>Acerto</th><th>A receber</th><th>Último contato</th><th></th></tr></thead>
            <tbody>{b.list.map((r) => {
              const wa = digits(r.phone);
              return (
                <tr key={r.id} className={r.lateSettle || r.late > 0n ? "row-warn" : undefined}>
                  <td><Link href={`/app/clientes/${r.customerId}`}><b>{r.name}</b></Link>
                    <div className="muted small">{[r.city && `${r.city}${r.uf ? `/${r.uf}` : ""}`, r.contactName].filter(Boolean).join(" · ")}</div>
                    {wa && <div className="small"><a href={`https://api.whatsapp.com/send?phone=55${wa}`} target="_blank" rel="noreferrer">WhatsApp</a> · <a href={`tel:+55${wa}`}>Ligar</a></div>}</td>
                  <td><b>{r.packs}</b> pacotes<div className="muted small">{formatBRL(r.value)} · desde {br(r.shipped)}</div>
                    {r.sold > 0 && <div className="muted small">{r.sold} já vendidos</div>}</td>
                  <td>{r.lastSettled ? <>último {br(r.lastSettled)}</> : <span className="muted">nenhum ainda</span>}
                    <div className="small">{r.nextSettle ? <span className={r.lateSettle ? "badge warn" : "muted"}>{r.lateSettle ? "atrasado: " : "próximo "}{br(r.nextSettle)}</span>
                      : <span className="muted">{SETTLE_RULES[r.rule] ?? ""}</span>}</div></td>
                  <td className="money">{r.open > 0n ? formatBRL(r.open) : <span className="muted">—</span>}{r.late > 0n && <div className="small" style={{ color: "var(--danger)" }}>{formatBRL(r.late)} atrasado</div>}</td>
                  <td>{r.contact ? <>{CONTACT_KINDS[r.contact.kind]} {ago(r.contact.days)}{r.contact.note && <div className="muted small clamp2" title={r.contact.note}>{r.contact.note}</div>}</>
                      : <span className="muted">nenhum anotado</span>}
                    {r.nextContact && <div className="small"><span className={r.contactDue ? "badge warn" : "muted"}>falar {r.contactDue ? "agora" : `em ${br(r.nextContact)}`}</span></div>}
                    {!r.nextContact && r.contactDue && <div className="small"><span className="badge warn">falar com ele</span></div>}</td>
                  <td><div className="row" style={{ gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {manage && <ContactDialog customerId={r.customerId} name={r.name} today={b.today} />}
                    <Link className="btn btn-ghost btn-sm" href={`/app/pedidos/${r.id}`}>Acerto · {formatOrderNumber(r.number)}</Link></div></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>Atenção primeiro: acerto atrasado, boleto de acerto atrasado, contato marcado para hoje ou mais de 30 dias sem falar com a loja.</p>
      </section>
    </>
  );
}
