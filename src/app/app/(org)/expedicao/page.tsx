import Link from "next/link";
import { saveShippingAction } from "@/app/actions/shipping";
import { saveLabelSettingsAction } from "@/app/actions/labels";
import { getLabelSettings } from "@/server/modules/sales/labels";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { unitCostLabel } from "@/server/lib/cost";
import { getShipping } from "@/server/modules/sales/shipping";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Expedição" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const [{ settings: s, options }, ls] = await Promise.all([getShipping(t), getLabelSettings(t)]);
  const sd = ls.sender;
  const boxRows = [...ls.boxes, ...Array.from({ length: Math.max(0, 5 - ls.boxes.length) }, () => null)];
  const manage = can(t, "shipping.manage");
  const label = (id: string | null) => {
    const o = options.find((x) => x.id === id);
    return o ? `${o.sku} · ${o.name}` : "—";
  };
  const cost = (id: string | null) => {
    const o = options.find((x) => x.id === id);
    if (!o) return null;
    return o.avgCost ? `${unitCostLabel(o.avgCost, "un")} (custo médio)` : o.costRef ? `${unitCostLabel(o.costRef, "un")} (custo de referência)` : "sem custo";
  };
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Expedição</div>
      <div className="page-head"><div><h1>Expedição</h1>
        <p>A embalagem de envio é uma por pedido, não por kit. Ao separar, o sistema escolhe pela quantidade de itens, reserva e baixa no envio.</p></div></div>
      <div className="grid grid-2">
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Regra</h2></div>
          <p>Pedido com até <b>{s.envelopeMaxItems} item(ns)</b> vai em <b>{label(s.envelopeItemId)}</b>; acima disso, em <b>{label(s.boxItemId)}</b>.</p>
          <ul className="plain small muted" style={{ marginTop: 10 }}>
            <li>Envelope: {cost(s.envelopeItemId) ?? "não definido"}</li>
            <li>Caixa: {cost(s.boxItemId) ?? "não definida"}</li>
          </ul>
          <p className="muted small">O custo se edita no catálogo (custo de referência) e vira o custo real quando a compra é lançada.
            {s.envelopeItemId && <> <Link href={`/app/catalogo/${s.envelopeItemId}`}>Editar envelope</Link></>}
            {s.boxItemId && <> · <Link href={`/app/catalogo/${s.boxItemId}`}>Editar caixa</Link></>}</p>
        </section>
        {manage && (
          <section className="card" style={{ marginTop: 0 }}>
            <div className="card-head"><h2>Alterar</h2></div>
            <ActionForm action={saveShippingAction}>
              <div className="field"><label htmlFor="env">Envelope</label>
                <select id="env" name="envelopeItemId" defaultValue={s.envelopeItemId ?? ""}>
                  <option value="">— nenhum —</option>{options.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name}</option>)}</select></div>
              <Field name="envelopeMaxItems" label="Até quantos itens vão no envelope" inputMode="numeric" defaultValue={String(s.envelopeMaxItems)} required
                help="Conta os itens do pedido já abertos (um kit de 6 pacotes conta 6)." />
              <div className="field"><label htmlFor="box">Caixa (acima do limite)</label>
                <select id="box" name="boxItemId" defaultValue={s.boxItemId ?? ""}>
                  <option value="">— nenhuma —</option>{options.map((o) => <option key={o.id} value={o.id}>{o.sku} · {o.name}</option>)}</select></div>
              <div><Submit>Salvar</Submit></div>
            </ActionForm>
            <p className="muted small" style={{ marginTop: 10 }}>Aparecem aqui os itens do tipo embalagem ou componente. Para outra embalagem, cadastre no catálogo.</p>
          </section>
        )}
      </div>
      <section className="card" style={{ marginTop: 16 }} aria-label="Etiquetas">
        <div className="card-head"><h2>Etiquetas (Melhor Envio)</h2><Link className="btn btn-ghost btn-sm" href="/app/integracoes">Conexão</Link></div>
        <p className="muted small" style={{ marginTop: 0 }}>O remetente vai impresso na etiqueta. A embalagem é sugerida pela quantidade de pacotes do pedido; na hora da etiqueta dá para trocar ou usar medidas manuais.</p>
        <ActionForm action={saveLabelSettingsAction}>
          <h3 className="small muted" style={{ margin: "4px 0" }}>Remetente</h3>
          <div className="grid grid-3">
            <Field name="name" label="Nome na etiqueta" defaultValue={sd.name ?? ""} required disabled={!manage} />
            <Field name="document" label="CNPJ (ou CPF)" defaultValue={sd.document ?? ""} inputMode="numeric" required disabled={!manage} />
            <Field name="stateRegister" label="Inscrição estadual" defaultValue={sd.stateRegister ?? ""} help="MEI sem inscrição: deixe vazio ou escreva ISENTO." disabled={!manage} />
          </div>
          <div className="grid grid-3">
            <Field name="phone" label="Telefone" defaultValue={sd.phone ?? ""} inputMode="tel" required disabled={!manage} />
            <Field name="email" label="E-mail" type="email" defaultValue={sd.email ?? ""} required disabled={!manage} />
            <Field name="cep" label="CEP de onde sai o pacote" defaultValue={sd.cep ?? ""} inputMode="numeric" required disabled={!manage} />
          </div>
          <div className="grid grid-3">
            <Field name="logradouro" label="Rua" defaultValue={sd.logradouro ?? ""} required disabled={!manage} />
            <Field name="numero" label="Número" defaultValue={sd.numero ?? ""} required disabled={!manage} />
            <Field name="complemento" label="Complemento" defaultValue={sd.complemento ?? ""} disabled={!manage} />
          </div>
          <div className="grid grid-3">
            <Field name="bairro" label="Bairro" defaultValue={sd.bairro ?? ""} required disabled={!manage} />
            <Field name="cidade" label="Cidade" defaultValue={sd.cidade ?? ""} required disabled={!manage} />
            <Field name="uf" label="UF" defaultValue={sd.uf ?? ""} maxLength={2} required disabled={!manage} />
          </div>
          <h3 className="small muted" style={{ margin: "12px 0 4px" }}>Embalagens de envio (peso = pacote pronto, com o conteúdo)</h3>
          <div className="table-wrap"><table>
            <thead><tr><th>Nome</th><th className="num">Até quantos pacotes</th><th className="num">Compr. (cm)</th><th className="num">Larg. (cm)</th><th className="num">Alt. (cm)</th><th className="num">Peso (g)</th></tr></thead>
            <tbody>{boxRows.map((b, i) => (
              <tr key={i}>
                <td><input name="boxName" defaultValue={b?.name ?? ""} aria-label={`Embalagem ${i + 1}: nome`} disabled={!manage} placeholder={b ? "" : "nova (opcional)"} /></td>
                <td><input name="boxMax" defaultValue={b?.maxPacks ?? ""} inputMode="numeric" aria-label={`Embalagem ${i + 1}: até quantos pacotes`} style={{ width: 70 }} disabled={!manage} /></td>
                <td><input name="boxL" defaultValue={b?.length ?? ""} inputMode="decimal" aria-label={`Embalagem ${i + 1}: comprimento`} style={{ width: 70 }} disabled={!manage} /></td>
                <td><input name="boxW" defaultValue={b?.width ?? ""} inputMode="decimal" aria-label={`Embalagem ${i + 1}: largura`} style={{ width: 70 }} disabled={!manage} /></td>
                <td><input name="boxH" defaultValue={b?.height ?? ""} inputMode="decimal" aria-label={`Embalagem ${i + 1}: altura`} style={{ width: 70 }} disabled={!manage} /></td>
                <td><input name="boxG" defaultValue={b?.weightG ?? ""} inputMode="numeric" aria-label={`Embalagem ${i + 1}: peso`} style={{ width: 80 }} disabled={!manage} /></td>
              </tr>))}</tbody>
          </table></div>
          <label className="check" style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" name="notifyCustomer" defaultChecked={ls.notifyCustomer} disabled={!manage} />
            <span><b>Avisar o cliente por e-mail quando o pedido for enviado</b>, com o código de rastreio e o link para acompanhar.</span>
          </label>
          {manage && <div style={{ marginTop: 12 }}><Submit>Salvar remetente e embalagens</Submit></div>}
        </ActionForm>
      </section>
    </>
  );
}
