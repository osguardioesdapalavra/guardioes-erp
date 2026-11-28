"use client";

import { useState } from "react";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import type { FormState } from "@/server/web/form";

type Act = (s: FormState, f: FormData) => Promise<FormState>;
type Item = { id: string; sku: string; name: string; unit: string; onHand: string };
type Profile = { id?: string; isDefault?: boolean; itemId: string; filamentItemId: string | null; printerId: string | null; unitsPerTray: number; trayGrams: string; trayHours: string; usualGood: number | null;
  colors?: { filamentItemId: string; grams: string; color: string | null }[] };
/** As cores da ficha viram as linhas de filamento da bandeja (já com as gramas). */
const colorsOf = (p: Profile) => (p.colors?.length ? p.colors.map((c) => ({ itemId: c.filamentItemId, grams: String(Number(c.grams)) }))
  : [{ itemId: p.filamentItemId ?? "", grams: String(Number(p.trayGrams)) }]);
const n = (v: string) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

// última impressora/unidade/filamento usados ficam no navegador (só conveniência; pode faltar)
const LAST = "erp.producao.ultima";
type Last = { printerId?: string; unitId?: string; filamentId?: string; packUnitId?: string };
function readLast(): Last { try { return JSON.parse(localStorage.getItem(LAST) ?? "{}") as Last; } catch { return {}; } }
function saveLast(p: Last) { try { localStorage.setItem(LAST, JSON.stringify({ ...readLast(), ...p })); } catch { /* sem armazenamento */ } }

type PrintProps = {
  action: Act; printable: Item[]; filaments: Item[]; printers: { id: string; name: string; unitId: string }[];
  units: { id: string; name: string }[]; profiles: Profile[]; today: string;
};

/** Botão que abre a janela de apontar bandeja (opcionalmente já com a peça escolhida, vindo do plano). */
export function PrintDialog(p: PrintProps & { label?: string; triggerClass?: string; itemId?: string; purpose?: "producao" | "teste"; opId?: string; opLabel?: string }) {
  return (
    <Modal trigger={p.label ?? "Apontar bandeja"} triggerClass={p.triggerClass ?? "btn btn-primary"}
      title={p.purpose === "teste" ? "Lançar teste ou protótipo" : p.opLabel ? `Apontar bandeja · ${p.opLabel}` : "Apontar bandeja"} size="md">
      {() => <PrintForm {...p} initialItemId={p.itemId} initialPurpose={p.purpose} opId={p.opId} />}
    </Modal>
  );
}

