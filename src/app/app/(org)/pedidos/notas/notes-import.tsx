"use client";

import { useActionState, useTransition } from "react";
import type { NotesState } from "@/app/actions/sale-invoices";

/** Envio do zip do Base: lê, guarda e liga as notas aos pedidos. */
export function NotesImport({ action }: { action: (s: NotesState, f: FormData) => Promise<NotesState> }) {
  const [state, dispatch] = useActionState(action, undefined);
  const [pending, start] = useTransition();
  const r = state?.report;
  return (
    <section className="card">
      <div className="card-head"><h2>Importar notas do Base</h2><span className="muted small">uma vez por mês (ou quando quiser)</span></div>
      <p className="muted small" style={{ marginTop: 0 }}>No Base: <b>Notas fiscais</b> › escolha o período › <b>Exportar XML</b>. Solte aqui o zip inteiro.
        A mesma nota nunca entra duas vezes, então pode mandar o mês todo de novo sem medo.</p>
      <form className="row" style={{ flexWrap: "wrap", gap: 10 }}
        onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); start(() => dispatch(d)); }}>
        <label className="sr-only" htmlFor="notes-files">Zip ou XML das notas</label>
        <input id="notes-files" name="files" type="file" accept=".zip,.xml,application/zip,text/xml,application/xml" multiple />
        <button className="btn btn-primary" disabled={pending}>{pending ? "Lendo as notas…" : "Importar notas"}</button>
      </form>
      {state?.error && <div className="alert error" role="alert" style={{ marginTop: 10 }}>{state.error}</div>}
      {state?.ok && state.message && <div className="alert ok" role="status" style={{ marginTop: 10 }}>{state.message}</div>}
      {r && r.linked.length > 0 && <p className="small" style={{ marginBottom: 0 }}>Ligadas: {r.linked.map((l) => `NF ${l.number} → P${String(l.order).padStart(5, "0")}`).join(" · ")}</p>}
      {r && r.problems.length > 0 && <ul className="plain small" style={{ marginTop: 8 }}>{r.problems.map((p, i) => <li key={i} className="warn-text">• {p}</li>)}</ul>}
    </section>
  );
}
