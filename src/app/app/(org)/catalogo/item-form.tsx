import { Field, SelectField } from "@/app/ui/forms";

export const KIND_LABEL: Record<string, string> = {
  produto: "Produto", kit: "Kit", materia_prima: "Matéria-prima", embalagem: "Embalagem", componente: "Componente",
};
export const UNIT_LABEL: Record<string, string> = { un: "unidade (un)", g: "grama (g)", kg: "quilo (kg)", m: "metro (m)", ml: "mililitro (ml)" };

type I = {
  sku?: string; name?: string; description?: string | null; kind?: string; unit?: string; category?: string | null;
  brand?: string | null; sellable?: boolean; price?: string | null; costRef?: string | null; minStock?: string | null;
  ncm?: string | null; gtin?: string | null; attributes?: Record<string, unknown>;
  portalVisible?: boolean; portalBlurb?: string | null; suggestedRetail?: string | null;
};

const br = (v?: string | null) => (v ? v.replace(".", ",") : "");
const trim0 = (v?: string | null) => (v ? v.replace(/\.?0+$/, "").replace(".", ",") : "");

export function ItemFields({ i = {} }: { i?: I }) {
  const attrs = Object.entries(i.attributes ?? {}).map(([k, v]) => `${k}: ${v ?? ""}`).join("\n");
  return (
    <>
      <div className="grid grid-3">
        <Field name="sku" label="SKU (código interno)" required defaultValue={i.sku} placeholder="Ex.: PLA-AZUL-1KG"
          help="Letras, números, ponto, hífen. Fica em maiúsculas." />
        <SelectField name="kind" label="Tipo" defaultValue={i.kind ?? "produto"}
          options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} />
        <SelectField name="unit" label="Unidade de estoque" defaultValue={i.unit ?? "un"}
          options={Object.entries(UNIT_LABEL).map(([value, label]) => ({ value, label }))}
          help="Filamento: use grama (g)." />
      </div>
      <Field name="name" label="Nome" required defaultValue={i.name} />
      <div className="grid grid-2">
        <Field name="category" label="Categoria" defaultValue={i.category ?? ""} />
        <Field name="brand" label="Marca / fornecedor" defaultValue={i.brand ?? ""} />
      </div>
      <div className="grid grid-3">
        <Field name="price" label="Preço de venda (R$)" inputMode="decimal" defaultValue={br(i.price)} help="Só para itens vendáveis." />
        <Field name="costRef" label="Custo de referência (R$ por unidade)" inputMode="decimal" defaultValue={trim0(i.costRef)}
          help="Ex.: filamento a R$ 120/kg = 0,12 por grama." />
        <Field name="minStock" label="Estoque mínimo" inputMode="decimal" defaultValue={trim0(i.minStock)}
          help="Abaixo disso o item aparece como baixo." />
      </div>
      <div className="grid grid-2">
        <Field name="ncm" label="NCM" inputMode="numeric" defaultValue={i.ncm ?? ""} help="8 dígitos. Confirme com o contador." />
        <Field name="gtin" label="Código de barras (EAN/GTIN)" inputMode="numeric" defaultValue={i.gtin ?? ""} />
      </div>
      <label className="check"><input type="checkbox" name="sellable" defaultChecked={!!i.sellable} /> <span>Vendável (aparece para pedidos e canais)</span></label>
      <fieldset style={{ border: "1px solid var(--line)", borderRadius: 12, padding: "10px 14px", margin: "10px 0" }}>
        <legend className="small" style={{ fontWeight: 800, padding: "0 6px" }}>Portal do Lojista</legend>
        <input type="hidden" name="portalForm" value="1" />
        <label className="check"><input type="checkbox" name="portalVisible" defaultChecked={!!i.portalVisible} /> <span>Mostrar no portal (lojas compram com o preço da tabela delas)</span></label>
        <div className="grid grid-2" style={{ marginTop: 8 }}>
          <Field name="portalBlurb" label="Texto curto no portal" maxLength={300} defaultValue={i.portalBlurb ?? ""} placeholder="Ex.: Caixa display com 15 pacotinhos." />
          <Field name="suggestedRetail" label="Preço sugerido ao consumidor por pacote (R$)" inputMode="decimal" defaultValue={br(i.suggestedRetail)} help="Por pacotinho (ex.: 39,90). O portal multiplica pela quantidade do item e mostra a margem da loja." />
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="f-description">Descrição</label>
        <textarea id="f-description" name="description" rows={2} defaultValue={i.description ?? ""} />
      </div>
      <div className="field">
        <label htmlFor="f-attributes">Atributos</label>
        <textarea id="f-attributes" name="attributes" rows={4} defaultValue={attrs} placeholder={"cor: Azul\nmaterial: PLA\nraridade: Raro"} />
        <span className="help">Um por linha, no formato chave: valor (cor, material, raridade, coleção…).</span>
      </div>
    </>
  );
}
