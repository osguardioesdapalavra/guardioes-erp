"use client";

import { useRef } from "react";
import { createItemsAction } from "@/app/actions/purchasing";
import { ActionForm, Submit } from "@/app/ui/forms";

type Line = { lineNo: number; description: string; suggested: string; kind: "materia_prima" | "embalagem" | "componente" };

/** Janela "Criar item no catálogo": o Daniel ajusta o nome e o tipo de cada produto antes de criar; já sai ligado à nota. */
export function CreateItemsDialog({ purchaseId, lines }: { purchaseId: string; lines: Line[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => ref.current?.showModal()}>
        Criar {lines.length} item(ns) no catálogo…
      </button>
      <dialog ref={ref} className="modal" aria-labelledby="ci-title">
        <div className="card-head"><h2 id="ci-title">Criar itens no catálogo</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => ref.current?.close()}>Fechar</button></div>
        <p className="muted small">Ajuste o nome do jeito que você procura na hora de imprimir (marca, linha e cor). Se o nome já existir no catálogo,
          a linha é ligada ao item existente em vez de duplicar.</p>
        <ActionForm action={createItemsAction}>
          <input type="hidden" name="id" value={purchaseId} />
          <div className="table-wrap"><table>
            <thead><tr><th>Criar</th><th>Na nota</th><th>Nome do item</th><th>Tipo</th></tr></thead>
            <tbody>{lines.map((l) => (
              <tr key={l.lineNo}>
                <td><input type="checkbox" name={`criar_${l.lineNo}`} defaultChecked aria-label={`Criar item da linha ${l.lineNo}`} /></td>
                <td className="small">{l.description}</td>
                <td><input name={`name_${l.lineNo}`} defaultValue={l.suggested} maxLength={160} aria-label={`Nome do item da linha ${l.lineNo}`} style={{ minWidth: 260 }} /></td>
                <td><select name={`kind_${l.lineNo}`} defaultValue={l.kind} aria-label={`Tipo do item da linha ${l.lineNo}`}>
                  <option value="materia_prima">Matéria-prima (filamento…)</option>
                  <option value="embalagem">Embalagem (sachê…)</option>
                  <option value="componente">Componente (ficha…)</option>
                </select></td>
              </tr>))}</tbody>
          </table></div>
          <div className="row" style={{ marginTop: 12, gap: 10 }}>
            <Submit pendingText="Criando…">Criar e ligar à nota</Submit>
            <span className="muted small">Peça de reposição, ferramenta etc.: desmarque aqui e mude a linha para “Despesa”.</span>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}

