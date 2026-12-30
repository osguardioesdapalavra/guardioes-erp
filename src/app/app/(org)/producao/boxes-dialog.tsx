"use client";

import { useState } from "react";
import { ActionForm, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { planBoxes } from "@/server/modules/production/box-rule";
import type { FormState } from "@/server/web/form";

type Act = (s: FormState, f: FormData) => Promise<FormState>;
type Ord = { id: string; number: number; name: string; packs: number };
const RAR = { comum: "Comuns", incomum: "Incomuns", raro: "Raros", mitico: "Mítico" } as const;

/** Montar caixas de 15: as próximas caixas da contagem global, com o que vai em cada uma. */
export function BoxesDialog({ action, next, orders }: { action: Act; next: number; orders: Ord[] }) {
  return (
    <Modal trigger="Montar caixas" triggerClass="btn btn-ghost btn-sm" title="Montar caixas de 15" size="md">
      {() => <BoxesForm action={action} next={next} orders={orders} />}
    </Modal>
  );
}

function BoxesForm({ action, next, orders }: { action: Act; next: number; orders: Ord[] }) {
  const [orderId, setOrderId] = useState("");
  const [count, setCount] = useState("1");
  const n = Math.max(0, Math.min(500, Math.floor(Number(count) || 0)));
  const p = n > 0 ? planBoxes(next, n) : null;
  const pick = (id: string) => {
    setOrderId(id);
    const o = orders.find((x) => x.id === id);
    if (o && o.packs > 0) setCount(String(Math.ceil(o.packs / 15)));
  };
  return (
    <ActionForm action={action}>
      <div className="grid grid-2">
        <div className="field"><label htmlFor="bx-order">Para qual pedido (opcional)</label>
          <select id="bx-order" name="orderId" value={orderId} onChange={(e) => pick(e.target.value)}>
            <option value="">Sem pedido (montar para o estoque)</option>
            {orders.map((o) => <option key={o.id} value={o.id}>P{String(o.number).padStart(5, "0")} · {o.name} ({o.packs} pacotes)</option>)}
          </select></div>
        <div className="field"><label htmlFor="bx-count">Quantas caixas</label>
          <input id="bx-count" name="count" inputMode="numeric" className="big-money" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 3))} />
          <span className="help">{n > 0 ? `Caixas nº ${next} a ${next + n - 1} · ${n * 15} pacotes` : "Informe quantas."}</span></div>
      </div>
      {p && (
        <div className="happen" style={{ marginTop: 4 }}>
          <b>Vai acontecer</b>
          <p className="small" style={{ margin: "4px 0 8px" }}>
            {p.kinds.padrao} Padrão{p.kinds.mitica ? ` · ${p.kinds.mitica} Mítica(s) (nº ${p.boxes.filter((b) => b.kind === "mitica").map((b) => b.no).join(", ")})` : ""}
            {p.kinds.reluzente ? ` · ${p.kinds.reluzente} Reluzente(s) (nº ${p.boxes.filter((b) => b.kind === "reluzente").map((b) => b.no).join(", ")})` : ""}.
            Separe estes pacotes antes de montar:</p>
          <div className="box-totals">
            {(Object.keys(RAR) as (keyof typeof RAR)[]).map((r) => {
              const rows = p.totals.filter((t) => t.rarity === r);
              if (!rows.length) return null;
              return (
                <div key={r}><span className="label-like">{RAR[r]}</span>
                  <ul>{rows.map((t) => <li key={t.name}><span>{t.name}</span><b>{t.qty}</b></li>)}</ul></div>
              );
            })}
          </div>
          <p className="muted small" style={{ margin: "8px 0 0" }}>Ao confirmar, abre a folha caixa por caixa para imprimir e conferir. A próxima montagem continua do nº {next + n}.</p>
        </div>
      )}
      <input type="hidden" name="notes" value="" />
      <div style={{ marginTop: 10 }}><Submit>Montar {n || ""} caixa{n === 1 ? "" : "s"}</Submit></div>
    </ActionForm>
  );
}
