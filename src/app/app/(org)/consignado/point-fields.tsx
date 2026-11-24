import { Field } from "@/app/ui/forms";
import { SETTLE_RULES, WHOLESALE_TABLE } from "@/server/modules/consignment/consignment";

type P = { name?: string; contactName?: string | null; phone?: string | null; email?: string | null; doc?: string | null; city?: string | null;
  uf?: string | null; address?: string | null; unitPrice?: string; suggestedPrice?: string | null; settleRule?: string; paymentDays?: number; notes?: string | null };
const v = (x: string | null | undefined) => x ?? "";
const money = (x: string | null | undefined) => (x ? x.replace(".", ",") : "");

/** Campos do ponto de venda (usados no cadastro e na edição). */
export function PointFields({ p = {} }: { p?: P }) {
  return (
    <>
      <Field name="name" label="Nome do ponto" required defaultValue={v(p.name)} placeholder="ex.: Livraria Shalom · Joinville" />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <Field name="contactName" label="Contato" defaultValue={v(p.contactName)} />
        <Field name="phone" label="Telefone / WhatsApp" defaultValue={v(p.phone)} inputMode="tel" />
        <Field name="email" label="E-mail" type="email" defaultValue={v(p.email)} />
        <Field name="doc" label="CPF ou CNPJ (opcional)" defaultValue={v(p.doc)} />
        <Field name="city" label="Cidade" defaultValue={v(p.city)} />
        <Field name="uf" label="UF" defaultValue={v(p.uf)} maxLength={2} />
      </div>
      <Field name="address" label="Endereço" defaultValue={v(p.address)} />
      <div className="grid grid-2" style={{ gap: 12 }}>
        <Field name="unitPrice" label="Preço negociado por pacote (R$)" required inputMode="decimal" defaultValue={money(p.unitPrice) || "29,90"}
          help={`Tabela: ${WHOLESALE_TABLE.slice().reverse().map((w) => `${w.minQty}+ un R$ ${w.price.replace(".", ",")}`).join(" · ")}`} />
        <Field name="suggestedPrice" label="Preço sugerido ao consumidor (R$)" inputMode="decimal" defaultValue={money(p.suggestedPrice) || "49,90"}
          help="Só referência: o ponto pode vender mais barato." />
        <div className="field"><label htmlFor="settleRule">Acerto</label>
          <select id="settleRule" name="settleRule" defaultValue={p.settleRule ?? "mensal"}>
            {Object.entries(SETTLE_RULES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <Field name="paymentDays" label="Paga quantos dias depois do acerto" inputMode="numeric" defaultValue={String(p.paymentDays ?? 0)}
          help="0 = paga na hora do acerto; 15 ou 30 conforme negociado." />
      </div>
      <Field name="notes" label="Observações (combinados, horário de visita…)" defaultValue={v(p.notes)} />
    </>
  );
}

