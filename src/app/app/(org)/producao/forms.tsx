"use client";

import { useId, useState } from "react";
import { DateChips } from "@/app/ui/date-chips";
import { Happen } from "@/app/ui/happen";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { SearchSelect } from "@/app/ui/search-select";
import type { FormState } from "@/server/web/form";

type Act = (s: FormState, f: FormData) => Promise<FormState>;
type Item = { id: string; sku: string; name: string; unit: string; onHand: string };
type Profile = { id?: string; isDefault?: boolean; itemId: string; filamentItemId: string | null; printerId: string | null; unitsPerTray: number; trayGrams: string; trayHours: string; usualGood: number | null;
  colors?: { filamentItemId: string; grams: string; color: string | null }[] };
/** As cores da ficha viram as linhas de filamento da bandeja (já com as gramas). */
const colorsOf = (p: Profile) => (p.colors?.length ? p.colors.map((c) => ({ itemId: c.filamentItemId, grams: String(Number(c.grams)) }))
  : [{ itemId: p.filamentItemId ?? "", grams: String(Number(p.trayGrams)) }]);
const n = (v: string) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const num = (v: string) => Number(String(v).replace(",", ".")) || 0;
const g = (x: number) => x.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Aviso de filamento que falta no estoque (o mesmo bloqueio que o sistema faz ao gravar). */
function shortages(fils: { itemId: string; grams: string }[], filaments: { id: string; name: string; onHand?: string }[]) {
  return fils.flatMap((f) => {
    const it = filaments.find((x) => x.id === f.itemId);
    if (!it || it.onHand === undefined) return [];
    const have = Number(it.onHand);
    return num(f.grams) > have ? [<>Falta <b>{it.name}</b> no estoque: tem {g(have)} g, a bandeja pede {g(num(f.grams))} g. Lance a compra (ou o ajuste) antes de finalizar.</>] : [];
  });
}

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
export function PrintDialog(p: PrintProps & { label?: string; triggerClass?: string; itemId?: string; purpose?: "producao" | "teste"; opId?: string; opLabel?: string; mode?: "start" | "record"; pieces?: number }) {
  const start = p.mode === "start";
  const title = start ? (p.opLabel ? `Iniciar impressão · ${p.opLabel}` : p.purpose === "teste" ? "Iniciar teste" : "Iniciar impressão")
    : p.purpose === "teste" ? "Lançar teste ou protótipo" : p.opLabel ? `Lançar bandeja já terminada · ${p.opLabel}` : "Lançar bandeja já terminada";
  return (
    <Modal trigger={p.label ?? (start ? "Iniciar impressão" : "Lançar bandeja já terminada")} triggerClass={p.triggerClass ?? "btn btn-primary"} title={title} size="md">
      {(close) => <PrintForm {...p} initialItemId={p.itemId} initialPurpose={p.purpose} opId={p.opId} onDone={start ? close : undefined} />}
    </Modal>
  );
}

