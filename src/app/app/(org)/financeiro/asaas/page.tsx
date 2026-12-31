import Link from "next/link";
import { linkAsaasAction, syncAsaasAction } from "@/app/actions/asaas";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { SearchSelect } from "@/app/ui/search-select";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { can } from "@/server/modules/access/context";
import { asaasBoard, asaasStatusLabel } from "@/server/modules/finance/asaas";
import { formatOrderNumber } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { FinTabs } from "../tabs";

export const metadata = { title: "Asaas · Financeiro" };
const br = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const brl = (v: string | null) => formatBRL(parseMoney(v ?? "0"));
const when = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Asaas (só leitura): boletos e cobranças, ligação com o a receber, baixa automática e conferência de saldo. */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "finance.read")) return <NoAccess />;
  const b = await asaasBoard(t);
  const manage = can(t, "finance.manage");
  const diff = b.asaasBalance === null ? null : b.asaasBalance - b.erpBalance;
  const tone = (s: string, due: string | null) => s === "RECEIVED" ? "ok" : s === "OVERDUE" || (s === "PENDING" && due !== null && due < b.today) ? "danger" : "warn";

  return (
    <>
      <div className="page-head">
        <div><h1>Financeiro</h1><p>Boletos e cobranças do Asaas: o que está em aberto, o que venceu e o que já caiu. O ERP só lê o Asaas, nunca move dinheiro.</p></div>
        {manage && b.configured && (
          <ActionForm action={syncAsaasAction} inline><Submit className="btn btn-primary" pendingText="Buscando no Asaas…">Atualizar agora</Submit></ActionForm>
        )}
      </div>
      <FinTabs on="asaas" />

      {!b.configured ? <Setup /> : (
        <>
          <p className="muted small" style={{ margin: "0 0 12px" }}>
            {b.syncedAt ? <>Última leitura do Asaas: <b>{when(b.syncedAt)}</b>. </> : <>Ainda não li o Asaas: clique em <b>Atualizar agora</b>. </>}
            {b.webhookConfigured ? "Pagamentos entram na hora pelo aviso do Asaas." : "O aviso na hora ainda não está ligado: a leitura é feita uma vez por dia ou no botão."}
          </p>
          {b.error && <div className="alert error" style={{ marginBottom: 12 }}><b>A última leitura falhou:</b> {b.error}</div>}

          <section className="fin-kpis" aria-label="Asaas">
            <div className="tile"><div className="label">Em aberto no Asaas</div><div className="value sm">{formatBRL(b.totals.open)}</div>
              <div className="hint">{b.open.length} cobrança(s) aguardando pagamento</div></div>
            <div className={`tile ${b.late.length ? "danger" : ""}`}><div className="label">Vencidas</div><div className="value sm">{formatBRL(b.totals.late)}</div>
              <div className="hint">{b.late.length ? `${b.late.length} para cobrar` : "nenhuma vencida"}</div></div>
            <div className="tile ok"><div className="label">Recebido no mês</div><div className="value sm">{formatBRL(b.totals.received)}</div>
              <div className="hint">{b.received.length} pagamento(s), já sem a tarifa{b.feesMonth.count ? ` · tarifas avulsas no mês: ${formatBRL(b.feesMonth.total)} (lançadas sozinhas)` : ""}</div></div>
            <div className={`tile ${diff !== null && diff !== 0n ? "warn" : b.asaasBalance === null || b.asaasBalance === 0n ? "" : b.asaasBalance < 0n ? "danger" : "ok"}`}><div className="label">Saldo: Asaas × ERP</div>
              <div className="value sm">{b.asaasBalance === null ? "—" : formatBRL(b.asaasBalance)}</div>
              <div className="hint">{b.asaasBalance === null ? "a chave não lê o extrato (marque Leitura em Extrato)"
                : diff === 0n ? "bate com a conta Asaas do ERP" : `ERP mostra ${formatBRL(b.erpBalance)}: falta lançar saque ou ajuste (${formatBRL(diff ?? 0n)})`}</div></div>
          </section>

          {b.unlinked.length > 0 && (
            <section className="card" style={{ marginTop: 16 }}>
              <div className="card-head"><h2>Cobranças sem conta a receber ({b.unlinked.length})</h2>
                <span className="muted small">o ERP liga sozinho quando valor e cliente batem; aqui ficam as que não deu para ter certeza</span></div>
              <div className="table-wrap"><table>
                <thead><tr><th>Cliente no Asaas</th><th>Valor</th><th>Vencimento</th><th>Situação</th><th style={{ minWidth: 320 }}>Ligar a</th></tr></thead>
                <tbody>{b.unlinked.map((r) => {
                  const v = parseMoney(r.value);
                  const opts = [...b.options].sort((x, y) => {
                    const dx = parseMoney(x.amount) - v, dy = parseMoney(y.amount) - v;
                    return Number((dx < 0n ? -dx : dx) - (dy < 0n ? -dy : dy));
                  }).map((o) => ({ value: o.id, label: `${o.counterparty ?? o.description} · ${brl(o.amount)}`,
                    hint: `${o.description} · vence ${br(o.due)}${o.status === "liquidado" ? " · já baixada" : ""}` }));
                  return (
                    <tr key={r.id}>
                      <td>{r.customer_name ?? "—"}{r.description && <div className="muted small">{r.description}</div>}</td>
                      <td className="money">{brl(r.value)}</td><td>{br(r.due)}</td>
                      <td><span className={`badge ${tone(r.status, r.due)}`}>{asaasStatusLabel(r.status)}</span></td>
                      <td>{manage ? (
                        <ActionForm action={linkAsaasAction} inline>
                          <input type="hidden" name="paymentId" value={r.id} />
                          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                            <SearchSelect name="entryId" options={opts} required ariaLabel="Conta a receber" placeholder="Busque o cliente ou o valor…" />
                            <Submit className="btn btn-sm" pendingText="Ligando…">Ligar</Submit>
                          </div>
                        </ActionForm>) : "—"}</td>
                    </tr>);
                })}</tbody>
              </table></div>
            </section>
          )}

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card-head"><h2>Em aberto no Asaas</h2><span className="muted small">vencidas em vermelho: cobre pelo link do boleto</span></div>
            {b.open.length === 0 ? <p className="muted">Nenhuma cobrança em aberto.</p> : <Rows rows={b.open} tone={tone} manage={manage} />}
          </section>

          {b.toCheck.length > 0 && (
            <section className="card" style={{ marginTop: 16 }}>
              <div className="card-head"><h2>Outras movimentações do extrato</h2>
                <span className="muted small">não são cobrança nem tarifa: confira (um saque para o Banco você lança como transferência)</span></div>
              <div className="table-wrap"><table>
                <thead><tr><th>Dia</th><th>O que é</th><th>Valor</th></tr></thead>
                <tbody>{b.toCheck.map((t) => (
                  <tr key={t.id}><td className="nowrap">{br(t.day)}</td><td>{t.description ?? t.type}<div className="muted small">{t.type}</div></td>
                    <td className={`money ${parseMoney(t.value) < 0n ? "neg" : ""}`}>{brl(t.value)}</td></tr>))}</tbody>
              </table></div>
            </section>
          )}

          {b.received.length > 0 && (
            <section className="card" style={{ marginTop: 16 }}>
              <div className="card-head"><h2>Recebido no mês</h2><span className="muted small">a baixa no financeiro é automática quando a cobrança está ligada</span></div>
              <Rows rows={b.received} tone={tone} manage={manage} paid />
            </section>
          )}
        </>
      )}
      <Safety />
    </>
  );
}

