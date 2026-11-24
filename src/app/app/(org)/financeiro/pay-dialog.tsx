"use client";

import { useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { settleOneAction } from "@/app/actions/finance";
import { ActionForm, Field, Submit } from "@/app/ui/forms";

type Props = {
  id: string; direction: "receber" | "pagar"; description: string; amountLabel: string; amount: string;
  today: string; accounts: { id: string; name: string }[]; defaultAccountId: string | null; forms: readonly string[];
};

const noop = () => () => {};

/**
 * Botão "Pagar"/"Receber" de uma linha. A janela vai para o <body> (portal) porque a linha já está
 * dentro do formulário da tabela, e formulário dentro de formulário não funciona.
 */
export function PayDialog(p: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const pay = p.direction === "pagar";
  const verb = pay ? "Pagar" : "Receber";
  const hid = `pay-${p.id}`;
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => ref.current?.showModal()}>{verb}</button>
      {mounted && createPortal(
        <dialog ref={ref} className="modal modal-sm" aria-labelledby={`${hid}-t`}>
          <div className="card-head"><h2 id={`${hid}-t`}>{verb}: {p.description}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ref.current?.close()}>Fechar</button></div>
          <p className="muted small" style={{ marginTop: 0 }}>Valor do lançamento: <b>{p.amountLabel}</b></p>
          <ActionForm action={settleOneAction}>
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="direction" value={p.direction} />
            <div className="grid grid-2" style={{ gap: 12 }}>
              <Field name="settledOn" label={pay ? "Pago em" : "Recebido em"} type="date" defaultValue={p.today} max={p.today} required />
              <Field name="received" label={pay ? "Valor pago (R$)" : "Valor que entrou (R$)"} inputMode="decimal" defaultValue={p.amount.replace(".", ",")}
                help={pay ? "A mais vira juros/multa; a menos, desconto." : "A menos: a diferença vira tarifa."} />
            </div>
            <div className="grid grid-2" style={{ gap: 12 }}>
              <div className="field"><label htmlFor={`${hid}-m`}>Forma de pagamento</label>
                <select id={`${hid}-m`} name="paymentMethod" defaultValue="Pix">{p.forms.map((f) => <option key={f}>{f}</option>)}</select></div>
              <div className="field"><label htmlFor={`${hid}-a`}>{pay ? "Saiu da conta" : "Entrou na conta"}</label>
                <select id={`${hid}-a`} name="accountId" defaultValue={p.defaultAccountId ?? p.accounts.find((a) => a.name === "Banco")?.id ?? p.accounts[0]?.id}>
                  {p.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            </div>
            <Field name="paymentDetail" label="Detalhe (opcional)" maxLength={120}
              placeholder={pay ? "ex.: cartão Nubank final 1234, comprovante 8F3K…" : "ex.: Pix de Fulano, comprovante…"} />
            <div><Submit pendingText="Registrando…">{pay ? "Confirmar pagamento" : "Confirmar recebimento"}</Submit></div>
          </ActionForm>
        </dialog>,
        document.body,
      )}
    </>
  );
}
