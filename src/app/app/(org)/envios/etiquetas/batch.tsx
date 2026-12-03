"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { buyBatchAction, quoteBatchAction } from "@/app/actions/labels";
import { LabelDialog } from "../labels";

type Row = { id: string; number: number; customerName: string; customerPhone: string | null; place: string; packs: number;
  box: { name: string; width: number; length: number; height: number; weightG: number } | null; problem: string | null };
type Quote = { id: number; carrier: string; service: string; price: number; days: number | null; error: string | null };
type QRes = Record<string, { quotes: Quote[]; error: string | null; pkg: { width: number | string; length: number | string; height: number | string; weightG: number | string; box?: string } | null }>;
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pn = (n: number) => `P${String(n).padStart(5, "0")}`;

export function BatchLabels({ rows, disabled }: { rows: Row[]; disabled: boolean }) {
  const ready = rows.filter((r) => !r.problem);
  const [sel, setSel] = useState<Set<string>>(new Set(ready.map((r) => r.id)));
  const [q, setQ] = useState<QRes | null>(null);
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [balance, setBalance] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: string[]; failed: { orderId: string; reason: string }[]; url: string | null; printError: string | null } | null>(null);
  const [pending, start] = useTransition();

  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };
  const chosen = useMemo(() => [...sel].map((id) => ({ id, quote: q?.[id]?.quotes.find((x) => x.id === choice[id]) })).filter((x) => x.quote), [sel, q, choice]);
  const total = chosen.reduce((a, x) => a + (x.quote?.price ?? 0), 0);

  const quote = () => start(async () => {
    setErr(null); setResult(null);
    const r = await quoteBatchAction([...sel]);
    if (!r.ok) { setErr(r.error); return; }
    setQ(r.data.quotes as QRes); setBalance(r.data.balance);
    const c: Record<string, number> = {};
    for (const [id, v] of Object.entries(r.data.quotes)) { const best = v.quotes.find((x) => !x.error); if (best) c[id] = best.id; }
    setChoice(c);
  });
  const buy = () => {
    if (!window.confirm(`Comprar ${chosen.length} etiqueta(s) por ${brl(total)} com o saldo do Melhor Envio?`)) return;
    start(async () => {
      setErr(null);
      const items = chosen.map(({ id, quote }) => ({ orderId: id, serviceId: quote!.id, carrier: quote!.carrier, service: quote!.service, price: quote!.price, pkg: q![id].pkg! }));
      const r = await buyBatchAction(items);
      if (!r.ok) { setErr(r.error); return; }
      setResult(r.data);
    });
  };

  if (result) {
    const name = (id: string) => { const r = rows.find((x) => x.id === id); return r ? `${pn(r.number)} · ${r.customerName}` : id; };
    return (
      <section className="card">
        <div className="alert ok" role="status">{result.ok.length} etiqueta(s) comprada(s).</div>
        {result.failed.length > 0 && <ul className="small" style={{ marginTop: 8 }}>{result.failed.map((f) => <li key={f.orderId}><b>{name(f.orderId)}</b>: {f.reason}</li>)}</ul>}
        {result.printError && <p className="warn-text small">{result.printError}</p>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          {result.url && <a className="btn btn-primary" href={result.url} target="_blank" rel="noopener noreferrer">Imprimir as {result.ok.length} etiqueta(s)</a>}
          <Link className="btn btn-ghost" href="/app/envios">Voltar para Envios</Link>
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>Depois de postar, o ERP marca os pedidos como enviados sozinho quando o Melhor Envio registrar a postagem (ou use “Marcar como enviados” em Envios).</p>
      </section>
    );
  }

  return (
    <section className="card">
      {err && <div className="alert error" role="alert">{err}</div>}
      <div className="table-wrap"><table>
        <thead><tr><th><span className="sr-only">Marcar</span></th><th>Pedido</th><th>Destino</th><th>Embalagem</th><th>Serviço</th><th className="num">Valor</th></tr></thead>
        <tbody>{rows.map((r) => {
          const qr = q?.[r.id];
          return (
            <tr key={r.id}>
              <td><input type="checkbox" checked={sel.has(r.id)} disabled={!!r.problem || pending} onChange={() => toggle(r.id)} aria-label={`Incluir ${pn(r.number)}`} /></td>
              <td><Link href={`/app/pedidos/${r.id}`}><b>{pn(r.number)}</b></Link> · {r.customerName}</td>
              <td>{r.place || "—"}</td>
              <td className="small">{r.box ? `${r.box.name} · ${r.packs} pct` : "—"}</td>
              <td>{r.problem ? <><span className="badge warn">{r.problem}</span> <LabelDialog orderId={r.id} label="Corrigir e gerar" /></>
                : qr?.error ? <span className="badge warn">{qr.error}</span>
                : qr ? (
                  <select value={choice[r.id] ?? ""} onChange={(e) => setChoice({ ...choice, [r.id]: Number(e.target.value) })} aria-label={`Serviço de ${pn(r.number)}`}>
                    {qr.quotes.filter((x) => !x.error).map((x) => <option key={x.id} value={x.id}>{x.carrier} · {x.service} · {brl(x.price)}{x.days ? ` · ${x.days} d` : ""}</option>)}
                  </select>)
                : <span className="muted small">{sel.has(r.id) ? "cote para ver" : "—"}</span>}</td>
              <td className="num money">{qr && choice[r.id] ? brl(qr.quotes.find((x) => x.id === choice[r.id])?.price ?? 0) : "—"}</td>
            </tr>);
        })}</tbody>
      </table></div>
      <div className="row" style={{ gap: 10, marginTop: 12, alignItems: "center" }}>
        <button type="button" className={`btn ${q ? "btn-ghost" : "btn-primary"}`} disabled={disabled || pending || sel.size === 0} onClick={quote}>
          {pending && !q ? "Cotando…" : q ? "Cotar de novo" : `Cotar ${sel.size} pedido(s)`}</button>
        {q && chosen.length > 0 && <>
          <button type="button" className="btn btn-primary" disabled={pending || (balance !== null && balance < total)} onClick={buy}>
            {pending ? "Comprando…" : `Comprar ${chosen.length} etiqueta(s) · ${brl(total)}`}</button>
          {balance !== null && <span className={`small ${balance < total ? "warn-text" : "muted"}`}>Saldo no Melhor Envio: {brl(balance)}{balance < total ? " · insuficiente: recarregue a carteira" : ""}</span>}
        </>}
      </div>
    </section>
  );
}
