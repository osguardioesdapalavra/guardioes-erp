"use client";

import { createContext, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const noop = () => () => {};
/** Formulário dentro da janela usa isto para fechá-la quando dá certo. */
export const ModalClose = createContext<(() => void) | null>(null);

/**
 * Janela (dialog nativo) aberta por um botão. Vai para o <body> (portal) para poder ficar dentro de tabelas,
 * menus ou formulários sem formulário-dentro-de-formulário. `children` recebe a função de fechar.
 * Cada abertura começa do zero (o conteúdo é remontado): nada de mensagem ou campo da vez anterior.
 */
export function Modal({ trigger, triggerClass = "btn btn-ghost btn-sm", title, size = "sm", children }: {
  trigger: React.ReactNode; triggerClass?: string; title: string; size?: "sm" | "md";
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}) {
  const [el, setEl] = useState<HTMLDialogElement | null>(null);   // estado (não ref): a função de fechar pode ir para os filhos
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const [opened, setOpened] = useState(0);
  const close = () => el?.close();
  return (
    <>
      <button type="button" className={triggerClass} onClick={() => { setOpened((n) => n + 1); el?.showModal(); }}>{trigger}</button>
      {mounted && createPortal(
        <dialog ref={setEl} className={`modal modal-${size}`} aria-label={title}>
          <div className="card-head"><h2>{title}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={close}>Fechar</button></div>
          <ModalClose.Provider value={close}>
            <div key={opened}>{typeof children === "function" ? children(close) : children}</div>
          </ModalClose.Provider>
        </dialog>,
        document.body,
      )}
    </>
  );
}
