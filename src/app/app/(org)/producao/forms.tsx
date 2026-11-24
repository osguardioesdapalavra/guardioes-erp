"use client";

import { useState } from "react";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import type { FormState } from "@/server/web/form";

type Act = (s: FormState, f: FormData) => Promise<FormState>;
type Item = { id: string; sku: string; name: string; unit: string; onHand: string };
type Profile = { itemId: string; filamentItemId: string | null; printerId: string | null; unitsPerTray: number; trayGrams: string; trayHours: string; usualGood: number | null };
const n = (v: string) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

/** Apontar uma bandeja: escolher a peça já traz impressora, filamento, peças, gramas e horas da ficha técnica. */
export function PrintForm({ action, printable, filaments, printers, units, profiles, today }: {
  action: Act; printable: Item[]; filaments: Item[]; printers: { id: string; name: string; unitId: string }[];
  units: { id: string; name: string }[]; profiles: Profile[]; today: string;
}) {
  const [v, setV] = useState({ purpose: "producao", itemId: "", testLabel: "", printerId: printers[0]?.id ?? "", planned: "", good: "", hours: "",
    unitId: printers[0]?.unitId ?? units[0]?.id ?? "" });
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  // filamentos da bandeja (AMS): um por linha, com as gramas que o fatiador mostra para cada cor
  const [fils, setFils] = useState([{ itemId: filaments[0]?.id ?? "", grams: "" }]);
  const setFil = (i: number, p: Partial<(typeof fils)[number]>) => setFils(fils.map((f, k) => (k === i ? { ...f, ...p } : f)));
  const totalGrams = fils.reduce((a, f) => a + (Number(f.grams.replace(",", ".")) || 0), 0);
  const pick = (itemId: string) => {
    const p = profiles.find((x) => x.itemId === itemId);
    if (!p) return set({ itemId });
    const pr = printers.find((x) => x.id === p.printerId);
    set({ itemId, printerId: p.printerId ?? v.printerId, planned: String(p.unitsPerTray),
      good: String(p.usualGood ?? p.unitsPerTray), hours: String(Number(p.trayHours)), unitId: pr?.unitId ?? v.unitId });
    setFils([{ itemId: p.filamentItemId ?? fils[0]?.itemId ?? "", grams: String(Number(p.trayGrams)) }]);
  };
  const failed = Number(v.planned) - Number(v.good);
  const test = v.purpose === "teste";
  return (
    <ActionForm action={action} resetOnOk>
      <div className="field"><label htmlFor="pf-purpose">Tipo</label>
        <select id="pf-purpose" name="purpose" value={v.purpose} onChange={(e) => set({ purpose: e.target.value })}>
          <option value="producao">Produção (peças boas vão para o estoque)</option>
          <option value="teste">Teste ou protótipo (só gasta filamento)</option>
        </select></div>
      {test ? (
        <>
          <Field name="testLabel" label="O que foi testado" required value={v.testLabel} onChange={(e) => set({ testLabel: e.target.value })}
            placeholder="ex.: Plaquinha Guardião Fundador v2" />
          <div className="field"><label htmlFor="pf-item">Peça do catálogo (opcional)</label>
            <select id="pf-item" name="itemId" value={v.itemId} onChange={(e) => set({ itemId: e.target.value })}>
              <option value="">— peça nova, ainda fora do catálogo —</option>
              {printable.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
            </select></div>
        </>
      ) : (
        <div className="field"><label htmlFor="pf-item">Peça impressa</label>
          <select id="pf-item" name="itemId" value={v.itemId} onChange={(e) => pick(e.target.value)} required>
            <option value="">Escolha…</option>
            {printable.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}{profiles.some((p) => p.itemId === i.id) ? "" : " (sem ficha)"}</option>)}
          </select></div>
      )}
      <div className="field"><label htmlFor="pf-printer">Impressora</label>
        <select id="pf-printer" name="printerId" value={v.printerId} onChange={(e) => set({ printerId: e.target.value })}>
          {printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend style={{ fontWeight: 600, marginBottom: 6 }}>Filamentos usados</legend>
        {fils.map((f, i) => (
          <div key={i} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "nowrap" }}>
            <select name="filItem" value={f.itemId} onChange={(e) => setFil(i, { itemId: e.target.value })} aria-label={`Filamento ${i + 1}`} style={{ flex: 1, minWidth: 0 }}>
              {filaments.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku} ({n(p.onHand)} g)</option>)}</select>
            <input name="filGrams" inputMode="decimal" placeholder="gramas" value={f.grams} onChange={(e) => setFil(i, { grams: e.target.value })}
              aria-label={`Gramas do filamento ${i + 1}`} style={{ width: 110 }} required />
            {fils.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFils(fils.filter((_, k) => k !== i))}
              aria-label={`Remover filamento ${i + 1}`}>Remover</button>}
          </div>
        ))}
        <div className="row" style={{ gap: 10 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFils([...fils, { itemId: filaments.find((p) => !fils.some((f) => f.itemId === p.id))?.id ?? filaments[0]?.id ?? "", grams: "" }])}>
            + Adicionar filamento</button>
          {fils.length > 1 && <span className="muted small">Total: {n(String(totalGrams))} g</span>}
        </div>
      </fieldset>
      <div className="grid grid-3">
        <Field name="planned" label="Peças na bandeja" inputMode="numeric" value={v.planned} onChange={(e) => set({ planned: e.target.value })} required />
        <Field name="good" label={test ? "Deram certo" : "Saíram boas"} inputMode="numeric" value={v.good} onChange={(e) => set({ good: e.target.value })} required
          help={failed > 0 ? `${failed} com falha` : undefined} />
        <Field name="hours" label="Horas" inputMode="decimal" value={v.hours} onChange={(e) => set({ hours: e.target.value })} required />
      </div>
      <div className="grid grid-2">
        <Field name="printedOn" label="Data" type="date" defaultValue={today} required />
        <div className="field"><label htmlFor="pf-unit">Unidade</label>
          <select id="pf-unit" name="unitId" value={v.unitId} onChange={(e) => set({ unitId: e.target.value })}>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
      {test && <Field name="notes" label="O que aconteceu (opcional)" placeholder="ex.: suporte soltou, mudei a orientação" />}
      <p className="muted small">{test
        ? "Teste tira o filamento do estoque e conta como custo de desenvolvimento do mês. Não encarece o produto e não põe peça no estoque de venda."
        : "O custo da bandeja é dividido só pelas peças boas: a falha já encarece cada peça, sem lançar perda à parte."}</p>
      <div><Submit>{test ? "Lançar teste" : "Lançar bandeja"}</Submit></div>
    </ActionForm>
  );
}