/** "Gerar OP": o PCP emite a ordem (peça, bandejas, impressora, prazo). */
export function OpDialog({ action, items, printers, itemId, trays, dueOn, label = "Nova OP", triggerClass = "btn btn-ghost" }: {
  action: Act; items: { id: string; name: string; hasProfile: boolean }[]; printers: { id: string; name: string }[];
  itemId?: string; trays?: number; dueOn?: string | null; label?: string; triggerClass?: string;
}) {
  return (
    <Modal trigger={label} triggerClass={triggerClass} title="Emitir ordem de produção">
      {() => (
        <ActionForm action={action}>
          <div className="field"><label htmlFor="op-item">Peça</label>
            <select id="op-item" name="itemId" defaultValue={itemId ?? items.find((i) => i.hasProfile)?.id}>
              {items.map((i) => <option key={i.id} value={i.id} disabled={!i.hasProfile}>{i.name}{i.hasProfile ? "" : " (sem ficha técnica)"}</option>)}</select></div>
          <div className="grid grid-2">
            <Field name="trays" label="Bandejas" inputMode="numeric" defaultValue={String(trays ?? 1)} required />
            <div className="field"><label htmlFor="op-pr">Impressora</label>
              <select id="op-pr" name="printerId" defaultValue=""><option value="">a da ficha padrão</option>{printers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          </div>
          <Field name="dueOn" label="Prazo (opcional)" type="date" defaultValue={dueOn ?? ""} />
          <Field name="notes" label="Observação para o operador (opcional)" maxLength={500} />
          <p className="muted small">A OP leva a ficha técnica de agora: filamentos de cada cor, gramas e tempo por bandeja.</p>
          <div><Submit pendingText="Emitindo…">Emitir OP</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}

export function PackDialog(p: { action: Act; packs: Item[]; figures: Item[]; units: { id: string; name: string }[]; today: string; laborSet: boolean; label?: string; triggerClass?: string; qty?: number }) {
  return (
    <Modal trigger={p.label ?? "Embalar pacotes"} triggerClass={p.triggerClass ?? "btn btn-accent"} title="Embalar pacotes" size="md">
      {() => <PackForm {...p} />}
    </Modal>
  );
}

/** Apontar uma bandeja: escolher a peça já traz impressora, filamento, peças, gramas e horas da ficha técnica. */
export function PrintForm({ action, printable, filaments, printers, units, profiles, today, initialItemId, initialPurpose, opId }: PrintProps & { initialItemId?: string; initialPurpose?: "producao" | "teste"; opId?: string }) {
  // a ficha da máquina escolhida; se não houver, a padrão da peça (que também traz a máquina dela)
  const profileFor = (itemId: string, printerId?: string) => {
    const mine = profiles.filter((x) => x.itemId === itemId);
    return (printerId ? mine.find((x) => x.printerId === printerId) : undefined) ?? mine.find((x) => x.isDefault) ?? mine[0];
  };
  const fromProfile = (itemId: string, base: { printerId: string; unitId: string }) => {
    const p = profileFor(itemId, base.printerId);
    if (!p) return { itemId };
    const pr = printers.find((x) => x.id === p.printerId);
    return { itemId, printerId: p.printerId ?? base.printerId, planned: String(p.unitsPerTray), good: String(p.usualGood ?? p.unitsPerTray),
      hours: String(Number(p.trayHours)), unitId: pr?.unitId ?? base.unitId };
  };
  // a janela só monta no navegador, então dá para ler a última escolha já no estado inicial
  const [v, setV] = useState(() => {
    const last = readLast();
    const printerId = printers.some((x) => x.id === last.printerId) ? last.printerId! : printers[0]?.id ?? "";
    const unitId = units.some((x) => x.id === last.unitId) ? last.unitId! : printers.find((x) => x.id === printerId)?.unitId ?? units[0]?.id ?? "";
    const base = { purpose: (initialPurpose ?? "producao") as string, itemId: "", testLabel: "", printerId, planned: "", good: "", hours: "", unitId };
    return initialItemId ? { ...base, ...fromProfile(initialItemId, base) } : base;
  });
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  // filamentos da bandeja (AMS): um por linha, com as gramas que o fatiador mostra para cada cor
  const [fils, setFils] = useState(() => {
    const last = readLast();
    const prof = initialItemId ? profileFor(initialItemId, v.printerId) : undefined;
    if (prof) return colorsOf(prof);
    return [{ itemId: filaments.some((f) => f.id === last.filamentId) ? last.filamentId! : filaments[0]?.id ?? "", grams: "" }];
  });
  const setFil = (i: number, p: Partial<(typeof fils)[number]>) => setFils(fils.map((f, k) => (k === i ? { ...f, ...p } : f)));
  const totalGrams = fils.reduce((a, f) => a + (Number(f.grams.replace(",", ".")) || 0), 0);
  const pick = (itemId: string) => {
    const p = profileFor(itemId, v.printerId);
    set(fromProfile(itemId, v));
    if (p) setFils(colorsOf(p));
  };
  // trocar a máquina troca para a ficha dela, se a peça tiver
  const pickPrinter = (printerId: string) => {
    const p = v.itemId ? profiles.find((x) => x.itemId === v.itemId && x.printerId === printerId) : undefined;
    const pr = printers.find((x) => x.id === printerId);
    if (p) { set({ printerId, planned: String(p.unitsPerTray), good: String(p.usualGood ?? p.unitsPerTray), hours: String(Number(p.trayHours)), unitId: pr?.unitId ?? v.unitId }); setFils(colorsOf(p)); }
    else set({ printerId });
  };
  const failed = Number(v.planned) - Number(v.good);
  const test = v.purpose === "teste";
  return (
    <ActionForm action={action} onOk={() => saveLast({ printerId: v.printerId, unitId: v.unitId, filamentId: fils[0]?.itemId })}>
      {opId && <input type="hidden" name="productionOrderId" value={opId} />}
      {!opId && <div className="field"><label htmlFor="pf-purpose">Tipo</label>
        <select id="pf-purpose" name="purpose" value={v.purpose} onChange={(e) => set({ purpose: e.target.value })}>
          <option value="producao">Produção (peças boas vão para o estoque)</option>
          <option value="teste">Teste ou protótipo (só gasta filamento)</option>
        </select></div>}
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
        <select id="pf-printer" name="printerId" value={v.printerId} onChange={(e) => pickPrinter(e.target.value)}>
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
export function PackForm({ action, packs, figures, units, today, laborSet, qty: initialQty }: {
  action: Act; packs: Item[]; figures: Item[]; units: { id: string; name: string }[]; today: string; laborSet: boolean; qty?: number;
}) {
  const [qty, setQty] = useState(initialQty ? String(initialQty) : "");
  const [unitId, setUnitId] = useState(() => { const u = readLast().packUnitId; return units.some((x) => x.id === u) ? u! : units[0]?.id ?? ""; });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const total = Object.values(picks).reduce((a, x) => a + (Number(x) || 0), 0);
  const inStock = figures.filter((f) => Number(f.onHand) > 0);
  return (
    <ActionForm action={action} resetOnOk onOk={() => { saveLast({ packUnitId: unitId }); setPicks({}); setQty(""); }}>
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
          <select id="pk-unit" name="unitId" value={unitId} onChange={(e) => setUnitId(e.target.value)}>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
      <div><Submit>Lançar embalagem</Submit></div>
    </ActionForm>
  );
}

/** Cancelar bandeja/embalagem: pede o motivo numa janela (devolve o estoque). */
export function CancelJobDialog({ action, id, what, warn }: { action: Act; id: string; what: string; warn: string }) {
  return (
    <Modal trigger={`Cancelar ${what}`} triggerClass="menu-item danger" title={`Cancelar ${what}`}>
      {(close) => (
        <ActionForm action={action} onOk={close} confirm={warn}>
          <input type="hidden" name="id" value={id} />
          <p className="muted small" style={{ marginTop: 0 }}>{warn}</p>
          <Field name="reason" label="Motivo" required placeholder="ex.: lancei em dobro" />
          <div><Submit className="btn btn-danger">Cancelar {what}</Submit></div>
        </ActionForm>
      )}
    </Modal>
  );
}
