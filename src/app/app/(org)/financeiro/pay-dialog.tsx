"use client";

import { useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { settleOneAction } from "@/app/actions/finance";
import { DateChips } from "@/app/ui/date-chips";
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
          <div className="card-head"><h2 id={`${hid}-t`}>{pay ? "Pagar esta conta?" : "Receber esta conta?"}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ref.current?.close()}>Fechar</button></div>
          <p className="muted small" style={{ marginTop: 0 }}>{p.description} · valor do lançamento <b>{p.amountLabel}</b></p>
          <ActionForm action={settleOneAction}>
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="direction" value={p.direction} />
            <div className="field"><label htmlFor={`${hid}-v`}>{pay ? "Valor pago" : "Valor que entrou"}</label>
              <input id={`${hid}-v`} name="received" className={`big-money ${pay ? "tone-red" : "tone-green"}`} inputMode="decimal" defaultValue={p.amount.replace(".", ",")} />
              <span className="help">{pay ? "Pagou com juros ou desconto? Corrija o valor e o sistema anota a diferença." : "Entrou menos? A diferença vira tarifa."}</span></div>
            <DateChips name="settledOn" label="Quando" today={p.today} max={p.today} tone={pay ? "red" : "green"} />
            <div className="field"><label htmlFor={`${hid}-a`}>{pay ? "De qual conta saiu" : "Em qual conta entrou"}</label>
              <select id={`${hid}-a`} name="accountId" defaultValue={p.defaultAccountId ?? p.accounts.find((a) => a.name === "Banco")?.id ?? p.accounts[0]?.id}>
                {p.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            <details><summary className="small" style={{ cursor: "pointer", fontWeight: 800 }}>Mais detalhes (forma de pagamento, comprovante)</summary>
              <div className="grid grid-2" style={{ gap: 12, marginTop: 10 }}>
                <div className="field"><label htmlFor={`${hid}-m`}>Forma de pagamento</label>
                  <select id={`${hid}-m`} name="paymentMethod" defaultValue="Pix">{p.forms.map((f) => <option key={f}>{f}</option>)}</select></div>
                <Field name="paymentDetail" label="Detalhe (opcional)" maxLength={120} placeholder={pay ? "ex.: comprovante 8F3K…" : "ex.: Pix de Fulano"} />
              </div>
            </details>
            <div className="row" style={{ justifyContent: "flex-end" }}><Submit className={pay ? "btn btn-pay" : "btn btn-green"} pendingText="Registrando…">{verb}</Submit></div>
          </ActionForm>
        </dialog>,
        document.body,
      )}
    </>
  );
}
