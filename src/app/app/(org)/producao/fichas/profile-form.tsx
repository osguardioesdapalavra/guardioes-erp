"use client";

import { useState } from "react";
import { saveProfileAction } from "@/app/actions/production";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";

type Opt = { id: string; sku: string; name: string };
type Prof = { itemId: string; printerId: string | null; unitsPerTray: number; trayHours: string; usualGood: number | null; notes: string | null;
  colors: { filamentItemId: string; grams: string; color: string | null; altFilamentItemId?: string | null }[] };
const n = (v: string | number) => String(Number(v)).replace(".", ",");
const blank = () => ({ itemId: "", grams: "", color: "", alt: "" });

/**
 * Ficha técnica: a bandeja como sai do fatiador. Cada cor da AMS é uma linha (filamento + gramas da bandeja inteira).
 * Escolher uma peça que já tem ficha traz tudo para editar.
 */
export function ProfileForm({ printable, filaments, printers, profiles, initialItemId, onSaved }: {
  printable: Opt[]; filaments: Opt[]; printers: { id: string; name: string }[]; profiles: Prof[]; initialItemId?: string; onSaved?: () => void;
}) {
  const load = (itemId: string) => {
    const p = profiles.find((x) => x.itemId === itemId);
    return {
      itemId, printerId: p?.printerId ?? printers[0]?.id ?? "", unitsPerTray: p ? String(p.unitsPerTray) : "", trayHours: p ? n(p.trayHours) : "",
      usualGood: p?.usualGood ? String(p.usualGood) : "", notes: p?.notes ?? "",
      colors: p?.colors.length ? p.colors.map((c) => ({ itemId: c.filamentItemId, grams: n(c.grams), color: c.color ?? "", alt: c.altFilamentItemId ?? "" })) : [blank()],
    };
  };
  const [v, setV] = useState(() => load(initialItemId ?? printable.find((i) => !profiles.some((p) => p.itemId === i.id))?.id ?? printable[0]?.id ?? ""));
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const setColor = (i: number, p: Partial<(typeof v.colors)[number]>) => set({ colors: v.colors.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const total = v.colors.reduce((a, c) => a + (Number(c.grams.replace(",", ".")) || 0), 0);
  return (
    <ActionForm action={saveProfileAction} onOk={onSaved}>
      <div className="grid grid-2">
        <div className="field"><label htmlFor="fp-item">Peça</label>
          <select id="fp-item" name="itemId" value={v.itemId} onChange={(e) => setV(load(e.target.value))}>
            {printable.map((i) => <option key={i.id} value={i.id}>{i.name}{profiles.some((p) => p.itemId === i.id) ? " · tem ficha (editar)" : ""}</option>)}</select></div>
        <div className="field"><label htmlFor="fp-pr">Impressora padrão</label>
          <select id="fp-pr" name="printerId" value={v.printerId} onChange={(e) => set({ printerId: e.target.value })}>
            <option value="">—</option>{printers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
      </div>

      <fieldset className="colors">
        <legend>Filamentos da bandeja (uma linha por cor, na ordem do fatiador)</legend>
        {v.colors.map((c, i) => (
          <div key={i} className="color-row">
            <span className="slot" aria-hidden>{i + 1}</span>
            <select name="filItem" value={c.itemId} onChange={(e) => setColor(i, { itemId: e.target.value })} aria-label={`Filamento da cor ${i + 1}`} required>
              <option value="">Filamento principal…</option>
              {filaments.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
            <input name="filGrams" value={c.grams} onChange={(e) => setColor(i, { grams: e.target.value })} inputMode="decimal" placeholder="gramas"
              aria-label={`Gramas da cor ${i + 1}`} required />
            {v.colors.length > 1 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ colors: v.colors.filter((_, k) => k !== i) })}
              aria-label={`Remover cor ${i + 1}`}>Remover</button> : <span />}
            <span />
            <select name="filAlt" value={c.alt} onChange={(e) => setColor(i, { alt: e.target.value })} aria-label={`Opção B da cor ${i + 1}`} className="alt">
              <option value="">Opção B (se faltar o principal): nenhuma</option>
              {filaments.filter((f) => f.id !== c.itemId).map((f) => <option key={f.id} value={f.id}>B: {f.name}</option>)}</select>
            <input name="filColor" value={c.color} onChange={(e) => setColor(i, { color: e.target.value })} placeholder="cor/parte (ex.: pele · rosto e mãos)"
              aria-label={`Cor ou parte ${i + 1}`} maxLength={60} className="wide" />
          </div>
        ))}
        <div className="row" style={{ gap: 12 }}>
          {v.colors.length < 16 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ colors: [...v.colors, blank()] })}>+ Adicionar cor</button>}
          <span className="muted small">Total da bandeja: <b>{total.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} g</b> (use o “Total” de cada cor no Bambu Studio: modelo + suporte + torre)</span>
        </div>
      </fieldset>

      <div className="grid grid-3">
        <Field name="unitsPerTray" label="Peças na bandeja" inputMode="numeric" required value={v.unitsPerTray} onChange={(e) => set({ unitsPerTray: e.target.value })} />
        <Field name="trayHours" label="Horas da bandeja" inputMode="decimal" required value={v.trayHours} onChange={(e) => set({ trayHours: e.target.value })}
          help="ex.: 1d7h23m = 31,38" />
        <Field name="usualGood" label="Costumam sair boas" inputMode="numeric" value={v.usualGood} onChange={(e) => set({ usualGood: e.target.value })} />
      </div>
      <Field name="notes" label="Observações para o operador" value={v.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={300}
        placeholder="ex.: placa texturizada, cola, orientação, arquivo pedro_v3.3mf" />
      <div><Submit>Salvar ficha</Submit></div>
    </ActionForm>
  );
}

/** Botão que abre a ficha numa janela: "Nova ficha" ou "Editar" de uma peça (a ficha é sempre editável). */
export function ProfileDialog(p: Parameters<typeof ProfileForm>[0] & { label: string; triggerClass?: string; title?: string }) {
  return (
    <Modal trigger={p.label} triggerClass={p.triggerClass ?? "btn btn-primary btn-sm"} title={p.title ?? "Ficha técnica"} size="md">
      {(close) => <ProfileForm {...p} onSaved={close} />}
    </Modal>
  );
}