/** "Gerar OP": o PCP emite a ordem (peça, bandejas, impressora, prazo). */
export function OpDialog({ action, items, printers, itemId, pieces, dueOn, label = "Nova OP", triggerClass = "btn btn-ghost" }: {
  action: Act; items: { id: string; name: string; hasProfile: boolean }[]; printers: { id: string; name: string }[];
  itemId?: string; pieces?: number; dueOn?: string | null; label?: string; triggerClass?: string;
}) {
  return (
    <Modal trigger={label} triggerClass={triggerClass} title="Emitir ordem de produção">
      {() => (
        <ActionForm action={action}>
          <div className="field"><label htmlFor="op-item">Peça</label>
            <select id="op-item" name="itemId" defaultValue={itemId ?? items.find((i) => i.hasProfile)?.id}>
              {items.map((i) => <option key={i.id} value={i.id} disabled={!i.hasProfile}>{i.name}{i.hasProfile ? "" : " (sem ficha técnica)"}</option>)}</select></div>
          <div className="grid grid-2">
            <div className="field"><label htmlFor="op-pieces">Peças boas a produzir</label>
              <input id="op-pieces" name="pieces" className="big-money" inputMode="numeric" defaultValue={pieces ? String(pieces) : ""} required />
              <span className="help">A OP só fecha quando chegar nessas peças boas; bandeja que falhar não conta.</span></div>
            <div className="field"><label htmlFor="op-pr">Impressora</label>
              <select id="op-pr" name="printerId" defaultValue=""><option value="">a da ficha padrão</option>{printers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          </div>
          <Field name="dueOn" label="Prazo (opcional)" type="date" defaultValue={dueOn ?? ""} />
          <Field name="notes" label="Observação para o operador (opcional)" maxLength={500} />
          <p className="muted small">A OP leva a ficha técnica de agora (cores, gramas e tempo por bandeja) e calcula quantas bandejas faltam pelas peças boas.</p>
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
export function PrintForm({ action, printable, filaments, printers, units, profiles, today, initialItemId, initialPurpose, opId, mode = "record", pieces, onDone }: PrintProps & {
  initialItemId?: string; initialPurpose?: "producao" | "teste"; opId?: string; mode?: "start" | "record"; pieces?: number; onDone?: () => void }) {
  const start = mode === "start";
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
    const fp = initialItemId ? { ...base, ...fromProfile(initialItemId, base) } : base;
    if (start && pieces && initialItemId) {
      const p = profileFor(initialItemId, fp.printerId);
      if (p) return { ...fp, planned: String(pieces), good: String(pieces), hours: String(Math.round(Number(p.trayHours) * pieces / p.unitsPerTray * 100) / 100) };
    }
    return fp;
  });
  const set = (p: Partial<typeof v>) => setV({ ...v, ...p });
  // filamentos da bandeja (AMS): um por linha, com as gramas que o fatiador mostra para cada cor
  const [fils, setFils] = useState(() => {
    const last = readLast();
    const prof = initialItemId ? profileFor(initialItemId, v.printerId) : undefined;
    if (prof && start && pieces) return colorsOf(prof).map((c) => ({ ...c, grams: String(Math.round(Number(c.grams) * pieces / prof.unitsPerTray * 100) / 100) }));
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
  // ao iniciar: mudar as peças recalcula tempo e gramas pela ficha da máquina (proporcional), e você ajusta pelo fatiador
  const scaleTo = (planned: string) => {
    const p = v.itemId ? profileFor(v.itemId, v.printerId) : undefined;
    const q = Number(planned);
    if (!start || !p || !(q > 0)) return set({ planned });
    const k = q / p.unitsPerTray;
    const r = (x: number) => String(Math.round(x * 100) / 100);
    set({ planned, hours: r(Number(p.trayHours) * k), good: planned });
    setFils(colorsOf(p).map((c) => ({ ...c, grams: r(Number(c.grams) * k) })));
  };
  return (
    <ActionForm action={action} onOk={() => { saveLast({ printerId: v.printerId, unitId: v.unitId, filamentId: fils[0]?.itemId }); onDone?.(); }}>
      {opId && <input type="hidden" name="productionOrderId" value={opId} />}
      {!opId && <div className="field"><span className="label">Tipo</span>
        <input type="hidden" name="purpose" value={v.purpose} />
        <div className="choice-row" role="radiogroup" aria-label="Tipo de bandeja">
          <label className={`choice ${v.purpose === "producao" ? "on" : ""}`}><input type="radio" name="pfPurpose" checked={v.purpose === "producao"} onChange={() => set({ purpose: "producao" })} /> Produção</label>
          <label className={`choice ${v.purpose === "teste" ? "on" : ""}`}><input type="radio" name="pfPurpose" checked={v.purpose === "teste"} onChange={() => set({ purpose: "teste" })} /> Teste ou protótipo</label>
        </div>
        <span className="help">{test ? "Só gasta filamento: não põe peça no estoque de venda." : "As peças boas vão para o estoque."}</span></div>}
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
        <legend style={{ fontWeight: 600, marginBottom: 6 }}>{start ? "Filamentos previstos (do fatiador)" : "Filamentos usados"}</legend>
        {fils.map((f, i) => (
          <div key={i} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "nowrap" }}>
            <SearchSelect name="filItem" value={f.itemId} onChange={(v) => setFil(i, { itemId: v })} ariaLabel={`Filamento ${i + 1}`} style={{ flex: 1 }}
              options={filaments.map((p) => ({ value: p.id, label: p.name, hint: `${n(p.onHand)} g` }))} />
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
      {start ? (
        <div className="grid grid-2">
          <div className="field"><label htmlFor="pf-planned">Peças nesta bandeja</label>
            <input id="pf-planned" name="planned" className="big-money" inputMode="numeric" value={v.planned} onChange={(e) => scaleTo(e.target.value)} required />
            <span className="help">Livre: a ficha diz o máximo, você decide quantas.</span></div>
          <Field name="plannedHours" label="Tempo previsto (horas)" inputMode="decimal" value={v.hours} onChange={(e) => set({ hours: e.target.value })} required
            help="ex.: 13h35m = 13,58" />
        </div>
      ) : (
        <div className="grid grid-3">
          <Field name="planned" label="Peças na bandeja" inputMode="numeric" value={v.planned} onChange={(e) => set({ planned: e.target.value })} required />
          <Field name="good" label={test ? "Deram certo" : "Saíram boas"} inputMode="numeric" value={v.good} onChange={(e) => set({ good: e.target.value })} required
            help={failed > 0 ? `${failed} com falha` : undefined} />
          <Field name="hours" label="Horas" inputMode="decimal" value={v.hours} onChange={(e) => set({ hours: e.target.value })} required />
        </div>
      )}
      <div className="grid grid-2">
        {!start && <DateChips name="printedOn" label="Data" today={today} max={today} />}
        <div className="field"><label htmlFor="pf-unit">Unidade</label>
          <select id="pf-unit" name="unitId" value={v.unitId} onChange={(e) => set({ unitId: e.target.value })}>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
      {(test || start) && <Field name="notes" label={start ? "Observação (opcional)" : "O que aconteceu (opcional)"} placeholder={start ? "ex.: placa texturizada, cola" : "ex.: suporte soltou, mudei a orientação"} />}
      {(() => {
        const piece = printable.find((i) => i.id === v.itemId)?.name ?? (test ? v.testLabel || "a peça de teste" : "a peça");
        const machine = printers.find((x) => x.id === v.printerId)?.name ?? "a impressora";
        const filTxt = <>{g(totalGrams)} g de filamento ({fils.length} {fils.length === 1 ? "cor" : "cores"})</>;
        return start ? (
          <Happen lines={[<>A bandeja de <b>{v.planned || "?"} {piece}</b> começa na <b>{machine}</b> e aparece em “Na máquina agora”.</>,
            <>Nada sai do estoque agora: ao finalizar, você diz quantas saíram boas e quanto filamento gastou.</>,
            v.hours ? <>Previsão: {String(v.hours).replace(".", ",")} h e {filTxt}.</> : null]}
            warn={shortages(fils, filaments)} />
        ) : (
          <Happen lines={[test ? <>Sai {filTxt} do estoque, como custo de desenvolvimento do mês. Nenhuma peça entra no estoque de venda.</>
              : <>Entram <b>{v.good || 0} {piece}</b> no estoque e sai {filTxt}.</>,
            !test && failed > 0 ? <>{failed} {failed === 1 ? "peça perdida" : "peças perdidas"}: o custo da bandeja fica só nas boas.</> : null,
            !test && Number(v.good) === 0 && Number(v.planned) > 0 ? <>Nenhuma peça boa: o custo vai para Perdas de produção do mês.</> : null]}
            warn={shortages(fils, filaments)} />
        );
      })()}
      <div><Submit>{start ? (test ? "Iniciar teste" : "Iniciar impressão") : test ? "Lançar teste" : "Lançar bandeja"}</Submit></div>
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
        <div className="field"><label htmlFor="pk-qty">Quantos pacotes</label>
          <input id="pk-qty" name="qty" className="big-money" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} required /></div>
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
        <DateChips name="packedOn" label="Data" today={today} max={today} />
        <div className="field"><label htmlFor="pk-unit">Unidade</label>
          <select id="pk-unit" name="unitId" value={unitId} onChange={(e) => setUnitId(e.target.value)}>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
      </div>
      <Happen lines={[<>Entram <b>{qty || 0} pacotes</b> no estoque da unidade {units.find((u) => u.id === unitId)?.name ?? ""}.</>,
        <>Saem {total} {total === 1 ? "figura" : "figuras"} e a composição do pacote (sachê, ficha), sozinha.</>]}
        warn={[total !== Number(qty) && Number(qty) > 0 ? <>As figuras escolhidas ({total}) não batem com os pacotes ({qty}).</> : null]} />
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

// ------------------------------------------------------------------ finalizar a bandeja

export const OUTCOMES = [
  { v: "ok", label: "Deu certo", hint: "todas as peças boas" },
  { v: "parcial", label: "Parte falhou", hint: "você diz quantas ficaram boas" },
  { v: "falha", label: "Falhou tudo", hint: "parou no meio" },
] as const;

export function FinishDialog({ action, job, filaments, reasons, today, label = "Finalizar", triggerClass = "btn btn-primary btn-sm" }: {
  action: Act; reasons: readonly string[]; today: string; label?: string; triggerClass?: string;
  filaments: { id: string; name: string; onHand?: string }[];
  job: { id: string; number: number; title: string; planned: number; plannedHours: string; elapsedH?: number; plan: { itemId: string; grams: string }[] };
}) {
  return (
    <Modal trigger={label} triggerClass={triggerClass} title={`Finalizar bandeja #${job.number} · ${job.title}`} size="md">
      {(close) => <FinishForm action={action} job={job} filaments={filaments} reasons={reasons} today={today} onDone={close} />}
    </Modal>
  );
}

function FinishForm({ action, job, filaments, reasons, today, onDone }: {
  action: Act; job: Parameters<typeof FinishDialog>[0]["job"]; filaments: { id: string; name: string; onHand?: string }[]; reasons: readonly string[]; today: string; onDone: () => void;
}) {
  const ph = Number(job.plannedHours);
  // tempo desde o início (para a falha no meio), limitado ao previsto
  const elapsed = job.elapsedH !== undefined ? Math.min(ph, Math.max(0.1, job.elapsedH)) : ph;
  const r2 = (x: number) => String(Math.round(x * 100) / 100);
  const [outcome, setOutcome] = useState<"ok" | "parcial" | "falha">("ok");
  const [hours, setHours] = useState(r2(ph));
  const [good, setGood] = useState(String(job.planned));
  const [fils, setFils] = useState(job.plan.map((f) => ({ itemId: f.itemId, grams: r2(Number(f.grams)) })));
  const scale = (h: string) => { setHours(h); const k = Math.min(1, (Number(h.replace(",", ".")) || 0) / ph); setFils(job.plan.map((f) => ({ itemId: f.itemId, grams: r2(Number(f.grams) * k) }))); };
  const pick = (o: typeof outcome) => {
    setOutcome(o);
    if (o === "ok") { setGood(String(job.planned)); scale(r2(ph)); }
    if (o === "parcial") { setGood(""); scale(r2(ph)); }   // em branco: quem finaliza diz quantas ficaram boas
    if (o === "falha") { setGood("0"); scale(r2(elapsed)); }
  };
  const total = fils.reduce((a, f) => a + (Number(f.grams.replace(",", ".")) || 0), 0);
  return (
    <ActionForm action={action} onOk={onDone}>
      <input type="hidden" name="id" value={job.id} />
      <input type="hidden" name="outcome" value={outcome} />
      <div className="outcome" role="radiogroup" aria-label="Como terminou">
        {OUTCOMES.map((o) => (
          <button key={o.v} type="button" role="radio" aria-checked={outcome === o.v} className={`outcome-btn ${o.v} ${outcome === o.v ? "on" : ""}`} onClick={() => pick(o.v)}>
            <b>{o.label}</b><small>{o.hint}</small></button>))}
      </div>
      <div className="grid grid-2">
        <div className="field"><label htmlFor={`fg-${job.id}`}>Peças boas</label>
          <input id={`fg-${job.id}`} name="good" className="big-money tone-green" inputMode="numeric" value={good} onChange={(e) => setGood(e.target.value)} readOnly={outcome !== "parcial"}
            required placeholder={outcome === "parcial" ? "quantas?" : undefined} autoFocus={outcome === "parcial"} />
          <span className="help">{outcome === "parcial" ? `quantas das ${job.planned} ficaram boas` : `de ${job.planned} na bandeja`}</span></div>
        <Field name="hours" label={outcome === "falha" ? "Parou com quantas horas" : "Tempo real (horas)"} inputMode="decimal" value={hours}
          onChange={(e) => (outcome === "falha" ? scale(e.target.value) : setHours(e.target.value))} required help={`previsto: ${job.plannedHours.replace(".", ",")} h`} />
      </div>
      <DateChips name="finishedOn" label="Terminou" today={today} max={today} />
      {outcome !== "ok" && (
        <div className="field"><label htmlFor={`fr-${job.id}`}>Motivo</label>
          <select id={`fr-${job.id}`} name="failureReason" required defaultValue=""><option value="" disabled>Escolha…</option>
            {reasons.map((r) => <option key={r} value={r}>{r}</option>)}</select></div>
      )}
      <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend style={{ fontWeight: 600, marginBottom: 6 }}>Filamento gasto {outcome === "falha" && <span className="muted small">(proporcional ao tempo; ajuste se souber)</span>}</legend>
        {fils.map((f, i) => (
          <div key={i} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "nowrap" }}>
            <input type="hidden" name="filItem" value={f.itemId} />
            <span style={{ flex: 1, minWidth: 0 }}>{filaments.find((x) => x.id === f.itemId)?.name ?? "Filamento"}</span>
            <input name="filGrams" inputMode="decimal" value={f.grams} aria-label={`Gramas do filamento ${i + 1}`} style={{ width: 110 }} required
              onChange={(e) => setFils(fils.map((x, k) => (k === i ? { ...x, grams: e.target.value } : x)))} />
          </div>))}
        <span className="muted small">Total: {total.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} g</span>
      </fieldset>
      <Field name="notes" label="Observação (opcional)" maxLength={300} />
      <Happen lines={[outcome === "falha" ? <>Nenhuma peça entra no estoque; o custo da bandeja vai para Perdas de produção do mês.</>
          : <>Entram <b>{good || 0} {job.title}</b> no estoque, com o custo real da bandeja{Number(good) < job.planned ? ` (${job.planned - Number(good)} perdidas)` : ""}.</>,
        <>Sai {g(total)} g de filamento do estoque.</>]}
        warn={shortages(fils, filaments)} />
      <div><Submit pendingText="Salvando…">Finalizar bandeja</Submit></div>
    </ActionForm>
  );
}

// ------------------------------------------------------------------ ajustar bandeja já lançada

type AdjustJob = { id: string; number: number; title: string; purpose: "producao" | "teste"; printerId: string; unitId: string; printedOn: string;
  planned: number; good: number; hours: string; notes: string | null; failureReason: string | null; fils: { itemId: string; grams: string }[] };

export function AdjustDialog({ action, job, printers, units, filaments, reasons, today }: {
  action: Act; job: AdjustJob; printers: { id: string; name: string }[]; units: { id: string; name: string }[];
  filaments: { id: string; name: string }[]; reasons: readonly string[]; today: string;
}) {
  return (
    <Modal trigger="Ajustar" triggerClass="btn btn-ghost btn-sm" title={`Ajustar bandeja #${job.number} · ${job.title}`} size="md">
      {(close) => <AdjustForm action={action} job={job} printers={printers} units={units} filaments={filaments} reasons={reasons} today={today} onDone={close} />}
    </Modal>
  );
}

function AdjustForm({ action, job, printers, units, filaments, reasons, today, onDone }: Parameters<typeof AdjustDialog>[0] & { onDone: () => void }) {
  const r2 = (x: string) => String(Math.round(Number(x) * 100) / 100).replace(".", ",");
  const [planned, setPlanned] = useState(String(job.planned));
  const [good, setGood] = useState(String(job.good));
  const [fils, setFils] = useState(job.fils.map((f) => ({ itemId: f.itemId, grams: r2(f.grams) })));
  const lost = (Number(planned) || 0) - (Number(good) || 0);
  const total = fils.reduce((a, f) => a + (Number(f.grams.replace(",", ".")) || 0), 0);
  return (
    <ActionForm action={action} onOk={onDone}>
      <input type="hidden" name="id" value={job.id} />
      <p className="muted small" style={{ marginTop: 0 }}>Corrija o que foi lançado errado. O estoque e o custo são refeitos com os números novos (mesma bandeja #{job.number})
        e a Auditoria guarda quem ajustou, quando, o motivo e o antes → depois.</p>
      <div className="grid grid-3">
        <SelectField name="printerId" label="Máquina" options={printers.map((p) => ({ value: p.id, label: p.name }))} defaultValue={job.printerId} />
        <SelectField name="unitId" label="Unidade" options={units.map((u) => ({ value: u.id, label: u.name }))} defaultValue={job.unitId} />
        <Field name="printedOn" label="Data" type="date" defaultValue={job.printedOn} max={today} required />
      </div>
      <div className="grid grid-3">
        <Field name="planned" label="Peças na bandeja" inputMode="numeric" value={planned} onChange={(e) => setPlanned(e.target.value)} required />
        <Field name="good" label={job.purpose === "teste" ? "Deram certo" : "Saíram boas"} inputMode="numeric" value={good} onChange={(e) => setGood(e.target.value)} required />
        <Field name="hours" label="Horas" inputMode="decimal" defaultValue={r2(job.hours)} required />
      </div>
      {job.purpose === "producao" && lost > 0 && (
        <div className="field"><label htmlFor={`afr-${job.id}`}>Motivo das peças perdidas</label>
          <select id={`afr-${job.id}`} name="failureReason" required defaultValue={job.failureReason ?? ""}><option value="" disabled>Escolha…</option>
            {reasons.map((r) => <option key={r} value={r}>{r}</option>)}</select></div>
      )}
      <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend style={{ fontWeight: 600, marginBottom: 6 }}>Filamento gasto</legend>
        {fils.map((f, i) => (
          <div key={i} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "nowrap" }}>
            <SearchSelect name="filItem" value={f.itemId} ariaLabel={`Filamento ${i + 1}`} style={{ flex: 1 }}
              onChange={(v) => setFils(fils.map((x, k) => (k === i ? { ...x, itemId: v } : x)))}
              options={filaments.map((x) => ({ value: x.id, label: x.name }))} />
            <input name="filGrams" inputMode="decimal" value={f.grams} aria-label={`Gramas do filamento ${i + 1}`} style={{ width: 100 }} required
              onChange={(e) => setFils(fils.map((x, k) => (k === i ? { ...x, grams: e.target.value } : x)))} />
            {fils.length > 1 && <button type="button" className="btn btn-ghost btn-sm" aria-label={`Tirar filamento ${i + 1}`}
              onClick={() => setFils(fils.filter((_, k) => k !== i))}>×</button>}
          </div>))}
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted small">Total: {total.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} g</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFils([...fils, { itemId: filaments[0]?.id ?? "", grams: "" }])}>+ filamento</button>
        </div>
      </fieldset>
      <Field name="notes" label="Observação da bandeja (opcional)" maxLength={300} defaultValue={job.notes ?? ""} />
      <Field name="reason" label="Motivo do ajuste" maxLength={200} required placeholder="ex.: lancei as gramas da A1, era na U1" />
      <div><Submit pendingText="Ajustando…">Salvar ajuste</Submit></div>
    </ActionForm>
  );
}

/** Perda depois da impressora: figura no acabamento (tirar suporte, limpar, lixar) ou sachê/ficha/pacote na embalagem. */
type Where = { itemId: string; unitId: string; onHand: string };
type LossProps = {
  action: Act; stage: "acabamento" | "embalagem"; options: Item[]; units: { id: string; name: string }[]; stockByUnit: Where[];
  reasons: readonly string[]; initialItemId?: string;
};
export function LossDialog({ trigger, triggerClass, ...p }: LossProps & { trigger: React.ReactNode; triggerClass?: string }) {
  return (
    <Modal trigger={trigger} triggerClass={triggerClass ?? "btn btn-ghost btn-sm"} title={p.stage === "acabamento" ? "Perda no acabamento" : "Perda na embalagem"} size="md">
      {(close) => <LossForm {...p} onDone={close} />}
    </Modal>
  );
}

function LossForm({ action, stage, options, units, stockByUnit, reasons, initialItemId, onDone }: LossProps & { onDone: () => void }) {
  const inStock = options.filter((f) => Number(f.onHand) > 0);
  const placesOf = (id: string) => stockByUnit.filter((w) => w.itemId === id && units.some((u) => u.id === w.unitId));
  const first = inStock.find((f) => f.id === initialItemId)?.id ?? inStock[0]?.id ?? "";
  const [itemId, setItemId] = useState(first);
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState("");
  const [unitId, setUnitId] = useState(() => placesOf(first)[0]?.unitId ?? units[0]?.id ?? "");
  const places = placesOf(itemId);
  const here = places.find((w) => w.unitId === unitId);
  const it = inStock.find((f) => f.id === itemId);
  const q = Number(qty) || 0;
  const have = here ? Number(here.onHand) : 0;
  const left = have - q;
  const pick = (id: string) => { setItemId(id); setUnitId(placesOf(id)[0]?.unitId ?? units[0]?.id ?? ""); };
  const fig = stage === "acabamento";
  const uid = useId();
  if (!inStock.length) return <p className="muted">{fig ? "Nenhuma figura pronta em estoque." : "Nada de embalagem em estoque."}</p>;
  return (
    <ActionForm action={action} onOk={onDone}>
      <input type="hidden" name="stage" value={stage} />
      <p className="muted small" style={{ marginTop: 0 }}>{fig
        ? "Para a figura que saiu boa da impressora e estragou depois: ao tirar o suporte, limpar, queimar ou lixar."
        : "Para o que estragou ao embalar: sachê queimado na seladora, ficha amassada ou um pacote pronto que se perdeu."}</p>
      <div className="grid grid-2">
        <div className="field"><label htmlFor={`ls-item${uid}`}>{fig ? "Figura" : "O que estragou"}</label>
          <select id={`ls-item${uid}`} name="itemId" value={itemId} onChange={(e) => pick(e.target.value)}>
            {inStock.map((f) => <option key={f.id} value={f.id}>{f.name} ({n(f.onHand)} em estoque)</option>)}</select></div>
        <div className="field"><label htmlFor={`ls-qty${uid}`}>Quantas estragaram</label>
          <input id={`ls-qty${uid}`} name="qty" className="big-money tone-red" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} required /></div>
      </div>
      <input type="hidden" name="reason" value={reason} />
      <div className="field"><span className="label-like">O que aconteceu</span>
        <div className="choice-row" role="radiogroup" aria-label="O que aconteceu" style={{ flexWrap: "wrap" }}>
          {reasons.map((r) => (
            <label key={r} className={`choice ${reason === r ? "on" : ""}`}><input type="radio" name="reasonPick" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>))}
        </div></div>
      {places.length > 1 ? (
        <div className="grid grid-2">
          <div className="field"><label htmlFor={`ls-unit${uid}`}>Unidade</label>
            <select id={`ls-unit${uid}`} name="unitId" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              {places.map((w) => <option key={w.unitId} value={w.unitId}>{units.find((u) => u.id === w.unitId)?.name} ({n(w.onHand)})</option>)}</select></div>
          <Field name="notes" label="Observação (opcional)" maxLength={200} />
        </div>
      ) : <><input type="hidden" name="unitId" value={unitId} /><Field name="notes" label="Observação (opcional)" maxLength={200} /></>}
      <Happen lines={[<>Sai{q === 1 ? "" : "em"} <b>{q} × {it?.name ?? ""}</b> do estoque{places.length > 1 ? ` de ${units.find((u) => u.id === unitId)?.name ?? ""}` : ""}{it ? <> (fica{left === 1 ? "" : "m"} {Math.max(0, left)})</> : null}.</>,
        <>Fica registrado como perda {fig ? "no acabamento" : "na embalagem"}, com o custo. {fig ? "Não mexe na bandeja nem no filamento." : "Não mexe nas embalagens já lançadas."}</>]}
        warn={[it && left < 0 ? <>Só há {have} em estoque{places.length > 1 ? " nessa unidade" : ""}.</> : null, !reason ? <>Escolha o que aconteceu.</> : null]} />
      <div><Submit>Dar baixa</Submit></div>
    </ActionForm>
  );
}

/** O quadro das figuras prontas: tocar numa figura abre a baixa de perda no acabamento já com ela escolhida. */
export function FigureGrid({ figures, loss }: {
  figures: { id: string; name: string; short: string; free: number; hasProfile: boolean }[];
  loss: Omit<LossProps, "initialItemId" | "stage"> | null;
}) {
  return (
    <ul className="fig-grid">{figures.map((f) => {
      const body = <><span>{f.short}{!f.hasProfile && <i aria-label="sem ficha técnica">•</i>}</span><b>{f.free}</b></>;
      const cls = f.free === 0 ? "zero" : f.free < 5 ? "low" : "";
      return (
        <li key={f.id} className={cls} title={f.hasProfile ? f.name : `${f.name} · sem ficha técnica`}>
          {loss && f.free > 0
            ? <LossDialog {...loss} stage="acabamento" initialItemId={f.id} trigger={body} triggerClass="fig-btn" />
            : body}
        </li>);
    })}</ul>
  );
}
