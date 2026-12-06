"use client";

import { useState } from "react";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import type { FormState } from "@/server/web/form";

type Tier = { minQty: string; price: string };

/** Uma tabela: nome, tipo (catálogo ou faixas) e as faixas por quantidade de pacotinhos. */
export function PriceTableForm({ action, initial }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  initial: { id?: string; name: string; mode: "catalogo" | "faixas"; tiers: { minQty: number; price: string }[]; isDefault: boolean; notes: string };
}) {
  const [mode, setMode] = useState(initial.mode);
  const [tiers, setTiers] = useState<Tier[]>(initial.tiers.length
    ? initial.tiers.map((t) => ({ minQty: String(t.minQty), price: t.price.replace(".", ",") })) : [{ minQty: "", price: "" }]);
  const set = (i: number, p: Partial<Tier>) => setTiers(tiers.map((t, j) => (j === i ? { ...t, ...p } : t)));
  const pid = initial.id ?? "nova";
  return (
    <ActionForm action={action} stayOpen>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid grid-2">
        <Field name="name" label="Nome" required defaultValue={initial.name} />
        <div className="field">
          <label htmlFor={`mode-${pid}`}>Como calcula</label>
          <select id={`mode-${pid}`} name="mode" value={mode} onChange={(e) => setMode(e.target.value as "faixas")}>
            <option value="catalogo">Preço do catálogo</option><option value="faixas">Faixas por quantidade de pacotinhos</option>
          </select>
        </div>
      </div>
      {mode === "faixas" && (
        <>
          <table style={{ maxWidth: 460 }}>
            <thead><tr><th>A partir de (pacotinhos)</th><th>Preço por pacotinho (R$)</th><th /></tr></thead>
            <tbody>{tiers.map((t, i) => (
              <tr key={i}>
                <td><input name="tierMin" inputMode="numeric" value={t.minQty} aria-label={`Faixa ${i + 1}: a partir de`}
                  onChange={(e) => set(i, { minQty: e.target.value.replace(/\D/g, "") })} style={{ width: 110 }} /></td>
                <td><input name="tierPrice" inputMode="decimal" value={t.price} aria-label={`Faixa ${i + 1}: preço`}
                  onChange={(e) => set(i, { price: e.target.value })} style={{ width: 120 }} /></td>
                <td>{tiers.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>Remover</button>}</td>
              </tr>
            ))}</tbody>
          </table>
          <div className="row" style={{ margin: "8px 0" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTiers([...tiers, { minQty: "", price: "" }])}>+ Faixa</button>
          </div>
          <p className="muted small">Vale a maior faixa que o pedido alcança, somando todos os pacotinhos (um kit de 3 conta 3). Abaixo da primeira, vale o catálogo.</p>
        </>
      )}
      <Field name="notes" label="Observação" defaultValue={initial.notes} />
      <label className="check"><input type="checkbox" name="isDefault" defaultChecked={initial.isDefault} /> Tabela padrão (cliente sem tabela usa esta)</label>
      <div><Submit>{initial.id ? "Salvar tabela" : "Criar tabela"}</Submit></div>
    </ActionForm>
  );
}
