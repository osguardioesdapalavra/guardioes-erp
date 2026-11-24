"use client";

import Link from "next/link";
import { useActionState, useTransition } from "react";
import type { ImportState } from "@/app/actions/purchasing";

export function ImportForm({ action, units }: { action: (s: ImportState, f: FormData) => Promise<ImportState>; units: { id: string; name: string }[] }) {
  const [state, dispatch] = useActionState(action, undefined);
  const [pending, start] = useTransition();
  return (
    <form className="form" noValidate onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); start(() => dispatch(d)); }}>
      {state?.error && <div className="alert error" role="alert">{state.error}</div>}
      {state?.message && <div className="alert ok" role="status">{state.message}</div>}
      {state?.report && (
        <div className="stack small">
          {state.report.created.map((c) => <div key={c.id}>✔ <Link href={`/app/compras/${c.id}`}>{c.label}</Link></div>)}
          {state.report.freight.map((c, i) => <div key={i}>✔ {c.label}</div>)}
          {state.report.problems.map((p, i) => <div key={i} className="muted">• {p}</div>)}
        </div>
      )}
      <div className="field">
        <label htmlFor="unitId">Unidade que recebe o material</label>
        <select id="unitId" name="unitId" defaultValue={units[0]?.id}>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      </div>
      <div className="field">
        <label htmlFor="files">Arquivos XML</label>
        <input id="files" name="files" type="file" accept=".xml,text/xml,application/xml" multiple />
        <span className="help">Pode mandar vários de uma vez: as NF-e e, se o frete veio por transportadora, o CT-e junto. O CT-e soma o frete na nota certa.</span>
      </div>
      <div><button className="btn btn-primary" disabled={pending}>{pending ? "Lendo…" : "Importar"}</button></div>
    </form>
  );
}

