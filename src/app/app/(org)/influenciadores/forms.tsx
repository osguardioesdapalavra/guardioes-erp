"use client";

import {
  adjustmentAction, attachAction, cancelPayoutAction, closeMonthAction, deleteAdjustmentAction, payPayoutAction, settingsAction, syncPartnersAction, taxAction,
} from "@/app/actions/partners";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";

type Settings = { minPayout: string; releaseDays: number; payDay: number; rpaInssPct: string; rpaIrrfPct: string; rpaIssPct: string; roiDaysFeed: number; roiDaysStories: number };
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
          <div className="row"><Submit>Salvar regras</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function CloseMonthDialog({ months }: { months: { value: string; label: string }[] }) {
  return (
    <Modal trigger="Fechar mês" triggerClass="btn btn-primary" title="Fechar o mês dos influenciadores">
      {(close) => (
        <ActionForm action={closeMonthAction} onOk={close}>
          <p className="muted small">Junta, por influenciador, as comissões liberadas até o fim do mês, os conteúdos entregues e os ajustes, e cria o Contas a pagar com vencimento no dia do pagamento.
            O sistema já faz isso sozinho no começo de cada mês; use aqui para conferir ou refazer. Rodar de novo não duplica.</p>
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
          <p><b>Valor do Pix: R$ {br(payout.net)}</b>{payout.pix ? <> · chave <span className="mono">{payout.pix}</span></> : <span className="warn-text"> · sem chave Pix no cadastro</span>}</p>
          <div className="grid grid-3">
            <Field name="settledOn" label="Data do pagamento" type="date" defaultValue={today} max={today} required />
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
          <div className="row"><Submit pendingText="Pagando…">Confirmar pagamento</Submit></div>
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
  return (
    <Modal trigger="+ Ajuste" title="Ajuste no próximo repasse">
      {(close) => (
        <ActionForm action={adjustmentAction} onOk={close}>
          <input type="hidden" name="partnerId" value={partnerId} />
          <SelectField name="sign" label="Tipo" options={[{ value: "+", label: "Acrescentar (bônus, diferença a favor)" }, { value: "-", label: "Descontar (adiantamento, correção)" }]} />
          <div className="grid grid-2">
            <Field name="amount" label="Valor (R$)" inputMode="decimal" required />
            <Field name="adjDate" label="Data" type="date" defaultValue={today} required />
          </div>
          <Field name="description" label="Motivo" maxLength={200} required />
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
