"use client";

import { useMemo, useState, useTransition } from "react";
import { archiveScenarioAction, saveScenarioAction } from "@/app/actions/pricing";
import { DEFAULT_ROUTE, ROUTE_PRESETS, SELLER_CHANNELS, packCost, routeMonthly, routePerPack, simplesRate, table, type Channel, type Route, type Scenario, type Tier } from "@/server/modules/pricing/calc";
import type { RealBase } from "@/server/modules/pricing/pricing";

type Saved = { id: string; name: string; isMain: boolean; data: Scenario };

const brl = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: d })}%`);
const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 10000) / 10000).replace(".", ",") : "");
const parse = (s: string) => {
  const t = s.replace(/[R$\s%]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const clone = (s: Scenario): Scenario => JSON.parse(JSON.stringify(s));

/** campo numérico que aceita vírgula ("8,08") e não briga com o que se digita */
function Num({ v, set, pre, suf, label, w = 84 }: { v: number; set: (n: number) => void; pre?: string; suf?: string; label: string; w?: number }) {
  const [s, setS] = useState("");
  const [focus, setFocus] = useState(false);
  return (
    <span className="num-in">
      {pre && <span className="affix">{pre}</span>}
      <input aria-label={label} inputMode="decimal" style={{ width: w }} value={focus ? s : fmt(v)}
        onFocus={(e) => { setS(fmt(v)); setFocus(true); requestAnimationFrame(() => e.target.select()); }} onBlur={() => setFocus(false)}
        onChange={(e) => { setS(e.target.value); const n = parse(e.target.value); if (n !== null) set(n); }} />
      {suf && <span className="affix">{suf}</span>}
    </span>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div className="sim-field"><div><div className="sim-label">{label}</div>{hint && <div className="sim-hint">{hint}</div>}</div>{children}</div>;
}

export function Simulator({ real, facts, scenarios, canManage }: { real: Scenario; facts: RealBase["facts"]; scenarios: Saved[]; canManage: boolean }) {
  const main = scenarios.find((s) => s.isMain);
  const [current, setCurrent] = useState<{ id: string | null; name: string }>(main ? { id: main.id, name: main.name } : { id: null, name: "" });
  const [s, setS] = useState<Scenario>(() => clone(main?.data ?? real));
  const [dirty, setDirty] = useState(false);
  const [offerKey, setOfferKey] = useState(() => (main?.data ?? real).offers[0]?.key ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saveAs, setSaveAs] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const edit = (f: (d: Scenario) => void) => { setS((prev) => { const d = clone(prev); f(d); return d; }); setDirty(true); setMsg(null); };
  const pc = useMemo(() => packCost(s.costs), [s.costs]);
  const cells = useMemo(() => table(s, offerKey), [s, offerKey]);
  const offer = s.offers.find((o) => o.key === offerKey) ?? s.offers[0];
  const rb = facts.rbt12 > 0 ? simplesRate(facts.rbt12) : null;

  const load = (id: string) => {
    if (dirty && !confirm("Descartar as mudanças que não foram salvas?")) return;
    const sc = scenarios.find((x) => x.id === id);
    const data = sc?.data ?? real;
    setS(clone(data)); setCurrent(sc ? { id: sc.id, name: sc.name } : { id: null, name: "" });
    setOfferKey(data.offers.find((o) => o.key === offerKey)?.key ?? data.offers[0]?.key ?? ""); setDirty(false); setMsg(null);
  };
  const save = (name: string, id: string | null, makeMain?: boolean) => start(async () => {
    const r = await saveScenarioAction({ id, name, data: s, main: makeMain });
    if (r.ok) { setCurrent({ id: r.id, name }); setDirty(false); setSaveAs(null); setMsg({ ok: true, text: `Cenário “${name}” salvo.` }); }
    else setMsg({ ok: false, text: r.error });
  });
  const remove = () => {
    if (!current.id || !confirm(`Excluir o cenário “${current.name}”? Os dados reais não mudam.`)) return;
    start(async () => {
      const r = await archiveScenarioAction(current.id!);
      if (r.ok) { setCurrent({ id: null, name: "" }); setS(clone(real)); setDirty(false); setMsg({ ok: true, text: "Cenário excluído." }); }
      else setMsg({ ok: false, text: r.error });
    });
  };

  const setCost = (k: keyof Scenario["costs"]) => (n: number) => edit((d) => { d.costs[k] = n; });
  const setRate = (k: keyof Scenario["rates"]) => (n: number) => edit((d) => { d.rates[k] = n; });
  const route: Route = s.route ?? DEFAULT_ROUTE;
  const setRoute = (k: keyof Route) => (n: number) => edit((d) => { d.route = { ...(d.route ?? DEFAULT_ROUTE), [k]: n }; });
  const routeOn = s.channels.some((c) => c.on && c.route);
  const setCh = (key: string, f: (c: Channel) => void) => edit((d) => { const c = d.channels.find((x) => x.key === key); if (c) f(c); });
  const setPrice = (ch: string, n: number) => edit((d) => { const o = d.offers.find((x) => x.key === offerKey); if (o) o.prices[ch] = n > 0 ? n : null; });

  // leitura automática do que a tabela está dizendo
  const insights: { tone: "bad" | "warn" | "good"; text: string }[] = [];
  for (const c of cells) {
    if (!c.current) continue;
    const p = c.current;
    if (p.profit < 0) insights.push({ tone: "bad", text: `${c.channel.label} · ${offer.label} a ${brl(p.price)}: prejuízo de ${brl(-p.profit)} por venda. Preço mínimo ${brl(c.min)}.` });
    else if (c.suggested !== null && p.price < c.suggested) insights.push({ tone: "warn", text: `${c.channel.label} · ${offer.label}: lucro de ${pct((p.profitPct ?? 0) * 100)}, abaixo da meta de ${pct(s.rates.profitPct)}. Para chegar lá: ${brl(c.suggestedCharm)}.` });
    else insights.push({ tone: "good", text: `${c.channel.label} · ${offer.label}: lucro de ${brl(p.profit)} (${pct((p.profitPct ?? 0) * 100)}) por venda.` });
  }
  if (facts.mlReal.multiUnit > 0 && s.channels.find((c) => c.key === "mercado_livre")?.on)
    insights.push({ tone: "warn", text: `No Mercado Livre, ${facts.mlReal.multiUnit} venda(s) foram de várias unidades do anúncio de 1 pacote: o envio é cobrado por unidade. Kit em anúncio próprio paga um envio só.` });

  const rows: { label: string; get: (r: NonNullable<(typeof cells)[number]["current"]>) => number; minus?: boolean; strong?: boolean; hideZero?: boolean }[] = [
    { label: "Você recebe", get: (r) => r.received, strong: true },
    { label: "Produção", get: (r) => r.production, minus: true },
    { label: "Embalagem de envio", get: (r) => r.packaging, minus: true, hideZero: true },
    { label: "Comissão e tarifa do canal", get: (r) => r.channelFee, minus: true, hideZero: true },
    { label: "Frete pago por você", get: (r) => r.channelShip, minus: true, hideZero: true },
    { label: "Rota comercial", get: (r) => r.route, minus: true, hideZero: true },
    { label: "Imposto (Simples)", get: (r) => r.tax, minus: true },
    { label: "Pagamento (cartão/Pix)", get: (r) => r.payment, minus: true, hideZero: true },
    { label: "Vendedor / Embaixador", get: (r) => r.seller, minus: true, hideZero: true },
    { label: "Anúncios", get: (r) => r.ads, minus: true, hideZero: true },
    { label: "Reservas (invisível + garantia)", get: (r) => r.reserves, minus: true },
    { label: "Outros (risco)", get: (r) => r.extra, minus: true, hideZero: true },
  ];
  const visibleRows = rows.filter((row) => !row.hideZero || cells.some((c) => c.current && Math.abs(row.get(c.current)) > 0.004));

  return (
    <div className="sim">
      <section className="card sim-bar" aria-label="Cenário">
        <label className="sim-label" htmlFor="sc">Cenário</label>
        <select id="sc" value={current.id ?? ""} onChange={(e) => load(e.target.value)}>
          <option value="">Dados reais do sistema</option>
          {scenarios.map((x) => <option key={x.id} value={x.id}>{x.name}{x.isMain ? " (padrão)" : ""}</option>)}
        </select>
        {dirty && <span className="badge warn">alterado, não salvo</span>}
        <span style={{ flex: 1 }} />
        {canManage && current.id && <button className="btn btn-sm" disabled={pending || !dirty} onClick={() => save(current.name, current.id)}>Salvar</button>}
        {canManage && (saveAs === null
          ? <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setSaveAs("")}>Salvar como novo…</button>
          : <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (saveAs.trim()) save(saveAs.trim(), null, scenarios.length === 0); }}>
              <input aria-label="Nome do cenário" autoFocus placeholder="ex.: Filamento a R$ 140" value={saveAs} maxLength={80} onChange={(e) => setSaveAs(e.target.value)} />
              <button className="btn btn-sm" disabled={pending || !saveAs.trim()}>Salvar</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSaveAs(null)}>Cancelar</button>
            </form>)}
        {canManage && current.id && !scenarios.find((x) => x.id === current.id)?.isMain &&
          <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => save(current.name, current.id, true)}>Abrir este por padrão</button>}
        {canManage && current.id && <button className="btn btn-ghost btn-sm danger" disabled={pending} onClick={remove}>Excluir</button>}
        {(current.id || dirty) && <button className="btn btn-ghost btn-sm" onClick={() => load("")}>Voltar aos dados reais</button>}
        {msg && <span role="status" className={`badge ${msg.ok ? "ok" : "danger"}`}>{msg.text}</span>}
      </section>

      <div className="sim-grid">
        <section className="card">
          <div className="card-head"><h2>1. Custo de um pacote</h2><b className="sim-total">{brl(pc.total)}</b></div>
          <Field label="Filamento" hint="preço do kg"><Num label="Filamento por kg" v={s.costs.filamentKg} set={setCost("filamentKg")} pre="R$" suf="/kg" /></Field>
          <Field label="Gramas por Guardião" hint="média das fichas, com suporte"><Num label="Gramas por Guardião" v={s.costs.gramsPerPiece} set={setCost("gramsPerPiece")} suf="g" /></Field>
          <Field label="Máquina por Guardião" hint="minutos de impressão"><Num label="Minutos por Guardião" v={s.costs.minutesPerPiece} set={setCost("minutesPerPiece")} suf="min" /></Field>
          <Field label="Desgaste da impressora" hint="valor ÷ vida útil + manutenção"><Num label="Desgaste por hora" v={s.costs.printerHour} set={setCost("printerHour")} pre="R$" suf="/h" /></Field>
          <Field label="Energia" hint={`consumo ${s.costs.printerWatts} W`}><Num label="Tarifa de energia" v={s.costs.kwh} set={setCost("kwh")} pre="R$" suf="/kWh" /></Field>
          <Field label="Falha de produção" hint={facts.realFail === null ? "mínimo de 10%" : `real: ${pct(facts.realFail)} · mínimo de 10%`}><Num label="Falha" v={s.costs.failPct} set={setCost("failPct")} suf="%" w={64} /></Field>
          <Field label="Pacotinho (sachê)"><Num label="Pacotinho" v={s.costs.sachet} set={setCost("sachet")} pre="R$" /></Field>
          <Field label="Ficha"><Num label="Ficha" v={s.costs.card} set={setCost("card")} pre="R$" /></Field>
          <Field label="Limpeza" hint="minutos por figura (tirar suporte)"><Num label="Minutos de limpeza" v={s.costs.cleanMinutes ?? 0} set={setCost("cleanMinutes")} suf="min" /></Field>
          <Field label="Embalagem" hint="minutos por pacote"><Num label="Minutos de embalagem" v={s.costs.packMinutes} set={setCost("packMinutes")} suf="min" /></Field>
          <Field label="Hora de mão de obra" hint={s.costs.hourValue === 0 ? "está em zero: limpar e embalar custam" : "salário + encargos ÷ horas"}><Num label="Valor da hora" v={s.costs.hourValue} set={setCost("hourValue")} pre="R$" suf="/h" /></Field>
          <Field label="Embalagem de envio" hint="caixa ou envelope, por pedido"><Num label="Embalagem de envio" v={s.costs.shipPack} set={setCost("shipPack")} pre="R$" /></Field>
          <div className="sim-break">
            <span>Filamento {brl(pc.filament)}</span><span>Máquina {brl(pc.machine + pc.energy)}</span><span>Falha {brl(pc.failure)}</span>
            <span>Sachê + ficha {brl(pc.sachet + pc.card)}</span>{pc.labor > 0 && <span>Mão de obra {brl(pc.labor)}</span>}
          </div>
          {facts.pack?.avgCost != null && <p className="muted small" style={{ margin: "6px 0 0" }}>Custo médio real do pacote no estoque: {brl(facts.pack.avgCost)}.</p>}
        </section>

        <section className="card">
          <div className="card-head"><h2>2. Sai do preço (%)</h2></div>
          <Field label="Imposto (Simples)" hint="Anexo II, faixa 3: 6,15% a 8,08%">
            <Num label="Imposto" v={s.rates.taxPct} set={setRate("taxPct")} suf="%" w={64} />
          </Field>
          <div className="sim-chips">
            <button type="button" className="pill-btn" onClick={() => setRate("taxPct")(8.08)}>Faixa 3 · 8,08%</button>
            {rb && <button type="button" className="pill-btn" onClick={() => setRate("taxPct")(rb.rate)}>Hoje · faixa {rb.faixa} · {pct(rb.rate, 2)}</button>}
          </div>
          <Field label="Comissão do vendedor" hint={`Venda direta, Revenda e Consignação${facts.sellerAvg !== null ? ` · média real ${pct(facts.sellerAvg)}` : " · nenhum vendedor cadastrado"}`}>
            <Num label="Comissão do vendedor" v={s.channels.find((c) => SELLER_CHANNELS.includes(c.key))?.sellerPct ?? 0}
              set={(n) => edit((d) => { for (const c of d.channels) if (SELLER_CHANNELS.includes(c.key)) c.sellerPct = n; })} suf="%" w={64} />
          </Field>
          <Field label="Comissão do Embaixador" hint={`site com cupom${facts.partnerAvg !== null ? ` · média real ${pct(facts.partnerAvg)}` : ""}`}>
            <Num label="Comissão do Embaixador" v={s.channels.find((c) => c.key === "site_embaixador")?.sellerPct ?? 0}
              set={(n) => setCh("site_embaixador", (x) => { x.sellerPct = n; })} suf="%" w={64} />
          </Field>
          <Field label="Margem invisível" hint="imprevistos do dia a dia"><Num label="Margem invisível" v={s.rates.invisiblePct} set={setRate("invisiblePct")} suf="%" w={64} /></Field>
          <Field label="Garantia" hint="trocas e reenvios"><Num label="Garantia" v={s.rates.warrantyPct} set={setRate("warrantyPct")} suf="%" w={64} /></Field>
          <Field label="Despesas fixas no preço" hint="rateio (opcional)"><Num label="Rateio das fixas" v={s.rates.fixedPct} set={setRate("fixedPct")} suf="%" w={64} /></Field>
          <Field label="Lucro desejado" hint="sobre o que você recebe"><Num label="Lucro desejado" v={s.rates.profitPct} set={setRate("profitPct")} suf="%" w={64} /></Field>
          <hr />
          <Field label="Despesas fixas do mês" hint={facts.fixedMonths ? `média de ${facts.fixedMonths} mês(es) do financeiro` : "aluguel, sistemas, contador…"}>
            <Num label="Despesas fixas do mês" v={s.rates.fixedMonthly} set={setRate("fixedMonthly")} pre="R$" w={96} />
          </Field>
          <p className="muted small" style={{ marginBottom: 0 }}>
            As % são do preço de venda (markup divisor). Optante do Simples não paga DIFAL na venda para consumidor de outro estado. Confirme o anexo com o contador.
          </p>
        </section>
      </div>

      {routeOn && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
            <h2>Rota comercial <small className="muted">(lojistas e consignação)</small></h2>
            <b className="sim-total">{brl(routePerPack(route))} <small className="muted">por pacote</small></b>
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>
            (km × R$/km + dias × almoço + pernoites × (hotel + janta)) ÷ pacotes vendidos <b>na rota</b> = {brl(routeMonthly(route))} por mês ÷ {route.packsMonth.toLocaleString("pt-BR")} pacotes.
            Entra como linha própria só nos canais de rota. Venda do site e dos marketplaces não usa a rota.
          </p>
          <div className="sim-chips" style={{ marginBottom: 8 }}>
            {ROUTE_PRESETS.map((p) => (
              <button key={p.label} type="button" className="pill-btn" onClick={() => edit((d) => { d.route = { ...(d.route ?? DEFAULT_ROUTE), ...p.route }; })}>{p.label}</button>
            ))}
          </div>
          <div className="sim-route">
            <Field label="Km rodados no mês"><Num label="Km no mês" v={route.kmMonth} set={setRoute("kmMonth")} suf="km" w={70} /></Field>
            <Field label="Custo por km" hint="combustível + manutenção"><Num label="Custo por km" v={route.perKm} set={setRoute("perKm")} pre="R$" w={56} /></Field>
            <Field label="Dias de rota no mês"><Num label="Dias de rota" v={route.days} set={setRoute("days")} w={48} /></Field>
            <Field label="Almoço por dia"><Num label="Almoço" v={route.meal} set={setRoute("meal")} pre="R$" w={56} /></Field>
            <Field label="Pernoites no mês"><Num label="Pernoites" v={route.nights} set={setRoute("nights")} w={48} /></Field>
            <Field label="Por pernoite" hint="hotel (teto R$ 300) + janta R$ 50"><Num label="Custo do pernoite" v={route.nightCost} set={setRoute("nightCost")} pre="R$" w={56} /></Field>
            <Field label="Pacotes vendidos na rota" hint="por mês (lojistas e igrejas)"><Num label="Pacotes na rota" v={route.packsMonth} set={setRoute("packsMonth")} w={70} /></Field>
          </div>
          <div className="sim-chips" style={{ marginTop: 8 }}>
            {[0.5, 0.75, 1, 1.25].map((f) => (
              <span key={f} className="pill-btn" style={{ cursor: "default" }}>
                {Math.round(f * 100)}% da venda ({Math.round(route.packsMonth * f).toLocaleString("pt-BR")}): {brl(route.packsMonth * f > 0 ? routeMonthly(route) / (route.packsMonth * f) : null)}/pacote
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
          <h2>3. Preço por canal</h2>
          <nav className="seg-tabs" aria-label="Oferta">
            {s.offers.map((o) => <button key={o.key} type="button" className={o.key === offerKey ? "on" : ""} aria-pressed={o.key === offerKey} onClick={() => setOfferKey(o.key)}>{o.label}</button>)}
          </nav>
        </div>
        <div className="table-wrap">
          <table className="table sim-table">
            <thead><tr><th />{cells.map((c) => <th key={c.channel.key} className="num">{c.channel.label}</th>)}</tr></thead>
            <tbody>
              <tr className="price-row"><th scope="row">Preço de venda</th>
                {cells.map((c) => <td key={c.channel.key} className="num"><Num label={`Preço ${c.channel.label}`} v={offer.prices[c.channel.key] ?? 0} set={(n) => setPrice(c.channel.key, n)} pre="R$" w={70} /></td>)}</tr>
              {([
                ["sellerPct", "Comissão do vendedor / Embaixador"],
                ["discountPct", "Desconto / cupom"],
                ["adsPct", "Anúncios / impulsionamento"],
              ] as const).map(([k, label]) => (
                <tr key={k} className="pct-row"><th scope="row">{label} <small className="muted">(%)</small></th>
                  {cells.map((c) => <td key={c.channel.key} className="num"><Num label={`${label} ${c.channel.label}`} v={c.channel[k]} set={(n) => setCh(c.channel.key, (x) => { x[k] = n; })} suf="%" w={44} /></td>)}</tr>
              ))}
              {visibleRows.map((row) => (
                <tr key={row.label} className={row.strong ? "strong" : ""}><th scope="row">{row.minus ? "− " : ""}{row.label}</th>
                  {cells.map((c) => <td key={c.channel.key} className="num">{c.current ? brl(row.get(c.current)) : "—"}</td>)}</tr>
              ))}
              <tr className="strong"><th scope="row">= Margem de contribuição</th>
                {cells.map((c) => <td key={c.channel.key} className="num">{c.current ? <>{brl(c.current.contribution)} <small className="muted">{pct((c.current.contributionPct ?? 0) * 100)}</small></> : "—"}</td>)}</tr>
              {s.rates.fixedPct > 0 && <tr><th scope="row">− Rateio das fixas</th>{cells.map((c) => <td key={c.channel.key} className="num">{c.current ? brl(c.current.fixedShare) : "—"}</td>)}</tr>}
              <tr className="result"><th scope="row">= Lucro por venda</th>
                {cells.map((c) => <td key={c.channel.key} className={`num ${c.current ? (c.current.profit < 0 ? "neg" : c.current.profitPct !== null && c.current.profitPct * 100 < s.rates.profitPct ? "mid" : "pos") : ""}`}>
                  {c.current ? <>{brl(c.current.profit)}<br /><small>{pct((c.current.profitPct ?? 0) * 100)}</small></> : "—"}</td>)}</tr>
              <tr><th scope="row">Preço mínimo <small className="muted">(lucro zero)</small></th>{cells.map((c) => <td key={c.channel.key} className="num">{c.min === null ? <span className="neg">não fecha</span> : brl(c.min)}</td>)}</tr>
              <tr className="strong"><th scope="row">Preço sugerido <small className="muted">(lucro {pct(s.rates.profitPct)})</small></th>
                {cells.map((c) => <td key={c.channel.key} className="num">{c.suggestedCharm === null ? <span className="neg">não fecha</span> :
                  <button type="button" className="link-btn" title="Usar este preço na simulação" onClick={() => setPrice(c.channel.key, c.suggestedCharm!)}>{brl(c.suggestedCharm)}</button>}</td>)}</tr>
              <tr><th scope="row">Anúncio paga se cada R$ 1 trouxer</th>{cells.map((c) => <td key={c.channel.key} className="num">{c.current?.roas ? `> ${brl(c.current.roas)}` : "—"}</td>)}</tr>
              {s.rates.fixedMonthly > 0 && <tr><th scope="row">Pacotes por mês para pagar as fixas</th>
                {cells.map((c) => <td key={c.channel.key} className="num">{c.current?.breakEvenPacks ? c.current.breakEvenPacks.toLocaleString("pt-BR") : "—"}</td>)}</tr>}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Clique no preço sugerido para testar (já arredondado para ,90). As linhas em amarelo são editáveis.
          {facts.sellerAvg !== null && <> Comissão média dos seus vendedores: {pct(facts.sellerAvg)}.</>}
          {facts.partnerAvg !== null && <> Comissão média dos Embaixadores: {pct(facts.partnerAvg)}.</>}
        </p>
      </section>

      {insights.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>O que a tabela está dizendo</h2></div>
          <ul className="sim-insights">{insights.map((i) => <li key={i.text} className={i.tone}>{i.text}</li>)}</ul>
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>4. Taxas de cada canal</h2><span className="muted small">preenchidas com a pesquisa de dez/2026 e com as suas vendas reais</span></div>
        {s.channels.map((c) => (
          <details key={c.key} className="sim-ch">
            <summary>
              <label className="row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={c.on} onChange={(e) => setCh(c.key, (x) => { x.on = e.target.checked; })} /> <b>{c.label}</b>
              </label>
              <span className="muted small">{c.tiers.map((t) => `${t.from > 0 ? `≥ ${brl(t.from)}: ` : ""}${pct(t.pct)}${t.fixed ? ` + ${brl(t.fixed)}` : ""}${t.ship ? ` + frete ${brl(t.ship)}` : ""}`).join(" · ")}
                {c.freeShip ? ` · frete grátis a partir de ${c.freeShip.fromPacks} (etiqueta ${brl(c.freeShip.cost)})` : ""}{c.route ? " · rota comercial" : ""}</span>
            </summary>
            {c.note && <p className="muted small">{c.note}</p>}
            {c.key === "mercado_livre" && facts.mlReal.count > 0 && (
              <p className="small">Suas {facts.mlReal.count} vendas: Clássico {pct(facts.mlReal.classicPct)} · Premium {pct(facts.mlReal.premiumPct)} · envio por unidade {brl(facts.mlReal.shipBelow79)} (abaixo de R$ 79){facts.mlReal.shipFrom79 !== null ? ` e ${brl(facts.mlReal.shipFrom79)} (a partir de R$ 79)` : ""}.
                Você recebeu {brl(facts.mlReal.received)} de {brl(facts.mlReal.gross)} vendidos ({pct(facts.mlReal.gross ? (1 - facts.mlReal.received / facts.mlReal.gross) * 100 : null)} ficaram com o ML).</p>
            )}
            <table className="table compact">
              <thead><tr><th>A partir de</th><th>Comissão</th><th>Tarifa fixa</th><th>Frete pago por você</th><th /></tr></thead>
              <tbody>
                {c.tiers.map((t, i) => {
                  const setT = (k: keyof Tier) => (n: number) => setCh(c.key, (x) => { x.tiers[i][k] = n; });
                  return (
                    <tr key={i}>
                      <td><Num label="A partir de" v={t.from} set={setT("from")} pre="R$" w={64} /></td>
                      <td><Num label="Comissão" v={t.pct} set={setT("pct")} suf="%" w={56} /></td>
                      <td><Num label="Tarifa fixa" v={t.fixed} set={setT("fixed")} pre="R$" w={56} /></td>
                      <td><Num label="Frete" v={t.ship} set={setT("ship")} pre="R$" w={56} /></td>
                      <td>{c.tiers.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCh(c.key, (x) => { x.tiers.splice(i, 1); })}>Tirar</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCh(c.key, (x) => { const last = x.tiers[x.tiers.length - 1]; x.tiers.push({ ...last, from: last.from + 50 }); })}>+ faixa de preço</button>
            <div className="sim-ch-pcts">
              <Field label="Pagamento"><Num label="Pagamento" v={c.payPct} set={(n) => setCh(c.key, (x) => { x.payPct = n; })} suf="%" w={56} /></Field>
              <Field label="Vendedor / Embaixador"><Num label="Vendedor" v={c.sellerPct} set={(n) => setCh(c.key, (x) => { x.sellerPct = n; })} suf="%" w={56} /></Field>
              <Field label="Anúncios"><Num label="Anúncios" v={c.adsPct} set={(n) => setCh(c.key, (x) => { x.adsPct = n; })} suf="%" w={56} /></Field>
              <Field label="Desconto / cupom"><Num label="Desconto" v={c.discountPct} set={(n) => setCh(c.key, (x) => { x.discountPct = n; })} suf="%" w={56} /></Field>
              <Field label="Outros (risco)"><Num label="Outros" v={c.extraPct} set={(n) => setCh(c.key, (x) => { x.extraPct = n; })} suf="%" w={56} /></Field>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={c.ships} onChange={(e) => setCh(c.key, (x) => { x.ships = e.target.checked; })} /> usa embalagem de envio</label>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!c.route} onChange={(e) => setCh(c.key, (x) => { x.route = e.target.checked; })} /> vendido na rota comercial</label>
            </div>
            <div className="sim-ch-pcts">
              <label className="row small" style={{ gap: 6 }}>
                <input type="checkbox" checked={!!c.freeShip} onChange={(e) => setCh(c.key, (x) => { x.freeShip = e.target.checked ? { fromPacks: 6, cost: facts.labelAvg ?? 18.63 } : null; })} /> frete grátis a partir de
              </label>
              {c.freeShip && <>
                <Field label="Pacotes"><Num label="Frete grátis a partir de" v={c.freeShip.fromPacks} set={(n) => setCh(c.key, (x) => { x.freeShip = { ...(x.freeShip ?? { fromPacks: 6, cost: 0 }), fromPacks: Math.round(n) }; })} w={44} /></Field>
                <Field label="Etiqueta paga por você" hint={facts.labelAvg !== null ? `média real: ${brl(facts.labelAvg)} (${facts.labelCount} etiquetas)` : undefined}>
                  <Num label="Custo da etiqueta" v={c.freeShip.cost} set={(n) => setCh(c.key, (x) => { x.freeShip = { ...(x.freeShip ?? { fromPacks: 6, cost: 0 }), cost: n }; })} pre="R$" w={56} />
                </Field>
              </>}
            </div>
          </details>
        ))}
      </section>
    </div>
  );
}
