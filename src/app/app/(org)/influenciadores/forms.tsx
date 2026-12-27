"use client";

import {
  adjustmentAction, arkAction, attachAction, cancelPayoutAction, closeMonthAction, contentAction, contentStatusAction, deleteAdjustmentAction,
  envoyAction, envoyActiveAction, panelLinkAction, payPayoutAction, settingsAction, syncPartnersAction, taxAction,
} from "@/app/actions/partners";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { AddressFields } from "@/app/ui/address-fields";
import { Modal } from "@/app/ui/modal";
import { DateChips } from "@/app/ui/date-chips";
import { Happen } from "@/app/ui/happen";
import { toast } from "@/app/ui/toast";
import { useState } from "react";
import { envoyMessages, waLink, type EnvoyMsgData } from "./mensagens";

type Settings = { minPayout: string; releaseDays: number; payDay: number; rpaInssPct: string; rpaIrrfPct: string; rpaIssPct: string; roiDaysFeed: number; roiDaysStories: number; reportEmails: string[] };
const br = (v: string) => v.replace(".", ",");

export function SyncPartnersButton() {
  return <ActionForm action={syncPartnersAction}><Submit className="btn btn-ghost" pendingText="Importando…">Importar do site</Submit></ActionForm>;
}

export function SettingsDialog({ s }: { s: Settings }) {
  return (
    <Modal trigger="Regras" triggerClass="btn btn-ghost" title="Regras dos repasses" size="md">
      {(close) => (
        <ActionForm action={settingsAction} onOk={close}>
          <div className="grid grid-3">
            <Field name="minPayout" label="Valor mínimo do repasse (R$)" defaultValue={br(s.minPayout)} inputMode="decimal"
              help="Abaixo disso, o saldo passa para o mês seguinte." />
            <Field name="releaseDays" label="Dias para liberar a comissão" type="number" min={0} max={90} defaultValue={s.releaseDays}
              help="Contados do pagamento do pedido (arrependimento)." />
            <Field name="payDay" label="Dia do pagamento" type="number" min={1} max={28} defaultValue={s.payDay} />
          </div>
          <h3 className="small muted" style={{ margin: "12px 0 4px" }}>RPA de pessoa física: retenções sobre o valor bruto (confirme com o contador)</h3>
          <div className="grid grid-3">
            <Field name="rpaInssPct" label="INSS retido (%)" defaultValue={br(s.rpaInssPct)} inputMode="decimal" />
            <Field name="rpaIrrfPct" label="IRRF retido (%)" defaultValue={br(s.rpaIrrfPct)} inputMode="decimal" />
            <Field name="rpaIssPct" label="ISS retido (%)" defaultValue={br(s.rpaIssPct)} inputMode="decimal" />
          </div>
          <h3 className="small muted" style={{ margin: "12px 0 4px" }}>Retorno de cada conteúdo: vendas com o cupom nos dias seguintes</h3>
          <div className="grid grid-3">
            <Field name="roiDaysFeed" label="Reel, Post, Vídeo e Live (dias)" type="number" min={1} max={60} defaultValue={s.roiDaysFeed} />
            <Field name="roiDaysStories" label="Stories (dias)" type="number" min={1} max={60} defaultValue={s.roiDaysStories} />
          </div>
          <div className="field">
            <label htmlFor="report-emails">E-mails que recebem o resumo do fechamento</label>
            <textarea id="report-emails" name="reportEmails" rows={3} defaultValue={s.reportEmails.join("\n")} placeholder="um por linha" />
            <p className="help">Além de você. Todo dia 1 sai o resumo do mês anterior, com os repasses do dia 10.</p>
          </div>
          <div className="row"><Submit>Salvar regras</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function CloseMonthDialog({ months }: { months: { value: string; label: string }[] }) {
  return (
    <Modal trigger="Refazer fechamento" triggerClass="btn btn-ghost btn-sm" title="Refazer o fechamento de um mês">
      {(close) => (
        <ActionForm action={closeMonthAction} onOk={close}>
          <p className="muted small">Junta, por Embaixador, as comissões liberadas até o fim do mês, os conteúdos entregues e os ajustes, e cria o Contas a pagar com vencimento no dia do pagamento.
            O sistema já faz isso sozinho no começo de cada mês. Só use se lançou um ajuste ou conteúdo de um mês que já fechou. Rodar de novo não duplica.</p>
          <SelectField name="month" label="Mês" options={months} />
          <div className="row"><Submit pendingText="Fechando…">Fechar o mês</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function PayDialog({ payout, partnerId, accounts, today, label = "Pagar" }: {
  payout: { id: string; number: number; net: string; taxDoc: string | null; who: string; pix: string | null };
  partnerId: string; accounts: { id: string; name: string }[]; today: string; label?: string;
}) {
  const doc = payout.taxDoc === "rpa" ? "RPA" : payout.taxDoc === "nf" ? "NF" : "NF ou RPA";
  return (
    <Modal trigger={label} triggerClass="btn btn-primary btn-sm" title={`Pagar repasse #${payout.number} · ${payout.who}`} size="md">
      {(close) => (
        <ActionForm action={payPayoutAction} onOk={close}>
          <input type="hidden" name="payoutId" value={payout.id} />
          <input type="hidden" name="partnerId" value={partnerId} />
          <div className="big-total" style={{ color: "var(--danger)" }}>R$ {br(payout.net)}</div>
          <p className="small" style={{ marginTop: 0 }}>{payout.pix ? <>Chave Pix: <span className="mono">{payout.pix}</span></> : <span className="warn-text">Sem chave Pix no cadastro.</span>}</p>
          <DateChips name="settledOn" label="Quando pagou" today={today} max={today} tone="red" />
          <div className="grid grid-2">
            <SelectField name="accountId" label="Saiu da conta" options={accounts.map((a) => ({ value: a.id, label: a.name }))}
              defaultValue={accounts.find((a) => a.name === "Banco")?.id ?? accounts[0]?.id} />
            <SelectField name="paymentMethod" label="Forma" options={["Pix", "Transferência", "Dinheiro", "Outro"].map((v) => ({ value: v, label: v }))} defaultValue="Pix" />
          </div>
          <div className="grid grid-2">
            <Field name="paymentDetail" label="Identificação do Pix (opcional)" maxLength={120} placeholder="ID da transação" />
            <Field name="docNumber" label={`Número da ${doc}`} maxLength={40} />
          </div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor={`doc-${payout.id}`}>{doc} (PDF ou foto)</label>
              <input id={`doc-${payout.id}`} name="doc" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xml,application/pdf,image/*" />
              <span className="help">{payout.taxDoc === "rpa" ? "Pessoa física: recibo de pagamento autônomo assinado." : "MEI: nota fiscal de serviço."} Até 4 MB.</span></div>
            <div className="field"><label htmlFor={`rec-${payout.id}`}>Comprovante do Pix (opcional)</label>
              <input id={`rec-${payout.id}`} name="receipt" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*" /></div>
          </div>
          <Happen lines={[<>Sai <b>R$ {br(payout.net)}</b> da conta escolhida e o repasse #{payout.number} fica pago.</>, <>A {doc} anexada fica guardada no repasse.</>]} />
          <div className="row"><Submit className="btn btn-pay" pendingText="Pagando…">Confirmar pagamento</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function AttachDialog({ payoutId, partnerId, taxDoc }: { payoutId: string; partnerId: string; taxDoc: string | null }) {
  return (
    <Modal trigger="Anexar" title="Anexar documento ao repasse">
      {(close) => (
        <ActionForm action={attachAction} onOk={close}>
          <input type="hidden" name="payoutId" value={payoutId} />
          <input type="hidden" name="partnerId" value={partnerId} />
          <SelectField name="kind" label="Tipo" defaultValue={taxDoc === "rpa" ? "rpa" : "nf"}
            options={[{ value: "nf", label: "Nota fiscal (MEI)" }, { value: "rpa", label: "RPA (pessoa física)" }, { value: "comprovante", label: "Comprovante do Pix" }, { value: "outro", label: "Outro" }]} />
          <Field name="docNumber" label="Número do documento (opcional)" maxLength={40} />
          <div className="field"><label htmlFor={`att-${payoutId}`}>Arquivo</label>
            <input id={`att-${payoutId}`} name="file" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xml,application/pdf,image/*" />
            <span className="help">PDF, foto ou XML, até 4 MB.</span></div>
          <div className="row"><Submit pendingText="Enviando…">Anexar</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function CancelPayoutButton({ payoutId, partnerId }: { payoutId: string; partnerId: string }) {
  return (
    <ActionForm action={cancelPayoutAction} confirm="Cancelar este repasse? As contas a pagar são canceladas e os valores voltam para o próximo fechamento." className="inline">
      <input type="hidden" name="payoutId" value={payoutId} /><input type="hidden" name="partnerId" value={partnerId} />
      <Submit className="btn btn-ghost btn-sm" pendingText="…">Cancelar</Submit>
    </ActionForm>
  );
}

export function TaxForm({ id, taxDoc, taxId, legalName }: { id: string; taxDoc: string | null; taxId: string | null; legalName: string | null }) {
  return (
    <ActionForm action={taxAction}>
      <input type="hidden" name="id" value={id} />
      <div className="grid grid-3">
        <SelectField name="taxDoc" label="Documento do repasse" defaultValue={taxDoc ?? ""}
          options={[{ value: "", label: "Ainda não definido" }, { value: "nf", label: "NF (MEI)" }, { value: "rpa", label: "RPA (pessoa física)" }]} />
        <Field name="taxId" label="CPF ou CNPJ" defaultValue={taxId ?? ""} maxLength={20} inputMode="numeric" />
        <Field name="legalName" label="Nome para o documento" defaultValue={legalName ?? ""} maxLength={120} />
      </div>
      <div className="row"><Submit className="btn btn-ghost">Salvar dados fiscais</Submit></div>
    </ActionForm>
  );
}

export function AdjustmentDialog({ partnerId, today }: { partnerId: string; today: string }) {
  const [sign, setSign] = useState<"+" | "-">("+");
  return (
    <Modal trigger="+ Ajuste" title="Ajuste no próximo repasse">
      {(close) => (
        <ActionForm action={adjustmentAction} onOk={close}>
          <input type="hidden" name="partnerId" value={partnerId} />
          <input type="hidden" name="sign" value={sign} />
          <div className="choice-row" role="radiogroup" aria-label="Tipo de ajuste">
            <label className={`choice ${sign === "+" ? "on" : ""}`}><input type="radio" name="signRadio" checked={sign === "+"} onChange={() => setSign("+")} /> Acrescentar</label>
            <label className={`choice ${sign === "-" ? "on" : ""}`}><input type="radio" name="signRadio" checked={sign === "-"} onChange={() => setSign("-")} /> Descontar</label>
          </div>
          <span className="help">{sign === "+" ? "Bônus ou diferença a favor do Embaixador." : "Adiantamento ou correção."}</span>
          <div className="field"><label htmlFor={`adj-${partnerId}`}>Valor</label>
            <input id={`adj-${partnerId}`} name="amount" className={`big-money ${sign === "+" ? "tone-green" : "tone-red"}`} inputMode="decimal" placeholder="R$ 0,00" required /></div>
          <DateChips name="adjDate" label="Data" today={today} />
          <Field name="description" label="Motivo" maxLength={200} required />
          <Happen lines={[<>{sign === "+" ? "Soma" : "Desconta"} no próximo repasse do dia 10.</>]} />
          <div className="row"><Submit>Lançar ajuste</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function DeleteAdjustmentButton({ id, partnerId }: { id: string; partnerId: string }) {
  return (
    <ActionForm action={deleteAdjustmentAction} confirm="Excluir este ajuste?" className="inline">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="partnerId" value={partnerId} />
      <Submit className="btn btn-ghost btn-sm" pendingText="…">Excluir</Submit>
    </ActionForm>
  );
}

/** Arca do Embaixador: situação, envio, rastreio, custo (vira despesa de marketing do mês do envio) e observação. */
export function ArkForm({ partnerId, a, today }: { partnerId: string; today: string;
  a: { status: string; sentOn: string | null; tracking: string | null; cost: string | null; notes: string | null } }) {
  const [status, setStatus] = useState(a.status);
  const sent = status === "enviada" || status === "entregue";
  return (
    <ActionForm action={arkAction} stayOpen>
      <input type="hidden" name="partnerId" value={partnerId} />
      <div className="grid grid-2">
        <div className="field">
          <label htmlFor="ark-status">Situação</label>
          <select id="ark-status" name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="preparando">Preparando</option><option value="enviada">Enviada</option>
            <option value="entregue">Entregue</option><option value="nao_se_aplica">Não se aplica</option>
          </select>
        </div>
        <Field name="sentOn" label="Data de envio" type="date" defaultValue={a.sentOn ?? (sent ? today : "")} key={sent ? "s" : "n"}
          help={sent ? "Mês do envio = mês da despesa." : undefined} />
        <Field name="tracking" label="Código de rastreio" defaultValue={a.tracking ?? ""} maxLength={60} />
        <Field name="cost" label="Custo da Arca (R$)" defaultValue={a.cost ? a.cost.replace(".", ",") : ""} inputMode="decimal"
          help="Despesa de marketing; não é custo de produto nem entra na comissão." />
      </div>
      <Field name="notes" label="Observação" defaultValue={a.notes ?? ""} maxLength={300} />
      <div className="row"><Submit className="btn btn-ghost">Salvar Arca</Submit></div>
    </ActionForm>
  );
}

/** Modelos de WhatsApp flexionados pelo gênero: copiar ou abrir já endereçado ao Embaixador. */
export function EnvoyMessages({ data, phone, panel }: { data: EnvoyMsgData; phone: string | null; panel: string | null }) {
  const [link, setLink] = useState(panel ?? "");
  const [open, setOpen] = useState("convocacao");
  const msgs = envoyMessages(data, link);
  const m = msgs.find((x) => x.key === open) ?? msgs[0];
  const copy = async () => {
    try { await navigator.clipboard.writeText(m.text); toast(`Mensagem “${m.title}” copiada.`); }
    catch { toast("Não consegui copiar: selecione o texto e copie à mão.", "error"); }
  };
  return (
    <div className="msgs">
      <div className="field">
        <label htmlFor="painel-link">Link do Painel {data.gender === "a" ? "da Embaixadora" : "do Embaixador"}</label>
        <input id="painel-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://osguardioesdapalavra.com.br/embaixador/#…" inputMode="url" />
        <p className="help">{panel ? "Já preenchido com o link atual do painel." : "Ainda sem link: clique em “Importar do site” ou “Gerar novo link”."} Entra na Convocação e no Resumo do mês.</p>
      </div>
      <nav className="msg-tabs" aria-label="Modelos de mensagem">
        {msgs.map((x) => <button key={x.key} type="button" className={x.key === m.key ? "on" : ""} aria-pressed={x.key === m.key} onClick={() => setOpen(x.key)}>{x.title}</button>)}
      </nav>
      {m.hint && <p className="small muted" style={{ margin: "8px 0 4px" }}>{m.hint}</p>}
      <textarea className="msg-text" readOnly value={m.text} rows={Math.min(22, m.text.split("\n").length + 1)} aria-label={`Texto da mensagem ${m.title}`} />
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-ghost" onClick={copy}>Copiar</button>
        <a className="btn btn-primary" href={waLink(phone, m.text)} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>
        {!phone && <span className="small muted">sem WhatsApp no cadastro do site: o WhatsApp abre para você escolher o contato</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ cadastro (ERP → site)
export type EnvoyForm = { id?: string; name?: string; gender?: string; instagram?: string | null; whatsapp?: string | null; email?: string | null;
  pix?: string | null; city?: string | null; notes?: string | null; model?: string; discountPct?: string; commissionPct?: string; coupon?: string | null;
  uf?: string | null; cep?: string | null; street?: string | null; number?: string | null; complement?: string | null; district?: string | null };
const MODEL_OPTS = [{ value: "comissao", label: "Comissão por venda" }, { value: "evento", label: "Por conteúdo (Reel, Stories…)" }, { value: "ambos", label: "Comissão + conteúdo" }];

/** Convocar (sem id) ou editar: o ERP grava no site (cupom ativo na hora) e traz de volta. */
export function EnvoyDialog({ e, nextNumber }: { e?: EnvoyForm; nextNumber?: number }) {
  const edit = !!e?.id;
  const [g, setG] = useState(e?.gender ?? "o");
  const T = g === "a" ? "Embaixadora" : "Embaixador";
  return (
    <Modal trigger={edit ? "Editar cadastro" : "👑 Convocar Embaixador"} triggerClass={edit ? "btn btn-ghost" : "btn btn-primary"}
      title={edit ? "Editar cadastro" : "Convocar Embaixador"} size="md">
      <ActionForm action={envoyAction}>
        {edit && <input type="hidden" name="partnerId" value={e!.id} />}
        {!edit && nextNumber && <p className="muted small" style={{ marginTop: 0 }}>Vai ser {g === "a" ? "a" : "o"} <b>{T} da Palavra nº {String(nextNumber).padStart(2, "0")}</b>. O cadastro e o cupom vão para o site na hora.</p>}
        <div className="grid grid-2">
          <Field name="name" label="Nome" required defaultValue={e?.name ?? ""} maxLength={80} />
          <div className="field">
            <label htmlFor="envoy-gender">Tratamento</label>
            <select id="envoy-gender" name="gender" value={g} onChange={(ev) => setG(ev.target.value)}>
              <option value="o">Embaixador</option><option value="a">Embaixadora</option>
            </select>
          </div>
          <Field name="instagram" label="Instagram" defaultValue={e?.instagram ?? ""} placeholder="@perfil" maxLength={40} />
          <Field name="whatsapp" label="WhatsApp" defaultValue={e?.whatsapp ?? ""} inputMode="tel" placeholder="(47) 99999-9999" maxLength={20} />
          <Field name="email" label="E-mail" type="email" defaultValue={e?.email ?? ""} maxLength={120} />
          <Field name="pix" label="Chave Pix" defaultValue={e?.pix ?? ""} maxLength={120} />
          <SelectField name="model" label="Como é a missão" options={MODEL_OPTS} defaultValue={e?.model ?? "comissao"} />
          <Field name="discountPct" label="Desconto das famílias (%)" defaultValue={e?.discountPct ? br(String(Number(e.discountPct))) : "10"} inputMode="decimal" required />
          <Field name="commissionPct" label={`Comissão d${g === "a" ? "a" : "o"} ${T} (%)`} defaultValue={e?.commissionPct ? br(String(Number(e.commissionPct))) : "10"} inputMode="decimal" required
            help="Sobre o produto com desconto, sem o frete." />
          <Field name="coupon" label="Cupom" defaultValue={e?.coupon ?? ""} maxLength={30} placeholder="em branco: o site sugere pelo @"
            help={edit ? "Trocar o cupom desativa o antigo (vendas antigas continuam contando)." : "Letras e números, sem espaço."} />
        </div>
        <h3 className="small muted" style={{ margin: "8px 0 4px" }}>Endereço (para enviar a Arca do Embaixador)</h3>
        <AddressFields idPrefix={`emb-${e?.id ?? "novo"}`} names={{ cep: "cep", street: "street", number: "number", complement: "complement", district: "district", city: "city", uf: "uf" }}
          initial={{ cep: e?.cep, street: e?.street, number: e?.number, complement: e?.complement, district: e?.district, city: e?.city, uf: e?.uf }} />
        <Field name="notes" label="Observação" defaultValue={e?.notes ?? ""} maxLength={300} />
        <div className="row"><Submit>{edit ? "Salvar no ERP e no site" : "Convocar"}</Submit></div>
      </ActionForm>
    </Modal>
  );
}

export function EnvoyActiveButton({ partnerId, active, title }: { partnerId: string; title: string; active: boolean }) {
  return (
    <ActionForm action={envoyActiveAction} className="inline"
      confirm={active ? `Pausar a missão d${title}? O cupom para de funcionar no site na hora.` : `Retomar a missão d${title}? O cupom volta a funcionar.`}>
      <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="active" value={active ? "0" : "1"} />
      <Submit className="btn btn-ghost" pendingText="Enviando…">{active ? "Pausar missão" : "Retomar missão"}</Submit>
    </ActionForm>
  );
}

export function PanelLink({ partnerId, link }: { partnerId: string; link: string | null }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(link!); toast("Link do painel copiado."); } catch { toast("Não consegui copiar: selecione e copie à mão.", "error"); }
  };
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      {link ? <><code className="small" style={{ wordBreak: "break-all" }}>{link.replace(/#(.{6}).+$/, "#$1…")}</code>
        <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>Copiar link</button></> : <span className="muted small">sem link ainda</span>}
      <ActionForm action={panelLinkAction} className="inline" confirm="Gerar um link novo? O link antigo para de funcionar na hora.">
        <input type="hidden" name="partnerId" value={partnerId} /><Submit className="btn btn-ghost btn-sm" pendingText="Gerando…">Gerar novo link</Submit>
      </ActionForm>
    </div>
  );
}

const KINDS = [{ value: "reel", label: "Reel" }, { value: "stories", label: "Stories" }, { value: "post", label: "Post" }, { value: "video", label: "Vídeo" },
  { value: "live", label: "Live" }, { value: "outro", label: "Outro" }];

export function ContentDialog({ partnerId, today }: { partnerId: string; today: string }) {
  return (
    <Modal trigger="+ Combinar conteúdo" triggerClass="btn btn-ghost btn-sm" title="Combinar conteúdo" size="md">
      <ActionForm action={contentAction}>
        <input type="hidden" name="partnerId" value={partnerId} />
        <div className="grid grid-3">
          <SelectField name="kind" label="Tipo" options={KINDS} defaultValue="reel" />
          <Field name="date" label="Data" type="date" defaultValue={today} required />
          <Field name="value" label="Valor (R$)" inputMode="decimal" defaultValue="0" />
        </div>
        <Field name="notes" label="Observação" maxLength={200} />
        <p className="help">Lembretes da missão: falar com os pais, não prometer personagem (é surpresa) e marcar #publi.</p>
        <div className="row"><Submit>Combinar</Submit></div>
      </ActionForm>
    </Modal>
  );
}

export function ContentDeliveredDialog({ partnerId, contentId, what, link }: { partnerId: string; contentId: string; what: string; link: string | null }) {
  return (
    <Modal trigger="Entregue" triggerClass="btn btn-ghost btn-sm" title={`${what}: entregue`} size="sm">
      <ActionForm action={contentStatusAction}>
        <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="contentId" value={contentId} /><input type="hidden" name="status" value="entregue" />
        <Field name="link" label="Link da publicação" type="url" defaultValue={link ?? ""} placeholder="https://instagram.com/p/…" />
        <p className="help">Entregue entra no próximo repasse do dia 10.</p>
        <div className="row"><Submit>Marcar como entregue</Submit></div>
      </ActionForm>
    </Modal>
  );
}

export function ContentCancelButton({ partnerId, contentId, what }: { partnerId: string; contentId: string; what: string }) {
  return (
    <ActionForm action={contentStatusAction} className="inline" confirm={`Cancelar ${what}?`}>
      <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="contentId" value={contentId} /><input type="hidden" name="status" value="cancelado" />
      <Submit className="btn btn-ghost btn-sm" pendingText="…">Cancelar</Submit>
    </ActionForm>
  );
}
