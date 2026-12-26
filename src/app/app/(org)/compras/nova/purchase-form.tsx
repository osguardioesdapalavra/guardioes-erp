"use client";

import { useState } from "react";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import type { FormState } from "@/server/web/form";

type Opt = { id: string; sku: string; name: string; unit: string };
const toCents = (v: string) => {
  let s = v.trim().replace(/^R\$\s*/, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function PurchaseForm({ action, items, units, suppliers }: {
  action: (s: FormState, f: FormData) => Promise<FormState>; items: Opt[]; units: { id: string; name: string }[]; suppliers: { id: string; name: string }[];
}) {
  const [rows, setRows] = useState([{ itemId: "", desc: "", qty: "", price: "", treatment: "estoque" }]);
  const [extra, setExtra] = useState({ freight: "", otherCosts: "", discount: "" });
  const [sup, setSup] = useState(suppliers[0]?.id ?? "");
  const set = (i: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const qtyNum = (v: string) => Number(v.replace(",", ".")) || 0;
  const products = rows.reduce((a, r) => a + Math.round(qtyNum(r.qty) * toCents(r.price)), 0);
  const total = products + toCents(extra.freight) + toCents(extra.otherCosts) - toCents(extra.discount);
  return (
    <ActionForm action={action}>
      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>Nota</h2></div>
          <div className="field">
            <label htmlFor="supplierId">Fornecedor</label>
            <select id="supplierId" name="supplierId" value={sup} onChange={(e) => setSup(e.target.value)}>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="">+ Novo fornecedor…</option>
            </select>
          </div>
          {!sup && <Field name="newSupplier" label="Nome do novo fornecedor" required placeholder="Ex.: Gráfica do Bairro" />}
          <div className="field">
            <label htmlFor="unitId">Unidade que recebe</label>
            <select id="unitId" name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          </div>
          <div className="grid grid-3">
            <Field name="number" label="Número da nota" placeholder="sem nota: vazio" />
            <Field name="series" label="Série" />
            <Field name="issuedOn" label="Data" type="date" />
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h2>Custos da nota</h2></div>
          <p className="muted small">Frete, impostos e outras despesas entram no custo dos itens, divididos pelo valor de cada linha.</p>
          <div className="grid grid-3">
            <Field name="freight" label="Frete (R$)" inputMode="decimal" value={extra.freight} onChange={(e) => setExtra({ ...extra, freight: e.target.value })} />
            <Field name="otherCosts" label="Impostos e outras (R$)" inputMode="decimal" value={extra.otherCosts} onChange={(e) => setExtra({ ...extra, otherCosts: e.target.value })} />
            <Field name="discount" label="Desconto (R$)" inputMode="decimal" value={extra.discount} onChange={(e) => setExtra({ ...extra, discount: e.target.value })} />
          </div>
          <div className="stat"><div className="label">Total da nota</div><div className="value money">{brl(Math.max(total, 0))}</div>
            <div className="hint">Produtos {brl(products)}</div></div>
        </section>
      </div>
      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Itens</h2></div>
        <div className="table-wrap"><table>
          <thead><tr><th>Item do catálogo</th><th>Descrição</th><th style={{ width: 110 }}>Qtd</th><th style={{ width: 130 }}>Preço unit. (R$)</th><th>Tipo</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td><label className="sr-only" htmlFor={`it-${i}`}>Item {i + 1}</label>
                <select id={`it-${i}`} name="lineItem" value={r.itemId} disabled={r.treatment !== "estoque"}
                  onChange={(e) => { const it = items.find((x) => x.id === e.target.value); set(i, { itemId: e.target.value, desc: r.desc || it?.name || "" }); }}>
                  <option value="">{r.treatment !== "estoque" ? `(${r.treatment})` : "Escolha…"}</option>
                  {items.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name} ({o.unit})</option>)}
                </select>
                {r.treatment !== "estoque" && <input type="hidden" name="lineItem" value="" />}</td>
              <td><label className="sr-only" htmlFor={`de-${i}`}>Descrição {i + 1}</label>
                <input id={`de-${i}`} name="lineDesc" value={r.desc} onChange={(e) => set(i, { desc: e.target.value })} /></td>
              <td><label className="sr-only" htmlFor={`q-${i}`}>Quantidade {i + 1}</label>
                <input id={`q-${i}`} name="lineQty" inputMode="decimal" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })}
                  placeholder={items.find((x) => x.id === r.itemId)?.unit === "g" ? "gramas" : ""} /></td>
              <td><label className="sr-only" htmlFor={`p-${i}`}>Preço {i + 1}</label>
                <input id={`p-${i}`} name="linePrice" inputMode="decimal" value={r.price} onChange={(e) => set(i, { price: e.target.value })} /></td>
              <td><label className="sr-only" htmlFor={`t-${i}`}>Tipo {i + 1}</label>
                <select id={`t-${i}`} name="lineTreatment" value={r.treatment} onChange={(e) => set(i, { treatment: e.target.value, itemId: e.target.value !== "estoque" ? "" : r.itemId })}>
                  <option value="estoque">Estoque</option><option value="equipamento">Equipamento</option><option value="despesa">Despesa</option></select></td>
              <td>{rows.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remover</button>}</td>
            </tr>))}</tbody>
        </table></div>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, { itemId: "", desc: "", qty: "", price: "", treatment: "estoque" }])}>+ Adicionar item</button>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>Filamento é controlado em gramas: um rolo de 1 kg a R$ 119,90 entra como 1000 g a R$ 0,1199.
          Peça de reposição e serviço vão como “Despesa” (não entram no estoque).</p>
      </section>
      <section className="card" style={{ marginTop: 16 }}>
        <div className="field"><label htmlFor="notes">Observações</label><textarea id="notes" name="notes" rows={2} /></div>
        <Submit>Salvar rascunho</Submit>
      </section>
    </ActionForm>
  );
}
