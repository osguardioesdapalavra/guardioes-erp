"use client";

import { useState } from "react";
import { AddressFields } from "@/app/ui/address-fields";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import type { FormState } from "@/server/web/form";

export type CustomerFormInitial = {
  id?: string; person: "pf" | "pj"; name: string; tradeName: string; doc: string; ie: string; ieStatus: string; segment: string;
  contactName: string; phone: string; whatsapp: string; email: string;
  cep: string; street: string; number: string; complement: string; district: string; city: string; uf: string; ibge: string;
  priceTableId: string; sellerId?: string; reseller?: boolean; defaultModality: string; paymentDays: string; settleRule: string; consignPrice: string; suggestedPrice: string; notes: string;
};

const ADDR = { cep: "cep", street: "street", number: "number", complement: "complement", district: "district", city: "city", uf: "uf" };

export function CustomerForm({ action, initial, tables, segments, sellers = [] }: {
  action: (s: FormState, f: FormData) => Promise<FormState>; initial: CustomerFormInitial;
  tables: { id: string; name: string }[]; segments: string[]; sellers?: { id: string; name: string }[];
}) {
  const [person, setPerson] = useState(initial.person);
  const [modality, setModality] = useState(initial.defaultModality);
  const [ie, setIe] = useState(initial.ieStatus);
  // Lojista (revende) ou Consumidor final. Cadastro novo: empresa já vem como Lojista; dá para trocar.
  const [tipo, setTipo] = useState<"lojista" | "consumidor" | null>(initial.reseller === undefined ? null : initial.reseller ? "lojista" : "consumidor");
  const tipoAtual = tipo ?? (person === "pj" ? "lojista" : "consumidor");
  return (
    <ActionForm action={action} stayOpen>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>Quem é</h2></div>
          <div className="field">
            <span style={{ fontWeight: 800, fontSize: 14 }}>Tipo de cliente</span>
            <div className="row">
              <label className="check"><input type="radio" name="tipo" value="lojista" checked={tipoAtual === "lojista"} onChange={() => setTipo("lojista")} /> Lojista (revende)</label>
              <label className="check"><input type="radio" name="tipo" value="consumidor" checked={tipoAtual === "consumidor"} onChange={() => setTipo("consumidor")} /> Consumidor final</label>
            </div>
          </div>
          <div className="field">
            <span style={{ fontWeight: 800, fontSize: 14 }}>Pessoa</span>
            <div className="row">
              <label className="check"><input type="radio" name="person" value="pf" checked={person === "pf"} onChange={() => setPerson("pf")} /> Física (CPF)</label>
              <label className="check"><input type="radio" name="person" value="pj" checked={person === "pj"} onChange={() => setPerson("pj")} /> Jurídica (CNPJ)</label>
            </div>
          </div>
          <Field name="name" label={person === "pj" ? "Razão social" : "Nome"} required defaultValue={initial.name} />
          {person === "pj" && <Field name="tradeName" label="Nome fantasia" defaultValue={initial.tradeName} />}
          <div className="grid grid-2">
            <Field name="doc" label={person === "pj" ? "CNPJ" : "CPF"} defaultValue={initial.doc} inputMode={person === "pj" ? "text" : "numeric"} />
            <div className="field">
              <label htmlFor="f-segment">Segmento</label>
              <input id="f-segment" name="segment" list="segmentos" defaultValue={initial.segment} placeholder="Igreja, livraria, loja…" />
              <datalist id="segmentos">{segments.map((s) => <option key={s} value={s} />)}</datalist>
            </div>
          </div>
          {person === "pj" && (
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="f-ieStatus">Inscrição Estadual</label>
                <select id="f-ieStatus" name="ieStatus" value={ie} onChange={(e) => setIe(e.target.value)}>
                  <option value="contribuinte">Contribuinte (tem IE)</option><option value="isento">Isento</option><option value="nao_contribuinte">Não contribuinte</option>
                </select>
              </div>
              {ie === "contribuinte" && <Field name="ie" label="Número da IE" defaultValue={initial.ie} />}
            </div>
          )}
          {person === "pf" && <input type="hidden" name="ieStatus" value="nao_contribuinte" />}
        </section>

        <section className="card">
          <div className="card-head"><h2>Contato</h2></div>
          {person === "pj" && <Field name="contactName" label="Pessoa de contato" defaultValue={initial.contactName} />}
          <div className="grid grid-2">
            <Field name="phone" label="Telefone" inputMode="tel" defaultValue={initial.phone} />
            <Field name="whatsapp" label="WhatsApp" inputMode="tel" defaultValue={initial.whatsapp} />
          </div>
          <Field name="email" label="E-mail" type="email" defaultValue={initial.email} />
          <Field name="notes" label="Observações" defaultValue={initial.notes} />
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Endereço</h2></div>
        <AddressFields idPrefix="cli" names={ADDR} ibgeName="ibge" initialIbge={initial.ibge}
          initial={{ cep: initial.cep, street: initial.street, number: initial.number, complement: initial.complement, district: initial.district, city: initial.city, uf: initial.uf }} />
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Condições comerciais</h2></div>
        <div className="grid grid-2">
          <div className="field">
            <label htmlFor="f-defaultModality">Compra normalmente</label>
            <select id="f-defaultModality" name="defaultModality" value={modality} onChange={(e) => setModality(e.target.value)}>
              <option value="venda">Venda (paga na compra)</option><option value="faturada">Faturada (a prazo)</option><option value="consignacao">Consignação</option>
            </select>
          </div>
          <SelectField name="priceTableId" label="Tabela de preço" defaultValue={initial.priceTableId}
            options={[{ value: "", label: "Padrão (Varejo)" }, ...tables.map((t) => ({ value: t.id, label: t.name }))]} />
          <SelectField name="sellerId" label="Vendedor responsável" defaultValue={initial.sellerId ?? ""}
            options={[{ value: "", label: "Nenhum (você mesmo / loja online)" }, ...sellers.map((x) => ({ value: x.id, label: x.name }))]} />
          <Field name="paymentDays" label={modality === "consignacao" ? "Paga quantos dias depois do acerto" : "Prazo de pagamento (dias)"} inputMode="numeric" defaultValue={initial.paymentDays} />
        </div>
        {modality === "consignacao" ? (
          <div className="grid grid-3">
            <SelectField name="settleRule" label="Acerto" defaultValue={initial.settleRule}
              options={[{ value: "mensal", label: "Fechamento mensal" }, { value: "quinzenal", label: "A cada 15 dias" }, { value: "visita", label: "A cada visita" }, { value: "outro", label: "Combinado caso a caso" }]} />
            <Field name="consignPrice" label="Preço negociado por pacotinho (R$)" inputMode="decimal" defaultValue={initial.consignPrice} />
            <Field name="suggestedPrice" label="Preço sugerido ao consumidor (R$)" inputMode="decimal" defaultValue={initial.suggestedPrice} />
          </div>
        ) : <>
          <input type="hidden" name="settleRule" value={initial.settleRule || "mensal"} />
          <input type="hidden" name="consignPrice" value={initial.consignPrice} />
          <input type="hidden" name="suggestedPrice" value={initial.suggestedPrice} />
        </>}
      </section>

      <div className="row" style={{ marginTop: 16 }}><Submit>{initial.id ? "Salvar cliente" : "Cadastrar cliente"}</Submit></div>
    </ActionForm>
  );
}
