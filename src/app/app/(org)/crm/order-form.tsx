"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { createVendorOrderAction, previewVendorOrderAction } from "@/app/actions/crm";
import { toast } from "@/app/ui/toast";

type C = { id: string; name: string; city: string | null; uf: string | null; hasTable: boolean };
type I = { id: string; sku: string; name: string; packs: number };
type Preview = { ok: true; subtotal: string; packs: number | null; perPack: string | null; table: string | null } | { ok: false; error: string } | null;

const brl = (v: string) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Tirar pedido no celular: escolhe o cliente da carteira, as quantidades e manda.
 * O preço vem da tabela do cliente (o vendedor não digita preço) e o pedido chega ao escritório como rascunho para confirmar.
 */
export function VendorOrderForm({ customers, items, initialCustomer }: { customers: C[]; items: I[]; initialCustomer?: string }) {
  const router = useRouter();
  const [customerId, setCustomer] = useState(customers.some((c) => c.id === initialCustomer) ? initialCustomer! : "");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const lines = useMemo(() => Object.entries(qty).filter(([, q]) => q > 0).map(([itemId, q]) => ({ itemId, qty: q })), [qty]);
  const customer = customers.find((c) => c.id === customerId);
  const key = JSON.stringify([customerId, lines]);

  const canPreview = !!customerId && lines.length > 0 && !!customer?.hasTable;
  const [shown, setShown] = useState<{ key: string; r: Preview }>({ key: "", r: null });
  const preview2 = canPreview && shown.key === key ? shown.r : null;
  useEffect(() => {
    if (!canPreview) return;
    let alive = true;
    const t = setTimeout(async () => {
      const r = await previewVendorOrderAction({ customerId, lines });
      if (alive) setShown({ key, r });
    }, 350);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const step = (id: string, d: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(10000, (q[id] ?? 0) + d)) }));
  const send = () => {
    setError(null);
    if (!customerId) { setError("Escolha o cliente."); return; }
    if (!lines.length) { setError("Coloque pelo menos um produto."); return; }
    start(async () => {
      const r = await createVendorOrderAction({ customerId, lines, notes });
      if (!r.ok) { setError(r.error); return; }
      toast(r.message);
      setQty({}); setNotes("");
      router.refresh();
    });
  };

  if (!customers.length) return <div className="empty"><h3>Nenhum cliente na sua carteira ainda</h3><p className="muted">Cadastre lojas em Prospecção ou peça ao escritório para passar clientes para você.</p></div>;
  return (
    <div className="form vendor-order" aria-label="Tirar pedido">
      <div className="field">
        <label htmlFor="vo-customer">Cliente</label>
        <select id="vo-customer" name="customerId" value={customerId} onChange={(e) => setCustomer(e.target.value)} required>
          <option value="">Escolha o cliente…</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.city ? ` · ${c.city}${c.uf ? `-${c.uf}` : ""}` : ""}</option>)}
        </select>
      </div>
      {customer && !customer.hasTable && <p className="alert warn" role="alert">Este cliente ainda não tem tabela de preço. Peça ao escritório para definir antes do pedido.</p>}
      <ul className="vo-items">
        {items.map((i) => (
          <li key={i.id} className={qty[i.id] ? "on" : ""}>
            <div><b>{i.name}</b><small className="muted">{i.sku}{i.packs > 1 ? ` · ${i.packs} pacotinhos` : ""}</small></div>
            <div className="vo-qty">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(i.id, -1)} aria-label={`Menos ${i.name}`}>−</button>
              <input inputMode="numeric" aria-label={`Quantidade de ${i.name}`} value={qty[i.id] ?? ""} placeholder="0"
                onChange={(e) => setQty((q) => ({ ...q, [i.id]: Math.min(10000, Number(e.target.value.replace(/\D/g, "")) || 0) }))} />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(i.id, 1)} aria-label={`Mais ${i.name}`}>+</button>
            </div>
          </li>
        ))}
      </ul>
      <div className="field"><label htmlFor="vo-notes">Observação para o escritório (opcional)</label>
        <textarea id="vo-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: entregar na sexta; quer a caixa expositora nova" /></div>
      <div className="vo-total" aria-live="polite">{/* prévia da combinação atual (cliente + quantidades) */}
        {preview2?.ok ? <><b>{brl(preview2.subtotal)}</b><span className="muted small">
          {preview2.table ? `Tabela ${preview2.table}` : "Tabela do cliente"}{preview2.packs ? ` · ${preview2.packs} pacotinhos` : ""}{preview2.perPack ? ` · ${brl(preview2.perPack)} cada` : ""} · sem frete</span></>
          : preview2 && !preview2.ok ? <span className="alert error">{preview2.error}</span>
          : <span className="muted small">O total aparece aqui, pela tabela do cliente.</span>}
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div><button type="button" className="btn btn-primary" onClick={send} disabled={pending} aria-busy={pending}>{pending ? "Enviando…" : "Enviar pedido ao escritório"}</button></div>
      <p className="muted small">O escritório confere estoque, frete e prazo, e confirma. Você acompanha em Meus pedidos.</p>
    </div>
  );
}
