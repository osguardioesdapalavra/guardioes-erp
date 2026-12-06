"use client";

import { useState } from "react";
import { deleteProfileAction, saveProfileAction } from "@/app/actions/production";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { SearchSelect } from "@/app/ui/search-select";

type Opt = { id: string; sku: string; name: string };
type Prof = { id: string; isDefault: boolean; itemId: string; printerId: string | null; unitsPerTray: number; trayHours: string; usualGood: number | null; notes: string | null;
  colors: { filamentItemId: string; grams: string; color: string | null; altFilamentItemId?: string | null }[] };
const n = (v: string | number) => String(Number(v)).replace(".", ",");
const blank = () => ({ itemId: "", grams: "", color: "", alt: "" });

/**
 * Ficha técnica: a bandeja como sai do fatiador. Cada cor da AMS é uma linha (filamento + gramas da bandeja inteira).
 * Uma ficha por peça e máquina (a A1 com AMS e a U1 de 4 bicos gastam diferente). Escolher peça + máquina que já têm
 * ficha traz tudo para editar; máquina nova parte dos números da outra ficha, para ajustar.
 */
export function ProfileForm({ printable, filaments, printers, profiles, initialItemId, initialProfileId, onSaved }: {
  printable: Opt[]; filaments: Opt[]; printers: { id: string; name: string }[]; profiles: Prof[]; initialItemId?: string; initialProfileId?: string; onSaved?: () => void;
}) {
  const load = (itemId: string, printerId?: string, profileId?: string) => {
    const mine = profiles.filter((x) => x.itemId === itemId);
    const exact = profileId ? mine.find((x) => x.id === profileId) : printerId !== undefined ? mine.find((x) => (x.printerId ?? "") === printerId) : mine.find((x) => x.isDefault);
    const p = exact ?? mine.find((x) => x.isDefault) ?? mine[0];
    return {
      id: exact?.id ?? "", isDefault: exact ? exact.isDefault : mine.length === 0,
      itemId, printerId: exact ? exact.printerId ?? "" : printerId ?? p?.printerId ?? printers[0]?.id ?? "",
      unitsPerTray: p ? String(p.unitsPerTray) : "", trayHours: p ? n(p.trayHours) : "",
      usualGood: p?.usualGood ? String(p.usualGood) : "", notes: p?.notes ?? "",
      colors: p?.colors.length ? p.colors.map((c) => ({ itemId: c.filamentItemId, grams: n(c.grams), color: c.color ?? "", alt: c.altFilamentItemId ?? "" })) : [blank()],
    };
  };
  const [v, setV] = useState(() => load(initialItemId ?? printable.find((i) => !profiles.some((p) => p.itemId === i.id))?.id ?? printable[0]?.id ?? "",
    undefined, initialProfileId));
  const others = profiles.filter((x) => x.itemId === v.itemId && x.id !== v.id);
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const setColor = (i: number, p: Partial<(typeof v.colors)[number]>) => set({ colors: v.colors.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const total = v.colors.reduce((a, c) => a + (Number(c.grams.replace(",", ".")) || 0), 0);
  return (
    <ActionForm action={saveProfileAction} onOk={onSaved}>
      <input type="hidden" name="profileId" value={v.id} />
      <div className="grid grid-2">
        <div className="field"><label htmlFor="fp-item">Peça</label>
          <select id="fp-item" name="itemId" value={v.itemId} onChange={(e) => setV(load(e.target.value))}>
            {printable.map((i) => <option key={i.id} value={i.id}>{i.name}{profiles.some((p) => p.itemId === i.id) ? " · tem ficha" : ""}</option>)}</select></div>
        <div className="field"><label htmlFor="fp-pr">Máquina</label>
          <select id="fp-pr" name="printerId" value={v.printerId} onChange={(e) => setV(load(v.itemId, e.target.value))}>
            <option value="">—</option>{printers.map((i) => <option key={i.id} value={i.id}>{i.name}
              {profiles.some((p) => p.itemId === v.itemId && p.printerId === i.id) ? " · tem ficha" : ""}</option>)}</select>
          <span className="help">{v.id ? "Editando a ficha desta máquina." : others.length ? "Ficha nova para esta máquina (partindo dos números da outra: ajuste pelo fatiador)." : "Primeira ficha desta peça."}</span></div>
      </div>
      <label className="check" style={{ margin: "4px 0 10px" }}>
        <input type="checkbox" name="isDefault" checked={v.isDefault || (!v.id && others.length === 0)} disabled={!v.id && others.length === 0}
          onChange={(e) => set({ isDefault: e.target.checked })} />
        Ficha padrão desta peça (o PCP usa esta para calcular bandejas e filamento){!v.id && others.length === 0 && <input type="hidden" name="isDefault" value="on" />}
      </label>

      <fieldset className="colors">
        <legend>Filamentos da bandeja (uma linha por cor, na ordem do fatiador)</legend>
        {v.colors.map((c, i) => (
          <div key={i} className="color-row">
            <span className="slot" aria-hidden>{i + 1}</span>
            <SearchSelect name="filItem" value={c.itemId} onChange={(v) => setColor(i, { itemId: v })} ariaLabel={`Filamento da cor ${i + 1}`} required
              placeholder="Digite: marrom, bambu, 3n3…" options={filaments.map((f) => ({ value: f.id, label: f.name }))} />
            <input name="filGrams" value={c.grams} onChange={(e) => setColor(i, { grams: e.target.value })} inputMode="decimal" placeholder="gramas"
              aria-label={`Gramas da cor ${i + 1}`} required />
            {v.colors.length > 1 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ colors: v.colors.filter((_, k) => k !== i) })}
              aria-label={`Remover cor ${i + 1}`}>Remover</button> : <span />}
            <span />
            <SearchSelect name="filAlt" value={c.alt} onChange={(v) => setColor(i, { alt: v })} ariaLabel={`Opção B da cor ${i + 1}`}
              placeholder="Opção B (se faltar o principal): nenhuma"
              options={[{ value: "", label: "Opção B: nenhuma" }, ...filaments.filter((f) => f.id !== c.itemId).map((f) => ({ value: f.id, label: `B: ${f.name}` }))]} />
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

export function DeleteProfileButton({ id, name }: { id: string; name: string }) {
  return (
    <ActionForm action={deleteProfileAction} confirm={`Excluir a ficha "${name}"? Bandejas e OPs já lançadas não mudam.`} className="inline">
      <input type="hidden" name="id" value={id} />
      <Submit className="btn btn-ghost btn-sm" pendingText="…">Excluir</Submit>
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
