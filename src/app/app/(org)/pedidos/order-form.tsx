"use client";

import { useMemo, useState } from "react";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import type { FormState } from "@/server/web/form";
import { CHANNEL_LABEL, ORDER_CHANNELS, PAYMENT_METHODS } from "@/server/modules/sales/format";

type Opt = { id: string; sku: string; name: string; price: string | null };
type Lot = { id: string; name: string; capacity: number; paid: number };
export type OrderFormInitial = {
  id?: string; kind: "pre_venda" | "pronta_entrega"; channel: string; lotId: string | null; unitId: string;
  customerName: string; customerEmail: string; customerPhone: string; customerDoc: string;
  address: Record<string, string>; lines: { itemId: string; qty: number; unitPrice?: string }[];
  discount: string; shipping: string; externalRef: string; notes: string;
};

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const toCents = (v: string) => {
  let s = v.trim().replace(/^R\$\s*/, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};

// mesma lista do servidor (format.ts): canal novo aparece aqui sozinho
const ORDER_FIRST = ["manual", "mercado_livre", "shopee", "tiktok", "ponto_venda", "site"];
const CHANNELS = [...ORDER_CHANNELS].sort((a, b) => (ORDER_FIRST.indexOf(a) + 1 || 99) - (ORDER_FIRST.indexOf(b) + 1 || 99)).map((c) => [c, CHANNEL_LABEL[c]]);
const UFS = ["", "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];

export function OrderForm({ action, items, units, lots, initial, editing = false }: {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  items: Opt[]; units: { id: string; name: string }[]; lots: Lot[]; initial: OrderFormInitial; editing?: boolean;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [rows, setRows] = useState(initial.lines.length
    ? initial.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty), price: l.unitPrice ? l.unitPrice.replace(".", ",") : "" }))
    : [{ itemId: "", qty: "1", price: "" }]);
  const [paid, setPaid] = useState(false);
  const [delivered, setDelivered] = useState(false);
  const today = new Date().toLocaleDateString("en-CA");
  const [discount, setDiscount] = useState(initial.discount);
  const [shipping, setShipping] = useState(initial.shipping);
  const priceOf = useMemo(() => new Map(items.map((i) => [i.id, toCents(i.price ?? "0")])), [items]);
  const unitOf = (r: { itemId: string; price: string }) => (r.price.trim() ? toCents(r.price) : priceOf.get(r.itemId) ?? 0);
  const subtotal = rows.reduce((s, r) => s + unitOf(r) * (Number(r.qty) || 0), 0);
  const total = subtotal - toCents(discount) + toCents(shipping);
  const set = (i: number, patch: Partial<{ itemId: string; qty: string; price: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <ActionForm action={action}>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>Venda</h2></div>
          {editing ? (
            <>
              <input type="hidden" name="kind" value={kind} />
              <p className="muted small">Tipo, canal e lote não mudam depois de criado. Para trocar, cancele e crie outro.</p>
            </>
          ) : (
            <>
              <div className="field">
                <span style={{ fontWeight: 800, fontSize: 14 }}>Tipo</span>
                <div className="row">
                  <label className="check"><input type="radio" name="kind" value="pre_venda" checked={kind === "pre_venda"} onChange={() => setKind("pre_venda")} /> Pré-venda</label>
                  <label className="check"><input type="radio" name="kind" value="pronta_entrega" checked={kind === "pronta_entrega"} onChange={() => setKind("pronta_entrega")} /> Pronta entrega</label>
                </div>
                <span className="help">{kind === "pre_venda"
                  ? "Não reserva estoque agora: vira demanda de produção e ocupa vaga no lote quando pago."
                  : "Reserva o estoque dos componentes já ao salvar."}</span>
              </div>
              <div className="grid grid-2">
                <SelectField name="channel" label="Canal" options={CHANNELS.map(([value, label]) => ({ value, label }))} defaultValue={initial.channel} />
                <Field name="externalRef" label="Referência externa" defaultValue={initial.externalRef} placeholder="Nº do pedido no ML, Shopee ou TikTok" help="Evita lançar a mesma venda duas vezes. Em ponto de venda, ponha o nome do local nas observações." />
              </div>
              {kind === "pre_venda" && (lots.length === 0
                ? <div className="alert warn">Nenhum lote aberto com vaga. Crie ou reabra um lote em Pedidos › Lotes.</div>
                : <SelectField name="lotId" label="Lote" defaultValue={initial.lotId ?? lots[0]?.id}
                    options={lots.map((l) => ({ value: l.id, label: `${l.name} (${l.paid}/${l.capacity} pagos)` }))} />)}
            </>
          )}
          <SelectField name="unitId" label="Sai de qual unidade" options={units.map((u) => ({ value: u.id, label: u.name }))} defaultValue={initial.unitId} />
        </section>

        <section className="card">
          <div className="card-head"><h2>Cliente</h2></div>
          <Field name="customerName" label="Nome" required defaultValue={initial.customerName} autoComplete="off" />
          <div className="grid grid-2">
            <Field name="customerEmail" label="E-mail" type="email" defaultValue={initial.customerEmail} />
            <Field name="customerPhone" label="Telefone / WhatsApp" inputMode="tel" defaultValue={initial.customerPhone} />
          </div>
          <Field name="customerDoc" label="CPF ou CNPJ" defaultValue={initial.customerDoc} help="Opcional agora; necessário para nota fiscal." />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Itens</h2></div>
        {items.length === 0 && <div className="alert warn">Nenhum item vendável com preço no catálogo.</div>}
        <div className="table-wrap"><table>
          <thead><tr><th>Item</th><th style={{ width: 90 }}>Qtd</th><th style={{ width: 140 }}>Preço unit.</th><th>Total</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => {
            const p = unitOf(r);
            return (
              <tr key={i}>
                <td>
                  <label className="sr-only" htmlFor={`li-${i}`}>Item {i + 1}</label>
                  <select id={`li-${i}`} name="lineItem" value={r.itemId} onChange={(e) => set(i, { itemId: e.target.value })} style={{ minWidth: 220 }}>
                    <option value="">Escolha…</option>
                    {items.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name}</option>)}
                  </select>
                </td>
                <td>
                  <label className="sr-only" htmlFor={`lq-${i}`}>Quantidade {i + 1}</label>
                  <input id={`lq-${i}`} name="lineQty" value={r.qty} inputMode="numeric" onChange={(e) => set(i, { qty: e.target.value.replace(/\D/g, "") })} />
                </td>
                <td><label className="sr-only" htmlFor={`lp-${i}`}>Preço {i + 1}</label>
                  <input id={`lp-${i}`} name="linePrice" inputMode="decimal" value={r.price} onChange={(e) => set(i, { price: e.target.value })}
                    placeholder={r.itemId ? brl(priceOf.get(r.itemId) ?? 0) : "catálogo"} /></td>
                <td className="money">{r.itemId ? brl(p * (Number(r.qty) || 0)) : "—"}</td>
                <td>{rows.length > 1 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remover item ${i + 1}`}>Remover</button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, { itemId: "", qty: "1", price: "" }])}>+ Adicionar item</button>
        </div>
        <div className="grid grid-3" style={{ marginTop: 12 }}>
          <Field name="discount" label="Desconto (R$)" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)}
            help="Acima de 10% exige permissão de desconto." />
          <Field name="shipping" label="Frete (R$)" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />
          <div className="stat"><div className="label">Total</div><div className="value">{brl(Math.max(total, 0))}</div>
            <div className="hint">Subtotal {brl(subtotal)}. Preço vazio = preço do catálogo; no Mercado Livre ou Shopee, ponha o preço de lá.</div></div>
        </div>
      </section>

      {!editing && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head"><h2>Data e pagamento</h2></div>
          <div className="grid grid-3">
            <Field name="soldOn" label="Data da venda" type="date" defaultValue={today} max={today} help="Para lançar vendas que já aconteceram." />
            <div className="field" style={{ justifyContent: "end" }}>
              <label className="check"><input type="checkbox" name="paid" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Já foi pago</label>
              <span className="help">Registra o pagamento junto. Senão, registre depois na tela do pedido.</span>
            </div>
          </div>
          {paid && (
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
                {!paid && " Sem pagamento: vira um a receber no Financeiro com o vencimento abaixo."}</span>
              {delivered && <label className="check" style={{ marginTop: 6 }}><input type="checkbox" name="oldSale" />
                Venda antiga, de antes da contagem do estoque (não tirar do estoque)</label>}
              {delivered && !paid && (
                <div className="grid grid-3" style={{ marginTop: 8 }}>
                  <Field name="paymentDueOn" label="Cliente paga em" type="date" required />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Entrega</h2></div>
        <div className="grid grid-3">
          <Field name="cep" label="CEP" inputMode="numeric" defaultValue={initial.address.cep} />
          <Field name="logradouro" label="Rua" defaultValue={initial.address.logradouro} />
          <Field name="numero" label="Número" defaultValue={initial.address.numero} />
          <Field name="complemento" label="Complemento" defaultValue={initial.address.complemento} />
          <Field name="bairro" label="Bairro" defaultValue={initial.address.bairro} />
          <Field name="cidade" label="Cidade" defaultValue={initial.address.cidade} />
        </div>
        <div className="grid grid-3">
          <SelectField name="uf" label="UF" options={UFS.map((u) => ({ value: u, label: u || "—" }))} defaultValue={initial.address.uf ?? ""} />
        </div>
        <div className="field">
          <label htmlFor="f-notes">Observações</label>
          <textarea id="f-notes" name="notes" rows={3} defaultValue={initial.notes} />
        </div>
      </section>

      <div className="row" style={{ marginTop: 16 }}>
        <Submit>{editing ? "Salvar pedido" : "Criar pedido"}</Submit>
      </div>
    </ActionForm>
  );
}

