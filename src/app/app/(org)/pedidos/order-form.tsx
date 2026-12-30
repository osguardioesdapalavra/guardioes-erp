"use client";

import { useMemo, useState } from "react";
import { AddressFields } from "@/app/ui/address-fields";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { SearchSelect } from "@/app/ui/search-select";
import type { FormState } from "@/server/web/form";
import {
  CHANNEL_GROUPS, CHANNEL_LABEL, MODALITY_HELP, PAYMENT_METHODS, SETTLE_RULES, type OrderChannel, type OrderModality,
} from "@/server/modules/sales/format";

type Opt = { id: string; sku: string; name: string; price: string | null; packs: number };
type Lot = { id: string; name: string; capacity: number; paid: number };
type Table = { id: string; name: string; mode: "catalogo" | "faixas"; tiers: { minQty: number; price: string }[]; isDefault: boolean };
export type CustomerOpt = {
  id: string; name: string; tradeName: string | null; doc: string | null; email: string | null; phone: string | null; whatsapp: string | null;
  cep: string | null; street: string | null; number: string | null; complement: string | null; district: string | null; city: string | null; uf: string | null;
  priceTableId: string | null; defaultModality: string; paymentDays: number; settleRule: string; consignPrice: string | null; segment: string | null;
  openConsignment: string | null; sellerId: string | null;
};
export type OrderFormInitial = {
  id?: string; kind: "pre_venda" | "pronta_entrega"; channel: string; lotId: string | null; unitId: string;
  modality?: OrderModality; customerId?: string | null; priceTableId?: string | null; sellerId?: string | null;
  customerName: string; customerEmail: string; customerPhone: string; customerDoc: string;
  address: Record<string, string>; lines: { itemId: string; qty: number; unitPrice?: string; bonus?: boolean }[];
  discount: string; shipping: string; externalRef: string; notes: string;
};

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const toCents = (v: string) => {
  let s = v.trim().replace(/^R\$\s*/, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
const money = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const tierFor = (t: Table | undefined, packs: number) =>
  t?.mode === "faixas" ? [...t.tiers].sort((a, b) => b.minQty - a.minQty).find((x) => packs >= x.minQty) ?? null : null;

const CARDS: { value: OrderModality; title: string }[] = [
  { value: "venda", title: "Venda" }, { value: "faturada", title: "Faturada" },
  { value: "consignacao", title: "Consignação" }, { value: "cortesia", title: "Cortesia" },
];
const DEFAULT_CHANNEL: Record<OrderModality, OrderChannel> = { venda: "manual", faturada: "revenda", consignacao: "ponto_venda", cortesia: "manual" };

export function OrderForm({ action, items, units, lots, tables, customers, sellers = [], initial, editing = false }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  items: Opt[]; units: { id: string; name: string }[]; lots: Lot[]; tables: Table[]; customers: CustomerOpt[];
  initial: OrderFormInitial; editing?: boolean; sellers?: { id: string; name: string; kind: string }[];
}) {
  const [modality, setModality] = useState<OrderModality>(initial.modality ?? "venda");
  const [kind, setKind] = useState(initial.kind);
  const [channel, setChannel] = useState(initial.channel);
  const [customerId, setCustomerId] = useState(initial.customerId ?? "");
  const cust = customers.find((c) => c.id === customerId) ?? null;
  const defaultTable = tables.find((t) => t.isDefault)?.id ?? tables[0]?.id ?? "";
  const [sellerId, setSellerId] = useState(initial.sellerId ?? cust?.sellerId ?? "");
  const [tableId, setTableId] = useState(initial.priceTableId ?? cust?.priceTableId ?? defaultTable);
  const [who, setWho] = useState({ name: initial.customerName, email: initial.customerEmail, phone: initial.customerPhone, doc: initial.customerDoc });
  const [addrKey, setAddrKey] = useState(0);
  const [addr, setAddr] = useState(initial.address);
  const [rows, setRows] = useState(initial.lines.length
    ? initial.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty), price: l.unitPrice && !l.bonus ? l.unitPrice.replace(".", ",") : "", bonus: !!l.bonus }))
    : [{ itemId: "", qty: "1", price: "", bonus: false }]);
  const [paid, setPaid] = useState(false);
  const [delivered, setDelivered] = useState(false);
  const today = new Date().toLocaleDateString("en-CA");
  const [discount, setDiscount] = useState(initial.discount);
  const [shipping, setShipping] = useState(initial.shipping);
  const revenda = tables.find((t) => t.mode === "faixas");
  const [packPrice, setPackPrice] = useState(cust?.consignPrice ? cust.consignPrice.replace(".", ",") : revenda?.tiers[0]?.price.replace(".", ",") ?? "");
  const [days, setDays] = useState(String(cust?.paymentDays || 28));
  const [soldOn, setSoldOn] = useState(today);
  const dueOn = addDaysIso(soldOn, Number(days) || 0);
  const dueLabel = `${brDate(dueOn)} (${new Date(`${dueOn}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long" })})`;

  const table = tables.find((t) => t.id === tableId);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const totalPacks = rows.filter((r) => !r.bonus).reduce((a, r) => a + (byId.get(r.itemId)?.packs ?? 0) * (Number(r.qty) || 0), 0);
  const bonusPacks = rows.filter((r) => r.bonus).reduce((a, r) => a + (byId.get(r.itemId)?.packs ?? 0) * (Number(r.qty) || 0), 0);
  const tier = modality === "cortesia" || modality === "consignacao" ? null : tierFor(table, totalPacks);
  const nextTier = table?.mode === "faixas" ? [...table.tiers].sort((a, b) => a.minQty - b.minQty).find((x) => x.minQty > totalPacks) : null;
  const refOf = (itemId: string) => {
    const it = byId.get(itemId);
    if (!it) return 0;
    if (tier && it.packs > 0) return toCents(tier.price.replace(".", ",")) * it.packs;
    return toCents((it.price ?? "0").replace(".", ","));
  };
  const unitOf = (r: { itemId: string; price: string; bonus?: boolean }) =>
    modality === "cortesia" || r.bonus ? 0 : modality === "consignacao" ? toCents(packPrice) * (byId.get(r.itemId)?.packs ?? 0)
      : r.price.trim() ? toCents(r.price) : refOf(r.itemId);
  const subtotal = rows.reduce((s, r) => s + unitOf(r) * (Number(r.qty) || 0), 0);
  const simple = modality === "venda" || modality === "faturada";
  const total = simple ? subtotal - toCents(discount) + toCents(shipping) : modality === "cortesia" ? toCents(shipping) : subtotal;
  const set = (i: number, patch: Partial<{ itemId: string; qty: string; price: string; bonus: boolean }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function pickModality(m: OrderModality) {
    setModality(m);
    setChannel(DEFAULT_CHANNEL[m]);
    if (m !== "venda") setKind("pronta_entrega");
    if (m !== "venda") setPaid(false);
    if (m === "faturada" && revenda && !cust?.priceTableId) setTableId(revenda.id);
    if (m === "venda" && !cust?.priceTableId) setTableId(defaultTable);
  }
  function pickCustomer(id: string) {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    setWho({ name: c.name, email: c.email ?? "", phone: c.phone ?? c.whatsapp ?? "", doc: c.doc ?? "" });
    setAddr({ cep: c.cep ?? "", logradouro: c.street ?? "", numero: c.number ?? "", complemento: c.complement ?? "", bairro: c.district ?? "",
      cidade: c.city ?? "", uf: c.uf ?? "" });
    setAddrKey((k) => k + 1);
    if (c.priceTableId) setTableId(c.priceTableId);
    if (c.sellerId) setSellerId(c.sellerId);
    if (c.consignPrice) setPackPrice(c.consignPrice.replace(".", ","));
    setDays(String(c.paymentDays || 28));
    if (!editing && c.defaultModality !== modality && c.defaultModality !== "venda" && modality === "venda") pickModality(c.defaultModality as OrderModality);
  }
  const customerOptions = useMemo(() => customers.map((c) => ({
    value: c.id, label: c.tradeName ? `${c.name} (${c.tradeName})` : c.name,
    hint: [c.doc ? (c.doc.length === 14 ? "CNPJ" : "CPF") + " " + c.doc : null, c.city && `${c.city}${c.uf ? `/${c.uf}` : ""}`, c.segment].filter(Boolean).join(" · "),
  })), [customers]);
  const channelOptions = CHANNEL_GROUPS.flatMap((g) => g.channels.filter((c): c is OrderChannel => c !== "site_embaixador" && (c !== "portal" || initial.channel === "portal"))
    .map((c) => ({ value: c, label: `${g.label} · ${CHANNEL_LABEL[c]}` })));

  return (
    <ActionForm action={action}>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="modality" value={modality} />
      <input type="hidden" name="customerId" value={customerId} />

      {!editing && (
        <section className="card" aria-labelledby="mod-h">
          <div className="card-head"><h2 id="mod-h">Que tipo de pedido?</h2></div>
          <div className="modality-cards" role="radiogroup" aria-label="Modalidade">
            {CARDS.map((c) => (
              <label key={c.value} className={`modality-card ${modality === c.value ? "on" : ""}`}>
                <input type="radio" name="modalityPick" value={c.value} checked={modality === c.value} onChange={() => pickModality(c.value)} />
                <b>{c.title}</b><span>{MODALITY_HELP[c.value]}</span>
              </label>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <section className="card">
          <div className="card-head"><h2>Cliente</h2></div>
          <div className="field">
            <label htmlFor="f-customer">Buscar cliente</label>
            <SearchSelect id="f-customer" name="customerPick" options={customerOptions} value={customerId} onChange={pickCustomer}
              placeholder="Nome, CPF/CNPJ ou cidade…"
              create={{ label: "Novo cliente", onCreate: (typed) => {
                const isDoc = /^[\d.\-/\s]{11,}$/.test(typed);
                setCustomerId(""); setWho({ name: isDoc ? "" : typed, email: "", phone: "", doc: isDoc ? typed : "" }); setAddr({}); setAddrKey((k) => k + 1);
                setTimeout(() => document.querySelector<HTMLInputElement>(isDoc || !typed ? "input[name=customerName]" : "input[name=customerDoc]")?.focus(), 0);
              } }} />
            <span className="help">{cust ? <>Cadastro de <b>{cust.name}</b>. Mudou algo? Edite em Clientes.{" "}
              <button type="button" className="linklike" onClick={() => { setCustomerId(""); setWho({ name: "", email: "", phone: "", doc: "" }); setAddr({}); setAddrKey((k) => k + 1); }}>Trocar por cliente novo</button></>
              : <>Não achou? Escolha <b>+ Novo cliente</b> no fim da lista (ou preencha abaixo): o cliente é cadastrado junto com o pedido.</>}</span>
          </div>
          <Field name="customerName" label="Nome" required value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} autoComplete="off" />
          <div className="grid grid-2">
            <Field name="customerEmail" label="E-mail" type="email" value={who.email} onChange={(e) => setWho({ ...who, email: e.target.value })} />
            <Field name="customerPhone" label="Telefone / WhatsApp" inputMode="tel" value={who.phone} onChange={(e) => setWho({ ...who, phone: e.target.value })} />
          </div>
          <Field name="customerDoc" label="CPF ou CNPJ" value={who.doc} onChange={(e) => setWho({ ...who, doc: e.target.value })}
            help={modality === "venda" ? "Opcional agora; necessário para nota fiscal." : "Revenda e consignação: o CNPJ vai na nota."} />
        </section>

        <section className="card">
          <div className="card-head"><h2>{modality === "consignacao" ? "Condições da consignação" : "Venda"}</h2></div>
          {editing ? (
            <>
              <input type="hidden" name="kind" value={kind} />
              <p className="muted small">Tipo, canal e lote não mudam depois de criado. Para trocar, cancele e crie outro.</p>
            </>
          ) : modality === "consignacao" ? (
            <>
              <div className="grid grid-2">
                <Field name="packPrice" label="Preço por pacotinho (R$)" required inputMode="decimal" value={packPrice} onChange={(e) => setPackPrice(e.target.value)}
                  help="Negociado com o cliente. É o que ele paga por pacotinho vendido." />
                <Field name="suggestedPrice" label="Preço sugerido ao consumidor por pacote (R$)" inputMode="decimal" placeholder="39,90" />
              </div>
              <div className="grid grid-2">
                <SelectField key={`sr-${customerId}`} name="settleRule" label="Acerto" defaultValue={cust?.settleRule ?? "mensal"}
                  options={Object.entries(SETTLE_RULES).map(([value, label]) => ({ value, label }))} />
                <Field key={`pd-${customerId}`} name="paymentDays" label="Paga quantos dias depois do acerto" inputMode="numeric" defaultValue={String(cust?.paymentDays ?? 0)} />
              </div>
              {!editing && <Field name="soldOn" label="Data da entrega" type="date" value={soldOn} onChange={(e) => setSoldOn(e.target.value || today)} max={today}
                help="Esqueceu de lançar? Coloque o dia em que deixou os pacotes na loja: o primeiro acerto conta a partir dela." />}
              {cust?.openConsignment && <div className="alert warn">Este cliente já tem um consignado aberto. Use <b>Repor</b> nele: <a href={`/app/pedidos/${cust.openConsignment}`}>abrir</a>.</div>}
            </>
          ) : (
            <>
              {modality === "venda" && (
                <div className="field">
                  <span style={{ fontWeight: 800, fontSize: 14 }}>Entrega</span>
                  <div className="row">
                    <label className="check"><input type="radio" name="kind" value="pronta_entrega" checked={kind === "pronta_entrega"} onChange={() => setKind("pronta_entrega")} /> Pronta entrega</label>
                    <label className="check"><input type="radio" name="kind" value="pre_venda" checked={kind === "pre_venda"} onChange={() => setKind("pre_venda")} /> Pré-venda</label>
                  </div>
                  <span className="help">{kind === "pre_venda" ? "Não reserva estoque agora: vira demanda de produção e ocupa vaga no lote quando pago."
                    : "Reserva o estoque já ao salvar."}</span>
                </div>
              )}
              {modality !== "venda" && <input type="hidden" name="kind" value="pronta_entrega" />}
              <div className="grid grid-2">
                <div className="field">
                  <label htmlFor="f-channel">Canal</label>
                  <select id="f-channel" name="channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
                    {channelOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <Field name="externalRef" label="Referência externa" defaultValue={initial.externalRef} placeholder="Nº no ML, Amazon, Shopee…"
                  help="Evita lançar a mesma venda duas vezes." />
              </div>
              {modality !== "cortesia" && (
                <div className="field">
                  <label htmlFor="f-table">Tabela de preço</label>
                  <select id="f-table" name="priceTableId" value={tableId} onChange={(e) => setTableId(e.target.value)}>
                    {tables.map((t) => <option key={t.id} value={t.id}>{t.name}{t.mode === "faixas" ? ` (${t.tiers.map((x) => `${x.minQty}+ R$ ${x.price.replace(".", ",")}`).join(" · ")})` : " (catálogo)"}</option>)}
                  </select>
                  <span className="help">{table?.mode === "faixas"
                    ? tier ? <>Pedido com {totalPacks} pacotinho(s): <b>R$ {tier.price.replace(".", ",")}</b> por pacotinho.{nextTier ? ` Com ${nextTier.minQty} cai para R$ ${nextTier.price.replace(".", ",")}.` : ""}</>
                      : <>Com {totalPacks} pacotinho(s) vale o catálogo. A tabela começa em {[...table.tiers].sort((a, b) => a.minQty - b.minQty)[0]?.minQty} pacotinhos.</>
                    : "Preço do catálogo. Mude as faixas em Configurações › Tabelas de preço."}</span>
                </div>
              )}
              {kind === "pre_venda" && modality === "venda" && (lots.length === 0
                ? <div className="alert warn">Nenhum lote aberto com vaga. Crie ou reabra um lote em Pedidos › Lotes.</div>
                : <SelectField name="lotId" label="Lote" defaultValue={initial.lotId ?? lots[0]?.id}
                    options={lots.map((l) => ({ value: l.id, label: `${l.name} (${l.paid}/${l.capacity} pagos)` }))} />)}
              {modality === "cortesia" && (
                <Field name="courtesyReason" label="Motivo da cortesia" required placeholder="Ex.: brinde para o pastor, sorteio, permuta com a livraria"
                  help="Fica no pedido. Sai do estoque e não gera valor a receber." />
              )}
            </>
          )}
          {sellers.length > 0 && (
            <div className="field">
              <label htmlFor="f-seller">Vendedor</label>
              <select id="f-seller" name="sellerId" value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
                <option value="">Sem vendedor (atendimento da empresa)</option>
                {sellers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.kind})</option>)}
              </select>
              <span className="help">Conta na meta e na comissão dele. Vem do cliente quando ele tem vendedor responsável.</span>
            </div>
          )}
          <SelectField name="unitId" label="Sai de qual unidade" options={units.map((u) => ({ value: u.id, label: u.name }))} defaultValue={initial.unitId} />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Itens</h2>{totalPacks > 0 && <span className="muted small">{totalPacks} pacotinho(s){bonusPacks > 0 ? ` + ${bonusPacks} em bonificação` : ""}</span>}</div>
        {items.length === 0 && <div className="alert warn">Nenhum item vendável com preço no catálogo.</div>}
        <div className="table-wrap"><table>
          <thead><tr><th>Item</th><th style={{ width: 90 }}>Qtd</th>{simple && <th style={{ width: 140 }}>Preço unit.</th>}{!simple && <th>Preço unit.</th>}<th>Total</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => {
            const p = unitOf(r);
            const it = byId.get(r.itemId);
            return (
              <tr key={i}>
                <td>
                  <label className="sr-only" htmlFor={`li-${i}`}>Item {i + 1}</label>
                  <select id={`li-${i}`} name="lineItem" value={r.itemId} onChange={(e) => set(i, { itemId: e.target.value })} style={{ minWidth: 220 }}>
                    <option value="">Escolha…</option>
                    {items.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name}</option>)}
                  </select>
                  {it && it.packs > 1 && <div className="muted small">{it.packs} pacotinhos</div>}
                  <input type="hidden" name="lineBonus" value={r.bonus ? "1" : "0"} />
                  {simple && <label className="check small" style={{ marginTop: 4 }}><input type="checkbox" checked={r.bonus} aria-label={`Bonificação ${i + 1}`}
                    onChange={(e) => set(i, { bonus: e.target.checked, price: "" })} /> Bonificação (sem custo ao cliente)</label>}
                </td>
                <td>
                  <label className="sr-only" htmlFor={`lq-${i}`}>Quantidade {i + 1}</label>
                  <input id={`lq-${i}`} name="lineQty" value={r.qty} inputMode="numeric" onChange={(e) => set(i, { qty: e.target.value.replace(/\D/g, "") })} />
                </td>
                {simple ? (
                  <td><label className="sr-only" htmlFor={`lp-${i}`}>Preço {i + 1}</label>
                    {r.bonus ? <><span className="badge ok">grátis</span><input type="hidden" name="linePrice" value="" /></>
                      : <input id={`lp-${i}`} name="linePrice" inputMode="decimal" value={r.price} onChange={(e) => set(i, { price: e.target.value })}
                      placeholder={r.itemId ? money(refOf(r.itemId)) : "tabela"} />}</td>
                ) : <td className="money muted">{r.itemId ? brl(p) : "—"}<input type="hidden" name="linePrice" value="" /></td>}
                <td className="money">{r.itemId ? brl(p * (Number(r.qty) || 0)) : "—"}</td>
                <td>{rows.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remover item ${i + 1}`}>Remover</button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, { itemId: "", qty: "1", price: "", bonus: false }])}>+ Adicionar item</button>
          {simple && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, { itemId: rows.find((r) => r.itemId && !r.bonus)?.itemId ?? "", qty: "1", price: "", bonus: true }])}>+ Bonificação</button>}
        </div>
        <div className="grid grid-3" style={{ marginTop: 12 }}>
          {simple && <Field name="discount" label="Desconto (R$)" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)}
            help="Acima de 10% exige permissão de desconto." />}
          {modality !== "consignacao" && <Field name="shipping" label="Frete (R$)" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />}
          <div className="stat"><div className="label">{modality === "consignacao" ? "Valor em consignação" : "Total"}</div><div className="value">{brl(Math.max(total, 0))}</div>
            <div className="hint">{modality === "consignacao" ? "Não é venda: vira venda no acerto, pelo que o cliente vendeu."
              : modality === "cortesia" ? "Cortesia: itens a R$ 0." : `Subtotal ${brl(subtotal)}. Preço vazio = preço da tabela.`}</div></div>
        </div>
      </section>

      {!editing && modality !== "consignacao" && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>{modality === "venda" ? "Data e pagamento" : modality === "faturada" ? "Data e prazo" : "Data"}</h2></div>
          <div className="grid grid-3">
            <Field name="soldOn" label="Data da venda" type="date" value={soldOn} onChange={(e) => setSoldOn(e.target.value || today)} max={today} help="Para lançar vendas que já aconteceram." />
            {modality === "venda" && (
              <div className="field" style={{ justifyContent: "end" }}>
                <label className="check"><input type="checkbox" name="paid" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Já foi pago</label>
                <span className="help">Registra o pagamento junto. Senão, registre depois na tela do pedido.</span>
              </div>
            )}
            {modality === "faturada" && (
              <div className="field">
                <label htmlFor="of-days">Prazo de pagamento</label>
                <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "nowrap" }}>
                  <input id="of-days" name="paymentDays" inputMode="numeric" value={days} style={{ width: 72 }} aria-label="Prazo em dias"
                    onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} />
                  <span className="muted">dias →</span>
                  <input type="date" aria-label="Vencimento" value={dueOn} min={soldOn}
                    onChange={(e) => { if (e.target.value) setDays(String(Math.max(0, daysBetween(soldOn, e.target.value)))); }} />
                </div>
                <span className="help">Vence em <b>{dueLabel}</b> se a nota sair em {brDate(soldOn)}. Escolha a data no calendário e os dias se ajustam. Ao faturar, o vencimento é conferido pela data da nota.</span>
              </div>
            )}
            {modality === "faturada" && !editing && (
              <div className="field" style={{ justifyContent: "end" }}>
                <label className="check"><input type="checkbox" name="sendDoc" defaultChecked /> Enviar pedido de venda ao cliente</label>
                <span className="help">Vai por e-mail com as condições padrão, para o cliente confirmar. Precisa ter e-mail no cadastro.</span>
              </div>
            )}
          </div>
          {paid && modality === "venda" && (
            <div className="grid grid-3">
              <SelectField name="paymentMethod" label="Forma de pagamento" options={PAYMENT_METHODS.map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }))} />
              <Field name="paidOn" label="Data do pagamento" type="date" defaultValue={today} max={today} />
              <Field name="paymentRef" label="Comprovante / ID" placeholder="Opcional" />
            </div>
          )}
          {kind === "pronta_entrega" && (
            <div style={{ marginTop: 8 }}>
              <label className="check"><input type="checkbox" name="alreadyDelivered" checked={delivered} onChange={(e) => setDelivered(e.target.checked)} />
                Já entreguei ao cliente</label>
              <span className="help" style={{ display: "block" }}>Entra como entregue e tira do estoque na hora.
                {modality === "venda" && !paid && " Sem pagamento: vira um a receber no Financeiro com o vencimento abaixo."}</span>
              {delivered && <label className="check" style={{ marginTop: 6 }}><input type="checkbox" name="oldSale" />
                Venda antiga, de antes da contagem do estoque (não tirar do estoque)</label>}
              {delivered && !paid && modality === "venda" && (
                <div className="grid grid-3" style={{ marginTop: 8 }}>
                  <Field name="paymentDueOn" label="Cliente paga em" type="date" required />
                </div>
              )}
            </div>
          )}
        </section>
      )}
      {!editing && modality === "consignacao" && <input type="hidden" name="soldOn" value={today} />}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>{modality === "consignacao" ? "Endereço do cliente" : "Entrega"}</h2></div>
        <AddressFields key={addrKey} idPrefix="pedido" initial={{ cep: addr.cep, street: addr.logradouro, number: addr.numero,
          complement: addr.complemento, district: addr.bairro, city: addr.cidade, uf: addr.uf }} />
        <div className="field">
          <label htmlFor="f-notes">Observações</label>
          <textarea id="f-notes" name="notes" rows={3} defaultValue={initial.notes} />
        </div>
      </section>

      <div className="row" style={{ marginTop: 16 }}>
        <Submit>{editing ? "Salvar pedido" : modality === "consignacao" ? "Criar consignação e registrar remessa" : modality === "faturada" ? "Confirmar pedido" : "Criar pedido"}</Submit>
        {!editing && modality === "faturada" && <button type="submit" name="draft" value="1" className="btn btn-ghost">Salvar rascunho</button>}
      </div>
    </ActionForm>
  );
}

const addDaysIso = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000);
const brDate = (iso: string) => iso.split("-").reverse().join("/");