/** Embalar pacotes: a composição (sachê, ficha) sai sozinha; aqui só se diz quais figuras foram dentro. */
export function PackForm({ action, packs, figures, units, today, laborSet }: {
  action: Act; packs: Item[]; figures: Item[]; units: { id: string; name: string }[]; today: string; laborSet: boolean;
}) {
  const [qty, setQty] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const total = Object.values(picks).reduce((a, x) => a + (Number(x) || 0), 0);
  const inStock = figures.filter((f) => Number(f.onHand) > 0);
  return (
    <ActionForm action={action} resetOnOk>
      <div className="grid grid-3">
        <div className="field"><label htmlFor="pk-out">Pacote</label>
          <select id="pk-out" name="outputItemId">{packs.map((p) => <option key={p.id} value={p.id}>{p.sku}</option>)}</select></div>
        <Field name="qty" label="Quantos pacotes" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} required />
        <Field name="minutes" label="Minutos gastos" inputMode="decimal" help={laborSet ? "Entra no custo pela hora de mão de obra." : "Opcional."} />
      </div>
      <div className="field">
        <span className="label-like">Figuras que foram nos pacotes <b className={total === Number(qty) ? "" : "warn-text"}>{total} de {qty || 0}</b></span>
        {inStock.length === 0 ? <p className="muted small">Nenhuma figura em estoque: lance as bandejas primeiro.</p> : (
          <div className="pick-grid">{inStock.map((f) => (
            <label key={f.id} className="pick">
              <input type="hidden" name="pickItem" value={f.id} />
              <span>{f.name}<small>{n(f.onHand)} em estoque</small></span>
              <input name="pickQty" inputMode="numeric" value={picks[f.id] ?? ""} placeholder="0" aria-label={`Quantidade de ${f.name}`}
                onChange={(e) => setPicks({ ...picks, [f.id]: e.target.value })} />
            </label>))}</div>
        )}
      </div>
      <div className="grid grid-2">
        <Field name="packedOn" label="Data" type="date" defaultValue={today} required />
        <div className="field"><label htmlFor="pk-unit">Unidade</label>
          <select id="pk-unit" name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
      <div><Submit>Lançar embalagem</Submit></div>
    </ActionForm>
  );
}

