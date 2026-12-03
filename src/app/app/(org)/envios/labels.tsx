"use client";

import { useEffect, useState, useTransition } from "react";
import { buyLabelAction, cancelLabelAction, labelDraftAction, printLabelsAction, quoteLabelAction, syncLabelsAction } from "@/app/actions/labels";
import { Modal } from "@/app/ui/modal";

type Draft = Extract<Awaited<ReturnType<typeof labelDraftAction>>, { ok: true }>["data"];
type Quote = { id: number; carrier: string; service: string; price: number; days: number | null; error: string | null };
const brl = (v: number | string) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];

/** Abre a etiqueta de um pedido: confere destinatário e embalagem → cota → você escolhe → compra e imprime. */
export function LabelDialog({ orderId, label, triggerClass = "btn btn-ghost btn-sm" }: { orderId: string; label: string; triggerClass?: string }) {
  return (
    <Modal trigger={label} triggerClass={triggerClass} title="Etiqueta de envio" size="md">
      {(close) => <LabelFlow orderId={orderId} onClose={close} />}
    </Modal>
  );
}

function LabelFlow({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [done, setDone] = useState<{ url: string | null; tracking: string | null; note: string | null } | null>(null);
  const [pending, start] = useTransition();
  const [form, setForm] = useState<Record<string, string>>({});
  const [boxName, setBoxName] = useState<string>("");

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    labelDraftAction(orderId).then((r) => {
      if (!alive) return;
      if (!r.ok) { setError(r.error); return; }
      const d = r.data;
      const a = d.order.address ?? {};
      const b = d.suggested ?? d.boxes[d.boxes.length - 1];
      setBoxName(d.suggested?.name ?? "manual");
      setForm({ customerName: d.order.customerName ?? "", customerDoc: d.order.customerDoc ?? "", customerPhone: d.order.customerPhone ?? "",
        cep: a.cep ?? "", logradouro: a.logradouro ?? "", numero: a.numero ?? "", complemento: a.complemento ?? "", bairro: a.bairro ?? "",
        cidade: a.cidade ?? "", uf: a.uf ?? "", width: String(b?.width ?? ""), length: String(b?.length ?? ""), height: String(b?.height ?? ""), weightG: String(b?.weightG ?? "") });
      setDraft(d);
    });
    return () => { alive = false; };
  }, [orderId, reload]);
  if (error && !draft) return <div className="alert error" role="alert">{error}</div>;
  if (!draft) return <p className="muted">Carregando…</p>;

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm({ ...form, [k]: e.target.value }); setQuotes(null);
    if (["width", "length", "height", "weightG"].includes(k)) setBoxName("manual");
  };
  const pickBox = (name: string) => {
    setBoxName(name); setQuotes(null);
    const b = draft.boxes.find((x) => x.name === name);
    if (b) setForm({ ...form, width: String(b.width), length: String(b.length), height: String(b.height), weightG: String(b.weightG) });
  };
  const pkg = { width: form.width, length: form.length, height: form.height, weightG: form.weightG, box: boxName === "manual" ? "manual" : boxName };
  // função (não componente): um componente criado no render remontaria o campo a cada tecla e perderia o foco
  const F = ({ k, label, w, ...rest }: { k: string; label: string; w?: number } & React.InputHTMLAttributes<HTMLInputElement>) => (
    <div key={k} className="field" style={w ? { maxWidth: w } : undefined}><label htmlFor={`lb-${orderId}-${k}`}>{label}</label>
      <input id={`lb-${orderId}-${k}`} value={form[k] ?? ""} onChange={set(k)} aria-invalid={!!fields[k]} {...rest} />
      {fields[k] && <span className="err">{fields[k]}</span>}</div>
  );

  if (done) return (
    <div>
      <div className="alert ok" role="status">Etiqueta comprada{done.tracking ? ` · rastreio ${done.tracking}` : ""}.</div>
      {done.note && <p className="warn-text small">{done.note}</p>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        {done.url && <a className="btn btn-primary" href={done.url} target="_blank" rel="noopener noreferrer">Imprimir etiqueta</a>}
        <button type="button" className="btn btn-ghost" onClick={onClose}>Fechar</button>
      </div>
    </div>
  );

  if (draft.active) return (
    <div>
      <p><b>{draft.active.carrier} · {draft.active.service}</b> · {brl(draft.active.price)}{draft.active.tracking ? <> · rastreio <span className="mono">{draft.active.tracking}</span></> : ""}</p>
      {error && <div className="alert error" role="alert">{error}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
          const r = await printLabelsAction([orderId]);
          if (!r.ok) { setError(r.error); return; }
          window.open(r.data.url, "_blank", "noopener");
        })}>{pending ? "Abrindo…" : "Imprimir etiqueta"}</button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => {
          const reason = window.prompt("Motivo do cancelamento (o valor volta para a carteira do Melhor Envio):");
          if (!reason) return;
          start(async () => {
            const r = await cancelLabelAction(orderId, reason);
            if (!r.ok) { setError(r.error); return; }
            setDraft(null); setError(null); setReload((n) => n + 1);
          });
        }}>Cancelar etiqueta</button>
      </div>
    </div>
  );

  const quote = () => start(async () => {
    setError(null); setFields({}); setChosen(null);
    const { width, length, height, weightG, ...recipient } = form;
    const r = await quoteLabelAction({ orderId, recipient: recipient as never, pkg: { width, length, height, weightG, box: pkg.box } });
    if (!r.ok) { setError(r.error); setFields(Object.fromEntries(Object.entries(r.fields ?? {}).map(([k, v]) => [k.split(".").pop() ?? k, v]))); return; }
    setQuotes(r.data);
    setChosen(r.data.find((q) => !q.error)?.id ?? null);
  });
  const buy = () => {
    const q = quotes?.find((x) => x.id === chosen);
    if (!q) return;
    if (!window.confirm(`Comprar ${q.carrier} ${q.service} por ${brl(q.price)} com o saldo do Melhor Envio?`)) return;
    start(async () => {
      setError(null);
      const r = await buyLabelAction({ orderId, serviceId: q.id, carrier: q.carrier, service: q.service, price: q.price, pkg });
      if (!r.ok) { setError(r.error); return; }
      const note = r.data.generateError ? `Paga, mas o Melhor Envio ainda não gerou: ${r.data.generateError}. Use "Imprimir" de novo em alguns minutos.`
        : r.data.printError ? `Paga e gerada; o link de impressão falhou (${r.data.printError}). Use "Imprimir" de novo.` : null;
      setDone({ url: r.data.url, tracking: r.data.tracking, note });
    });
  };

  return (
    <div>
      {!draft.senderOk && <div className="alert warn" role="alert">Complete o remetente em Configurações › Expedição antes de cotar.</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      <h3 className="small muted" style={{ margin: "4px 0" }}>Quem recebe <span className="muted">(o que você corrigir aqui fica no pedido)</span></h3>
      <div className="grid grid-3">
        {F({ k: "customerName", label: "Nome", autoComplete: "off" })}
        {F({ k: "customerDoc", label: "CPF", inputMode: "numeric", placeholder: "só números" })}
        {F({ k: "customerPhone", label: "Telefone", inputMode: "tel" })}
      </div>
      <div className="grid grid-3">
        {F({ k: "cep", label: "CEP", inputMode: "numeric" })}
        {F({ k: "logradouro", label: "Rua" })}
        {F({ k: "numero", label: "Número" })}
      </div>
      <div className="grid grid-4">
        {F({ k: "complemento", label: "Complemento" })}
        {F({ k: "bairro", label: "Bairro" })}
        {F({ k: "cidade", label: "Cidade" })}
        <div className="field"><label htmlFor={`lb-${orderId}-uf`}>UF</label>
          <select id={`lb-${orderId}-uf`} value={form.uf} onChange={set("uf")}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
          {fields.uf && <span className="err">{fields.uf}</span>}</div>
      </div>

      <h3 className="small muted" style={{ margin: "10px 0 4px" }}>Pacote · {draft.packs} pacote(s) no pedido</h3>
      <div className="field"><label htmlFor={`lb-${orderId}-box`}>Embalagem</label>
        <select id={`lb-${orderId}-box`} value={boxName} onChange={(e) => pickBox(e.target.value)}>
          {draft.boxes.map((b) => <option key={b.name} value={b.name}>{b.name} · {b.length}×{b.width}×{b.height} cm · {b.weightG} g</option>)}
          <option value="manual">Manual (caixa especial, ex.: fundadores)</option>
        </select></div>
      <div className="grid grid-4">
        {F({ k: "length", label: "Comprimento (cm)", inputMode: "decimal" })}
        {F({ k: "width", label: "Largura (cm)", inputMode: "decimal" })}
        {F({ k: "height", label: "Altura (cm)", inputMode: "decimal" })}
        {F({ k: "weightG", label: "Peso total (g)", inputMode: "numeric" })}
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>Seguro mínimo e declaração de conteúdo com os itens do pedido.</p>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-primary" disabled={pending || !draft.senderOk} onClick={quote}>{pending && !quotes ? "Cotando…" : quotes ? "Cotar de novo" : "Cotar frete"}</button>
      </div>

      {quotes && (
        <fieldset className="quotes" style={{ border: 0, padding: 0, margin: "14px 0 0" }}>
          <legend className="small muted" style={{ marginBottom: 6 }}>Escolha o serviço</legend>
          {quotes.length === 0 && <p className="muted">Nenhum serviço disponível para esse CEP e pacote.</p>}
          {quotes.map((q) => (
            <label key={q.id} className={`quote ${q.error ? "off" : ""} ${chosen === q.id ? "on" : ""}`}>
              <input type="radio" name={`svc-${orderId}`} value={q.id} disabled={!!q.error} checked={chosen === q.id} onChange={() => setChosen(q.id)} />
              <span><b>{q.carrier} · {q.service}</b><span className="sub">{q.error ? q.error : q.days ? `${q.days} dia(s) úteis` : ""}</span></span>
              <span className="money">{q.error ? "—" : brl(q.price)}</span>
            </label>))}
          {quotes.some((q) => !q.error) && (
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <button type="button" className="btn btn-primary" disabled={pending || chosen === null} onClick={buy}>{pending ? "Comprando…" : "Comprar e gerar etiqueta"}</button>
              <span className="muted small">Paga com o saldo da carteira do Melhor Envio.</span>
            </div>)}
        </fieldset>
      )}
      {draft.history.some((h) => h.status === "cancelada") && (
        <p className="muted small" style={{ marginTop: 12 }}>Canceladas: {draft.history.filter((h) => h.status === "cancelada").map((h) => `${h.service} ${brl(h.price)}`).join(" · ")}</p>)}
    </div>
  );
}

