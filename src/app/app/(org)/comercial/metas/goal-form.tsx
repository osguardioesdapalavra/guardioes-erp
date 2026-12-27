"use client";

import { useState } from "react";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { Happen } from "@/app/ui/happen";
import type { FormState } from "@/server/web/form";

type Opt = { value: string; label: string };
const METRICS: Opt[] = [
  { value: "pacotes", label: "Pacotes vendidos" }, { value: "faturamento", label: "Faturamento (R$)" }, { value: "pedidos", label: "Pedidos" },
  { value: "clientes_ativos", label: "Clientes que compraram" }, { value: "clientes_novos", label: "Clientes novos" }, { value: "ticket_medio", label: "Ticket médio (R$)" },
  { value: "carteira_ativa", label: "Lojistas ativos (compraram em 60 dias)" },
];
const SCOPES: Opt[] = [
  { value: "empresa", label: "Empresa toda" }, { value: "vendedor", label: "Um vendedor" }, { value: "canal", label: "Um canal" },
  { value: "cliente", label: "Um ponto de venda / cliente" }, { value: "segmento", label: "Um segmento" }, { value: "tipo", label: "Um tipo de cliente" },
];

export function GoalForm({ action, initial, sellers, channels, customers, segments, month }: {
  action: (s: FormState, f: FormData) => Promise<FormState>; month: string;
  initial: { id?: string; metric: string; scope: string; scopeRef: string; target: string; fromMonth: string; toMonth: string; onDashboard: boolean; notes: string };
  sellers: Opt[]; channels: Opt[]; customers: Opt[]; segments: string[];
}) {
  const [metric, setMetric] = useState(initial.metric);
  const [scope, setScope] = useState(initial.scope);
  const [target, setTarget] = useState(initial.target);
  const [from, setFrom] = useState(initial.fromMonth || month);
  const [to, setTo] = useState(initial.toMonth);
  const money = metric === "faturamento" || metric === "ticket_medio";
  const refs: Record<string, Opt[]> = { vendedor: sellers, canal: channels, cliente: customers, segmento: segments.map((s) => ({ value: s, label: s })),
    tipo: [{ value: "lojista", label: "Lojistas" }, { value: "consumidor", label: "Consumidor final (site, Mercado Livre, redes, Embaixadores)" }] };
  const pid = initial.id ?? "nova";
  return (
    <ActionForm action={action}>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid grid-2">
        <div className="field"><label htmlFor={`gm-${pid}`}>O que medir</label>
          <select id={`gm-${pid}`} name="metric" value={metric} onChange={(e) => setMetric(e.target.value)}>{METRICS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
        <div className="field"><label htmlFor={`gs-${pid}`}>De quem</label>
          <select id={`gs-${pid}`} name="scope" value={scope} onChange={(e) => setScope(e.target.value)}>{SCOPES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
      </div>
      {scope !== "empresa" && (
        <div className="field"><label htmlFor={`gr-${pid}`}>{({ vendedor: "Vendedor", canal: "Canal", cliente: "Ponto de venda / cliente", segmento: "Segmento", tipo: "Tipo de cliente" } as Record<string, string>)[scope]}</label>
          <select id={`gr-${pid}`} name={`ref_${scope}`} defaultValue={initial.scope === scope ? initial.scopeRef : ""}>
            <option value="">Escolha…</option>{refs[scope].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          {refs[scope].length === 0 && <span className="help">Nada cadastrado ainda{scope === "vendedor" ? ": cadastre em Comercial › Vendedores" : ""}.</span>}</div>
      )}
      <div className="field"><label htmlFor={`gt-${pid}`}>{money ? "Meta por mês (R$)" : "Meta por mês"}</label>
        <input id={`gt-${pid}`} name="target" className="big-money" required inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)}
          placeholder={money ? "25.000,00" : metric === "pacotes" ? "600" : "50"} /></div>
      <div className="grid grid-2">
        <Field name="fromMonth" label="A partir de" type="month" required value={from} onChange={(e) => setFrom(e.target.value)} />
        <Field name="toMonth" label="Até (opcional)" type="month" value={to} onChange={(e) => setTo(e.target.value)} help="Vazio = todo mês, até você mudar." />
      </div>
      {scope === "empresa" && <label className="check"><input type="checkbox" name="onDashboard" defaultChecked={initial.onDashboard} /> Mostrar no topo do Painel</label>}
      <Field name="notes" label="Observação" defaultValue={initial.notes} />
      {target && <Happen lines={[<>Meta de <b>{money ? `R$ ${target}` : target} {METRICS.find((m) => m.value === metric)?.label.toLowerCase()}</b> por mês,
        {scope === "empresa" ? " da empresa toda" : ` de ${SCOPES.find((x) => x.value === scope)?.label.toLowerCase()}`}, de {from.split("-").reverse().join("/")} {to ? `até ${to.split("-").reverse().join("/")}` : "em diante"}.</>]} />}
      {initial.id && <p className="muted small">Mudou o valor de uma meta que já valia antes? Os meses passados ficam com a meta antiga; a nova vale a partir deste mês.</p>}
      <div><Submit>{initial.id ? "Salvar meta" : "Criar meta"}</Submit></div>
    </ActionForm>
  );
}
