import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { ARK_STATUS, COMMISSION_STATE, CONTENT_KINDS, envoyNo, envoyTitle, MODELS, monthLabel, partnerDetail, payAccounts } from "@/server/modules/marketing/partners";
import { requireTenant } from "@/server/web/session";
import { AdjustmentDialog, ArkForm, AttachDialog, CancelPayoutButton, ContentCancelButton, ContentDeliveredDialog, ContentDialog, DeleteAdjustmentButton, EnvoyActiveButton, EnvoyDialog, EnvoyMessages, PanelLink, PayDialog, TaxForm } from "../forms";

export const metadata = { title: "Embaixador da Palavra" };
const brl = (v: string) => formatBRL(parseMoney(v));
const day = (d: string | Date) => (typeof d === "string" ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }));
const STATE_BADGE: Record<string, string> = { a_liberar: "info", liberada: "ok", em_pagamento: "warn", paga: "ok", cancelada: "danger", estornada: "danger" };
const PAYOUT_BADGE: Record<string, string> = { aberto: "warn", pago: "ok", cancelado: "danger" };
const ADJ: Record<string, string> = { estorno: "Estorno", conteudo_cancelado: "Conteúdo cancelado", pago_site: "Pago pelo site", manual: "Ajuste" };
const KIND: Record<string, string> = { nf: "NF", rpa: "RPA", comprovante: "Comprovante", outro: "Arquivo" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { id } = await params;
  const actor = { userId: t.userId, orgId: t.orgId, ip: t.ip };
  const d = await partnerDetail(actor, id);
  const fin = can(t, "finance.manage");
  const accounts = fin ? await payAccounts(actor) : [];
  const p = d.partner;
  const who = p.instagram ? `@${p.instagram}` : p.name;
  const sum = (rows: { amount: string }[]) => rows.reduce((a, r) => a + parseMoney(r.amount), 0n);
  const by = (s: string) => d.commissions.filter((c) => c.state === s);
  const T = envoyTitle(p.gender), no = envoyNo(p.number);
  const manage = can(t, "sales.manage");
  // dados dos modelos de mensagem: o mês que fecha no próximo dia 10 é o anterior
  const prev = (() => { const [y, m] = d.today.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); })();
  const prevComms = d.commissions.filter((c) => c.state !== "cancelada" && c.state !== "estornada"
    && new Intl.DateTimeFormat("en-CA", { timeZone: t.timezone }).format(new Date(c.paidAt)).slice(0, 7) === prev);
  const openPayout = d.payouts.find((x) => x.status === "aberto");
  const lastPaid = d.payouts.find((x) => x.status === "pago");
  const nextContent = d.contents.find((c) => c.status === "combinado");
  const msgData = { name: p.name, gender: p.gender, number: p.number, coupon: p.couponCode, discountPct: p.discountPct, commissionPct: p.commissionPct,
    tracking: p.arkTracking,
    month: { label: monthLabel(prev), orders: prevComms.length, packs: prevComms.reduce((a, c) => a + c.packs, 0),
      released: openPayout ? brl(openPayout.net) : formatBRL(sum(by("liberada"))) },
    paid: lastPaid ? { amount: brl(lastPaid.net), month: monthLabel(lastPaid.refMonth.slice(0, 7)) } : null,
    content: nextContent ? { kind: CONTENT_KINDS[nextContent.kind] ?? nextContent.kind, date: ddmm(nextContent.contentDate), value: brl(nextContent.value) } : null };
  return (
    <>
      <div className="crumbs"><Link href="/app/influenciadores">Embaixadores</Link> / {no ? `${no} · ` : ""}{p.name}</div>
      <div className="page-head">
        <div className="envoy-head">
          {p.number && <span className="envoy-no" aria-label={`${T} ${no}`}><small>Nº</small>{String(p.number).padStart(2, "0")}</span>}
          <div><span className="selo-emb">{T} da Palavra</span>
            <h1 style={{ marginTop: 4 }}>{p.name} {!p.active && <span className="badge">missão pausada</span>}</h1>
            <p>{p.instagram && <>@{p.instagram} · </>}cupom <b className="mono">{p.couponCode ?? "—"}</b> · {MODELS[p.model]} · as famílias ganham {Number(p.discountPct)}% de desconto e {p.gender === "a" ? "ela" : "ele"} recebe {Number(p.commissionPct)}% de comissão{p.city ? ` · ${p.city}` : ""}</p>
            <p className="versiculo">“Somos embaixadores de Cristo.”<cite>2 Coríntios 5:20</cite></p></div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {manage && p.externalId && <EnvoyDialog e={{ id: p.id, name: p.name, gender: p.gender, instagram: p.instagram, whatsapp: p.whatsapp, email: p.email, pix: p.pixKey,
            city: p.city, notes: p.notes, model: p.model, discountPct: p.discountPct, commissionPct: p.commissionPct, coupon: p.couponCode,
            uf: p.addrUf, cep: p.addrCep, street: p.addrStreet, number: p.addrNumber, complement: p.addrComplement, district: p.addrDistrict }} />}
          {manage && p.externalId && <EnvoyActiveButton partnerId={p.id} active={p.active} title={`${p.gender === "a" ? "a" : "o"} ${T} ${p.name.split(" ")[0]}`} />}
          {fin && <AdjustmentDialog partnerId={p.id} today={d.today} />}
        </div>
      </div>

      <section className="tiles cols-4" aria-label="Resumo">
        <div className="tile"><div className="label">A liberar</div><div className="value sm">{formatBRL(sum(by("a_liberar")))}</div><div className="hint">{by("a_liberar").length} venda(s)</div></div>
        <div className="tile ok"><div className="label">Liberada</div><div className="value sm a-receber">{formatBRL(sum(by("liberada")))}</div><div className="hint">entra no próximo fechamento</div></div>
        <div className="tile warn"><div className="label">Em pagamento</div><div className="value sm">{formatBRL(d.payouts.filter((x) => x.status === "aberto").reduce((a, x) => a + parseMoney(x.net), 0n))}</div><div className="hint">repasse aberto</div></div>
        <div className="tile"><div className="label">Já pago</div><div className="value sm">{formatBRL(d.payouts.filter((x) => x.status === "pago").reduce((a, x) => a + parseMoney(x.net), 0n))}</div><div className="hint">{d.payouts.filter((x) => x.status === "pago").length} repasse(s)</div></div>
      </section>

      <div className="grid-2-even" style={{ marginTop: 16 }}>
        <section className="card" aria-labelledby="arca-h">
          <div className="card-head"><h2 id="arca-h">📦 Arca do Embaixador</h2>
            <span className={`badge ${p.arkStatus === "entregue" ? "ok" : p.arkStatus === "enviada" ? "info" : p.arkStatus === "preparando" ? "warn" : ""}`}>{ARK_STATUS[p.arkStatus as keyof typeof ARK_STATUS]}</span></div>
          <p className="small" style={{ marginTop: 0 }}>{p.addrStreet || p.addrCep
            ? <>Enviar para: <b>{[p.addrStreet && `${p.addrStreet}${p.addrNumber ? `, ${p.addrNumber}` : ""}`, p.addrComplement, p.addrDistrict, [p.city, p.addrUf].filter(Boolean).join("/"),
              p.addrCep && `CEP ${p.addrCep.replace(/^(\d{5})(\d{3})$/, "$1-$2")}`].filter(Boolean).join(" · ")}</b></>
            : <span className="muted">Sem endereço: preencha em “Editar cadastro” para enviar a Arca.</span>}</p>
          {can(t, "sales.manage")
            ? <ArkForm partnerId={p.id} today={d.today} a={{ status: p.arkStatus, sentOn: p.arkSentOn, tracking: p.arkTracking, cost: p.arkCost, notes: p.arkNotes }} />
            : <p className="small">{p.arkSentOn ? `Enviada em ${ddmm(p.arkSentOn)}` : "Ainda não enviada"}{p.arkTracking ? ` · rastreio ${p.arkTracking}` : ""}</p>}
        </section>
        <section className="card" aria-labelledby="msg-h">
          <div className="card-head"><h2 id="msg-h">Mensagens para {p.gender === "a" ? "a" : "o"} {T}</h2><span className="muted small">WhatsApp, já no tom da missão</span></div>
          {manage && p.externalId && <div className="field" style={{ marginBottom: 8 }}><span className="small"><b>Painel {p.gender === "a" ? "da Embaixadora" : "do Embaixador"}</b> (só dele, não compartilhar)</span>
            <PanelLink partnerId={p.id} link={d.panelLink} /></div>}
          <EnvoyMessages data={msgData} phone={p.whatsapp} panel={d.panelLink} />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Repasses</h2><span className="muted small">vencimento todo dia 10 · o Pix sai pela tela ou pelo Financeiro</span></div>
        {d.payouts.length === 0 ? <p className="muted">Nenhum repasse ainda. O primeiro sai no fechamento do mês em que houver pelo menos o valor mínimo liberado.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Repasse</th><th className="num">Comissões</th><th className="num">Conteúdos</th><th className="num">Ajustes</th><th className="num">Retenções</th>
              <th className="num">Pix</th><th>Vence</th><th>Situação</th><th>Documentos</th><th /></tr></thead>
            <tbody>{d.payouts.map((x) => {
              const ret = parseMoney(x.inss) + parseMoney(x.irrf) + parseMoney(x.iss);
              return (
                <tr key={x.id} className={x.status === "cancelado" ? "struck" : ""}>
                  <td><b>#{x.number}</b><span className="sub">{monthLabel(x.refMonth.slice(0, 7))}</span></td>
                  <td className="num">{brl(x.commissionAmount)}</td><td className="num">{brl(x.contentsAmount)}</td>
                  <td className={`num ${parseMoney(x.adjustmentsAmount) < 0n ? "amount-neg" : ""}`}>{brl(x.adjustmentsAmount)}</td>
                  <td className="num">{ret ? `−${formatBRL(ret)}` : "—"}</td><td className="num"><b>{brl(x.net)}</b></td>
                  <td>{ddmm(x.dueOn)}{x.paidOn && <span className="sub">pago {ddmm(x.paidOn)}</span>}</td>
                  <td><span className={`badge ${PAYOUT_BADGE[x.status]}`}>{x.status === "aberto" ? "A pagar" : x.status === "pago" ? "Pago" : "Cancelado"}</span></td>
                  <td className="small">{x.files.length ? x.files.map((f) => <a key={f.id} href={`/api/v1/anexos/${f.id}`} target="_blank" rel="noopener" style={{ display: "block" }}>{KIND[f.kind]}{x.docNumber && f.kind !== "comprovante" ? ` ${x.docNumber}` : ""}</a>)
                    : x.status === "pago" ? <span className="warn-text">falta {x.taxDoc === "rpa" ? "RPA" : "NF"}</span> : "—"}</td>
                  <td className="nowrap">{fin && x.status === "aberto" && <PayDialog partnerId={p.id} accounts={accounts} today={d.today}
                      payout={{ id: x.id, number: x.number, net: x.net, taxDoc: x.taxDoc, who, pix: p.pixKey }} />}
                    {fin && x.status !== "cancelado" && <AttachDialog payoutId={x.id} partnerId={p.id} taxDoc={x.taxDoc} />}
                    {fin && x.status === "aberto" && <CancelPayoutButton payoutId={x.id} partnerId={p.id} />}</td>
                </tr>);
            })}</tbody>
          </table></div>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Frutos da missão</h2><span className="muted small">comissão = {Number(p.commissionPct)}% sobre o produto com desconto, sem frete</span></div>
        {d.commissions.length === 0 ? <p className="muted">Nenhuma família alcançada com o cupom ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Pedido</th><th>Pago em</th><th>Kit</th><th className="num">Base</th><th className="num">%</th><th className="num">Comissão</th><th>Situação</th></tr></thead>
            <tbody>{d.commissions.map((c) => (
              <tr key={c.id} className={c.state === "cancelada" ? "struck" : ""}>
                <td><Link href={`/app/pedidos/${c.orderId}`}>#{c.number}</Link><span className="sub mono">{c.couponCode}</span></td>
                <td>{day(new Date(c.paidAt))}</td><td>{c.items ?? "—"}<span className="sub">{c.packs} pacotinho(s)</span></td>
                <td className="num">{brl(c.base)}</td><td className="num">{Number(c.pct)}%</td><td className="num"><b>{brl(c.amount)}</b></td>
                <td><span className={`badge ${STATE_BADGE[c.state]}`}>{COMMISSION_STATE[c.state]}</span>
                  <span className="sub">{c.state === "a_liberar" ? `libera ${ddmm(c.releasesOn)}` : c.payoutNumber ? `repasse #${c.payoutNumber}` : c.cancelReason ?? ""}</span></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      <div className="grid-2-even" style={{ marginTop: 16 }}>
        <section className="card">
          <div className="card-head"><h2>Conteúdos</h2>{manage && p.externalId ? <ContentDialog partnerId={p.id} today={d.today} /> : <span className="muted small">combinados</span>}</div>
          {d.contents.length === 0 ? <p className="muted">Nenhum conteúdo combinado.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Conteúdo</th><th className="num">Valor</th><th>Situação</th><th /></tr></thead>
              <tbody>{d.contents.map((c) => (
                <tr key={c.id} className={c.status === "cancelado" ? "struck" : ""}>
                  <td>{CONTENT_KINDS[c.kind]} · {ddmm(c.contentDate)}{c.link && <a className="sub" href={c.link} target="_blank" rel="noopener noreferrer">ver publicação</a>}</td>
                  <td className="num">{brl(c.value)}</td>
                  <td>{c.paidOnSite ? <span className="badge ok">Pago pelo site</span> : c.payoutId ? <span className="badge ok">No repasse</span>
                    : c.status === "entregue" ? <span className="badge warn">Entregue · a pagar</span> : c.status === "cancelado" ? <span className="badge danger">Cancelado</span>
                    : <span className="badge info">Combinado</span>}</td>
                  <td className="nowrap">{manage && c.externalId && !c.payoutId && !c.paidOnSite && c.status !== "cancelado" && <>
                    {c.status === "combinado" && <ContentDeliveredDialog partnerId={p.id} contentId={c.id} what={`${CONTENT_KINDS[c.kind]} de ${ddmm(c.contentDate)}`} link={c.link} />}
                    <ContentCancelButton partnerId={p.id} contentId={c.id} what={`${CONTENT_KINDS[c.kind]} de ${ddmm(c.contentDate)}`} /></>}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </section>
        <section className="card">
          <div className="card-head"><h2>Ajustes</h2><span className="muted small">entram no próximo repasse</span></div>
          {d.adjustments.length === 0 ? <p className="muted">Nenhum ajuste.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Ajuste</th><th className="num">Valor</th><th /></tr></thead>
              <tbody>{d.adjustments.map((a) => (
                <tr key={a.id}>
                  <td>{ADJ[a.kind]} · {ddmm(a.adjDate)}<span className="sub">{a.description}</span></td>
                  <td className={`num ${parseMoney(a.amount) < 0n ? "amount-neg" : ""}`}>{brl(a.amount)}<span className="sub">{a.payoutId ? "no repasse" : "pendente"}</span></td>
                  <td>{fin && a.kind === "manual" && !a.payoutId && <DeleteAdjustmentButton id={a.id} partnerId={p.id} />}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </section>
      </div>

      {d.finance && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Pagamento e documento fiscal</h2><span className="muted small">só no ERP; o resto do cadastro vem do site</span></div>
          <p className="small">Pix: <b className="mono">{p.pixKey ?? "não informado no site"}</b>{p.whatsapp && <> · WhatsApp {p.whatsapp}</>}{p.email && <> · {p.email}</>}</p>
          {fin ? <TaxForm id={p.id} taxDoc={p.taxDoc} taxId={p.taxId} legalName={p.legalName} />
            : <p className="small">Documento: {p.taxDoc === "rpa" ? "RPA" : p.taxDoc === "nf" ? "NF (MEI)" : "a definir"}</p>}
        </section>
      )}
    </>
  );
}
