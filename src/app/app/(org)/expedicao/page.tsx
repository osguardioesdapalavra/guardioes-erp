import Link from "next/link";
import { saveShippingAction } from "@/app/actions/shipping";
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
  const { settings: s, options } = await getShipping(t);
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
    </>
  );
}

