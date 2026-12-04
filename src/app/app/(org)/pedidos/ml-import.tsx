"use client";

import { useActionState, useTransition } from "react";
import { ActionForm, Submit } from "@/app/ui/forms";
import type { MlImportState } from "@/app/actions/site";
import type { FormState } from "@/server/web/form";

type Item = { id: string; sku: string; name: string };

/** Quadro "Mercado Livre (planilha)": envia o Excel de vendas; SKU sem ligação aparece para ligar ali mesmo. */
export function MlImport({ action, mapAction, items, mapped }: {
  action: (s: MlImportState, f: FormData) => Promise<MlImportState>;
  mapAction: (s: FormState, f: FormData) => Promise<FormState>;
  items: Item[]; mapped: { sku: string; item: string }[];
}) {
  const [state, dispatch] = useActionState(action, undefined);
  const [pending, start] = useTransition();
  const r = state?.result;
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h2>Vendas do Mercado Livre</h2><span className="muted small">pela planilha, até a integração ser liberada</span></div>
      <p className="muted small">No Mercado Livre: <b>Vendas</b> › tire os filtros › <b>Baixar arquivo Excel de vendas</b>. Envie o arquivo aqui.
        Entra preço, tarifa, envio, líquido e rastreio; a mesma venda nunca entra duas vezes.</p>
      <form className="row" style={{ flexWrap: "wrap", gap: 10, marginTop: 10 }}
        onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); start(() => dispatch(d)); }}>
        <label className="sr-only" htmlFor="ml-file">Planilha de vendas do Mercado Livre</label>
        <input id="ml-file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
        <button className="btn btn-primary" disabled={pending}>{pending ? "Lendo…" : "Importar planilha"}</button>
      </form>
      {state?.error && <div className="alert error" role="alert" style={{ marginTop: 10 }}>{state.error}</div>}
      {state?.ok && state.message && <div className="alert ok" role="status" style={{ marginTop: 10 }}>{state.message}</div>}
      {r && r.problems.length > 0 && <ul className="plain small" style={{ marginTop: 8 }}>{r.problems.map((p, i) => <li key={i} className="warn-text">• {p}</li>)}</ul>}
      {r && r.unmapped.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="alert warn">Anúncio(s) com SKU ainda não ligado a um produto do ERP. Ligue uma vez e envie a mesma planilha de novo.</div>
          {r.unmapped.map((u) => (
            <ActionForm key={u.sku} action={mapAction} stayOpen className="row" style={{ flexWrap: "wrap", gap: 10, alignItems: "end", marginTop: 8 }}>
              <input type="hidden" name="sku" value={u.sku} /><input type="hidden" name="title" value={u.title ?? ""} />
              <div style={{ minWidth: 220 }}><b>{u.sku}</b><div className="muted small">{u.title}</div></div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`map-${u.sku}`}>É o produto</label>
                <select id={`map-${u.sku}`} name="itemId" defaultValue="">
                  <option value="" disabled>Escolha…</option>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
                </select>
              </div>
              <Submit className="btn btn-ghost">Ligar</Submit>
            </ActionForm>
          ))}
        </div>
      )}
      {mapped.length > 0 && <p className="muted small" style={{ marginTop: 10 }}>Anúncios ligados: {mapped.map((m) => `${m.sku} → ${m.item}`).join(" · ")}</p>}
    </section>
  );
}
