"use client";

import { useState } from "react";
import { countAction, moveAction, transferAction } from "@/app/actions/inventory";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Happen } from "@/app/ui/happen";
import { Modal } from "@/app/ui/modal";

type It = { id: string; sku: string; name: string; unit: string };
type Un = { id: string; name: string };
/** saldo por item e unidade: chave `${itemId}|${unitId}` */
type Bal = Record<string, string>;

const num = (v: string) => { const s = String(v).trim(); return Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s) || 0; };
const q = (x: number, unit: string) => `${x.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unit}`;

function ItemPick({ items, value, onChange, id }: { items: It[]; value: string; onChange: (v: string) => void; id: string }) {
  return (
    <div className="field"><label htmlFor={id}>Item</label>
      <select id={id} name="itemId" value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Escolha o item</option>
        {items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name} ({i.unit})</option>)}</select></div>
  );
}
function UnitPick({ units, name, label, value, onChange, id }: { units: Un[]; name: string; label: string; value: string; onChange: (v: string) => void; id: string }) {
  return (
    <div className="field"><label htmlFor={id}>{label}</label>
      <select id={id} name={name} value={value} onChange={(e) => onChange(e.target.value)}>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
  );
}

const KINDS = { entrada: "Entrada", saida: "Saída", ajuste: "Ajuste" } as const;

/** Movimentar: Entrada · Saída · Ajuste em botões, quantidade em destaque e o saldo antes → depois. */
export function MoveDialog({ items, units, bal, canMove, canAdjust, itemId }: { items: It[]; units: Un[]; bal: Bal; canMove: boolean; canAdjust: boolean; itemId?: string }) {
  return (
    <Modal trigger="Movimentar" triggerClass="btn btn-primary" title="Movimentar estoque" size="md">
      {() => <MoveForm items={items} units={units} bal={bal} canMove={canMove} canAdjust={canAdjust} itemId={itemId} />}
    </Modal>
  );
}