type Row = Awaited<ReturnType<typeof asaasBoard>>["open"][number];
function Rows({ rows, tone, manage, paid }: { rows: Row[]; tone: (s: string, d: string | null) => string; manage: boolean; paid?: boolean }) {
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>{paid ? "Pago em" : "Vence"}</th><th>Cliente</th><th>Valor</th><th>Situação</th><th>No ERP</th><th></th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}>
          <td className="nowrap">{br(paid ? r.paid : r.due)}</td>
          <td>{r.customer_name ?? "—"}<div className="muted small">{r.billing_type === "PIX" ? "Pix" : r.billing_type === "BOLETO" ? "Boleto" : r.billing_type ?? ""}</div></td>
          <td className="money">{brl(r.value)}{paid && r.net && <div className="muted small">líquido {brl(r.net)}</div>}</td>
          <td><span className={`badge ${tone(r.status, r.due)}`}>{asaasStatusLabel(r.status)}</span></td>
          <td>{r.fin_entry_id ? (r.order_id ? <Link href={`/app/pedidos/${r.order_id}`}>{formatOrderNumber(Number(r.order_number))}</Link> : r.entry_desc)
            : <span className="muted">sem ligação</span>}
            {r.settled_by_erp && <div className="muted small">baixado pelo Asaas</div>}
            {manage && r.fin_entry_id && !r.settled_by_erp && (
              <ActionForm action={linkAsaasAction} inline confirm="Desfazer a ligação desta cobrança?">
                <input type="hidden" name="paymentId" value={r.id} /><input type="hidden" name="entryId" value="" />
                <Submit className="btn btn-ghost btn-sm" pendingText="…">desligar</Submit>
              </ActionForm>)}</td>
          <td style={{ textAlign: "right" }}>{r.invoice_url && <a href={r.invoice_url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">Ver cobrança</a>}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

function Setup() {
  return (
    <section className="card">
      <div className="card-head"><h2>Ligar o Asaas com segurança (uma vez só)</h2></div>
      <ol className="steps-list">
        <li><b>Crie uma chave só de leitura.</b> No site do Asaas (não no app): Integrações › Chaves de API › Gerar chave. Nome: <i>ERP Guardiões (leitura)</i>.
          Nas permissões, marque <b>só Leitura</b> em <b>Cobranças</b>, <b>Clientes</b> e <b>Extrato</b>. Todo o resto desmarcado (principalmente Transferências, Pix e Pagamento de contas).
          Atenção: se não marcar nada, o Asaas cria a chave podendo tudo.</li>
        <li><b>Cole a chave só no Netlify.</b> Netlify › guardioes-erp › Site configuration › Environment variables: <code>ASAAS_API_KEY</code> = a chave.
          Ela aparece uma vez só no Asaas; não mande para ninguém, nem para mim.</li>
        <li><b>Aviso na hora (opcional, recomendado).</b> Invente um token com 32+ letras e números e cadastre no Netlify como <code>ASAAS_WEBHOOK_TOKEN</code>.
          No Asaas: Integrações › Webhooks › novo, URL <code>https://guardioes-erp.netlify.app/api/integracoes/asaas</code>, o mesmo token, eventos de <b>Cobranças</b>.</li>
        <li><b>Trava de saque.</b> No Asaas, em Integrações, procure <b>Validação de saque via webhook</b> (mecanismos de segurança). URL
          <code>https://guardioes-erp.netlify.app/api/integracoes/asaas/saque</code>. Ligue <b>só para a API</b> (deixe desligado para o site/app, senão seus próprios saques são recusados).
          O ERP recusa qualquer saque pedido pela API e te manda um e-mail de alerta.</li>
        <li>Me avise que eu publico de novo (o Netlify só lê variáveis novas na próxima publicação).</li>
      </ol>
    </section>
  );
}

function Safety() {
  return (
    <details className="card" style={{ marginTop: 16 }}>
      <summary style={{ cursor: "pointer", fontWeight: 800 }}>Por que essa ligação não deixa ninguém mexer no seu dinheiro</summary>
      <ul className="small" style={{ marginBottom: 0 }}>
        <li>O ERP só sabe <b>ler</b> o Asaas: não existe nenhum código aqui que crie cobrança, transfira, pague ou saque.</li>
        <li>A chave tem só permissão de leitura: mesmo que vazasse, ela não move dinheiro.</li>
        <li>Saque pedido pela API é recusado pela trava e você recebe um e-mail.</li>
        <li>A chave fica só no Netlify (fora do código, do GitHub e da tela). Se desconfiar de algo, desabilite a chave no Asaas: o ERP para de ler e nada mais acontece.</li>
        <li>O maior risco é a sua conta do Asaas: verificação em duas etapas, senha única, só você administrador, e nunca passe código de SMS a ninguém.</li>
      </ul>
    </details>
  );
}