/** Imprime num link só as etiquetas de vários pedidos (Envios › Separados). */
export function PrintLabelsButton({ orderIds }: { orderIds: string[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="row" style={{ gap: 8 }}>
      <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => start(async () => {
        setError(null);
        const r = await printLabelsAction(orderIds);
        if (!r.ok) { setError(r.error); return; }
        window.open(r.data.url, "_blank", "noopener");
      })}>{pending ? "Abrindo…" : `Imprimir etiquetas (${orderIds.length})`}</button>
      {error && <span className="warn-text small" role="alert">{error}</span>}
    </span>
  );
}

/** Consulta os rastreios no Melhor Envio ao abrir a tela e anda com os pedidos (postado → enviado, entregue → entregue). */
export function TrackingSync({ hasLabels }: { hasLabels: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sync = (force: boolean) => start(async () => {
    const r = await syncLabelsAction(force);
    if (!r.ok) { setMsg(r.error); return; }
    const d = r.data;
    const parts = [
      d.shipped.length ? `${d.shipped.length} pedido(s) postado(s) marcados como enviados` : "",
      d.delivered.length ? `${d.delivered.length} entregue(s)` : "",
      ...d.notes,
    ].filter(Boolean);
    setMsg(parts.length ? parts.join(" · ") : force ? `Rastreios conferidos (${d.checked}).` : null);
  });
  useEffect(() => { if (hasLabels) sync(false); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!hasLabels) return null;
  return (
    <span className="row" style={{ gap: 8 }}>
      <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => sync(true)}>{pending ? "Conferindo rastreios…" : "Atualizar rastreios"}</button>
      {msg && <span className="small muted" role="status">{msg}</span>}
    </span>
  );
}