function MoveForm({ items, units, bal, canMove, canAdjust, itemId: start }: Parameters<typeof MoveDialog>[0]) {
  const kinds = (Object.keys(KINDS) as (keyof typeof KINDS)[]).filter((k) => (k === "ajuste" ? canAdjust : canMove));
  const [kind, setKind] = useState(kinds[0]);
  const [itemId, setItem] = useState(start ?? "");
  const [unitId, setUnit] = useState(units[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const it = items.find((i) => i.id === itemId);
  const now = num(bal[`${itemId}|${unitId}`] ?? "0");
  const d = kind === "saida" ? -Math.abs(num(qty)) : kind === "entrada" ? Math.abs(num(qty)) : num(qty);
  const after = now + d;
  return (
    <ActionForm action={moveAction} resetOnOk onOk={() => setQty("")}>
      <input type="hidden" name="kind" value={kind} />
      <div className="field"><span className="label">Tipo</span>
        <div className="choice-row" style={{ gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label="Tipo de movimento">
          {kinds.map((k) => <label key={k} className={`choice ${kind === k ? "on" : ""}`}><input type="radio" name="kindRadio" checked={kind === k} onChange={() => setKind(k)} /> {KINDS[k]}</label>)}
        </div></div>
      <ItemPick items={items} value={itemId} onChange={setItem} id="mv-item" />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <div className="field"><label htmlFor="mv-qty">Quantidade{it ? ` (${it.unit})` : ""}</label>
          <input id="mv-qty" name="qty" className={`big-money ${kind === "saida" ? "tone-red" : kind === "entrada" ? "tone-green" : ""}`} inputMode="decimal" value={qty}
            onChange={(e) => setQty(e.target.value)} required />
          {kind === "ajuste" && <span className="help">Use − para tirar (ex.: −50).</span>}</div>
        <UnitPick units={units} name="unitId" label="Unidade" value={unitId} onChange={setUnit} id="mv-unit" />
      </div>
      {kind === "entrada" && <Field name="unitCost" label="Custo unitário (opcional)" inputMode="decimal" help="Entra no custo médio. Compra com nota: use Compras › Importar XML." />}
      <Field name="reason" label="Motivo" required placeholder={kind === "entrada" ? "ex.: rolo que já estava aqui, sem nota" : kind === "saida" ? "ex.: brinde, perda" : "ex.: diferença na pesagem"} />
      <details><summary className="small" style={{ cursor: "pointer", fontWeight: 800 }}>Mais detalhes (origem)</summary>
        <div className="grid grid-2" style={{ gap: 12, marginTop: 10 }}>
          <Field name="refType" label="Origem (opcional)" placeholder="compra, pedido…" />
          <Field name="refId" label="Nº da origem" />
        </div></details>
      {it && <Happen lines={[<>{it.name} em {units.find((u) => u.id === unitId)?.name}: <b>{q(now, it.unit)}</b> → <b>{q(after, it.unit)}</b>.</>]}
        warn={[after < 0 ? <>Não dá para ficar negativo: só há {q(now, it.unit)} nesta unidade.</> : null]} />}
      <div><Submit>Registrar</Submit></div>
    </ActionForm>
  );
}

/** Transferir entre unidades: de → para, quantidade em destaque e os dois saldos depois. */
export function TransferDialog({ items, units, bal, itemId }: { items: It[]; units: Un[]; bal: Bal; itemId?: string }) {
  return (
    <Modal trigger="Transferir" triggerClass="btn btn-ghost" title="Transferir entre unidades" size="md">
      {() => <TransferForm items={items} units={units} bal={bal} itemId={itemId} />}
    </Modal>
  );
}

function TransferForm({ items, units, bal, itemId: start }: Parameters<typeof TransferDialog>[0]) {
  const [itemId, setItem] = useState(start ?? "");
  const [from, setFrom] = useState(units[0]?.id ?? "");
  const [to, setTo] = useState(units[1]?.id ?? units[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const it = items.find((i) => i.id === itemId);
  const a = num(bal[`${itemId}|${from}`] ?? "0"), b = num(bal[`${itemId}|${to}`] ?? "0"), x = Math.abs(num(qty));
  const nm = (id: string) => units.find((u) => u.id === id)?.name ?? "";
  return (
    <ActionForm action={transferAction} resetOnOk onOk={() => setQty("")}>
      <ItemPick items={items} value={itemId} onChange={setItem} id="tr-item" />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <UnitPick units={units} name="fromUnitId" label="De" value={from} onChange={setFrom} id="tr-from" />
        <UnitPick units={units} name="toUnitId" label="Para" value={to} onChange={setTo} id="tr-to" />
      </div>
      <div className="field"><label htmlFor="tr-qty">Quantidade{it ? ` (${it.unit})` : ""}</label>
        <input id="tr-qty" name="qty" className="big-money" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required /></div>
      <Field name="reason" label="Motivo" required placeholder="ex.: levar para a feira" />
      {it && <Happen lines={[<>{nm(from)}: {q(a, it.unit)} → <b>{q(a - x, it.unit)}</b></>, <>{nm(to)}: {q(b, it.unit)} → <b>{q(b + x, it.unit)}</b></>]}
        warn={[from === to ? <>Escolha unidades diferentes.</> : null, x > a ? <>Só há {q(a, it.unit)} em {nm(from)}.</> : null]} />}
      <div><Submit>Transferir</Submit></div>
    </ActionForm>
  );
}

/** Contar um item: a quantidade contada em destaque e a diferença que vai ser lançada. */
export function CountDialog({ items, units, bal, itemId }: { items: It[]; units: Un[]; bal: Bal; itemId?: string }) {
  return (
    <Modal trigger="Contar um item" triggerClass="btn btn-ghost" title="Inventário de um item" size="md">
      {() => <CountForm items={items} units={units} bal={bal} itemId={itemId} />}
    </Modal>
  );
}

function CountForm({ items, units, bal, itemId: start }: Parameters<typeof CountDialog>[0]) {
  const [itemId, setItem] = useState(start ?? "");
  const [unitId, setUnit] = useState(units[0]?.id ?? "");
  const [counted, setCounted] = useState("");
  const it = items.find((i) => i.id === itemId);
  const now = num(bal[`${itemId}|${unitId}`] ?? "0"), c = num(counted), diff = c - now;
  return (
    <ActionForm action={countAction} resetOnOk onOk={() => setCounted("")}>
      <ItemPick items={items} value={itemId} onChange={setItem} id="ct-item" />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <div className="field"><label htmlFor="ct-qty">Quantidade contada{it ? ` (${it.unit})` : ""}</label>
          <input id="ct-qty" name="counted" className="big-money" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} required />
          <span className="help">Filamento: pese o rolo e desconte o carretel.</span></div>
        <UnitPick units={units} name="unitId" label="Unidade" value={unitId} onChange={setUnit} id="ct-unit" />
      </div>
      <Field name="reason" label="Observação" required placeholder="ex.: contagem de fim de mês" />
      {it && counted !== "" && <Happen lines={[diff === 0 ? <>Confere com o sistema ({q(now, it.unit)}): nada a ajustar.</>
        : <>O sistema tem {q(now, it.unit)}; você contou {q(c, it.unit)}. Entra um ajuste de <b>{diff > 0 ? "+" : "−"}{q(Math.abs(diff), it.unit)}</b>.</>]} />}
      <div><Submit>Registrar contagem</Submit></div>
    </ActionForm>
  );
}
