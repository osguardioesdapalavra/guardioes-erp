import Link from "next/link";
import { saveSellerAction } from "@/app/actions/commercial";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listSellers, sellerLoginOptions } from "@/server/modules/commercial/commercial";
import { requireTenant } from "@/server/web/session";
import { ComTabs } from "../tabs";

export const metadata = { title: "Vendedores" };
type S = Awaited<ReturnType<typeof listSellers>>[number]["s"];

type L = Awaited<ReturnType<typeof sellerLoginOptions>>;
function SellerForm({ s, logins, taken }: { s?: S; logins: L; taken: Map<string, string> }) {
  return (
    <ActionForm action={saveSellerAction}>
      {s && <input type="hidden" name="id" value={s.id} />}
      <div className="grid grid-2">
        <Field name="name" label="Nome" required defaultValue={s?.name} />
        <SelectField name="kind" label="Tipo" defaultValue={s?.kind ?? "interno"}
          options={[{ value: "interno", label: "Interno (no ateliê / escritório)" }, { value: "externo", label: "Externo (na rua, visita lojas e igrejas)" }]} />
      </div>
      <div className="grid grid-2">
        <Field name="phone" label="Telefone / WhatsApp" inputMode="tel" defaultValue={s?.phone ?? ""} />
        <Field name="email" label="E-mail" type="email" defaultValue={s?.email ?? ""} />
      </div>
      <div className="grid grid-3">
        <Field name="commissionPct" label="Comissão (%)" inputMode="decimal" defaultValue={s ? s.commissionPct.replace(".", ",") : "0"}
          help="Padrão de todo pedido: sobre as vendas confirmadas, sem frete." />
        <Field name="region" label="Região / rota" defaultValue={s?.region ?? ""} placeholder="Ex.: Litoral SC" />
        <Field name="doc" label="CPF ou CNPJ" defaultValue={s?.doc ?? ""} />
      </div>
      <fieldset className="tier-box">
        <legend>Comissão maior em pedido grande (opcional)</legend>
        <p className="muted small">O % padrão vale para todo pedido. Aqui você premia o pedido grande: a partir de N pacotes no pedido, o % passa a ser outro.
          Ex.: a partir de 105 pacotes (7 caixas) → 12%. Conta pedido a pedido; deixe em branco para não usar.</p>
        {[0, 1, 2].map((i) => {
          const t = s?.commissionTiers?.[i];
          return (
            <div className="grid grid-2" key={i}>
              <Field name={`tierFrom${i}`} label={`Faixa ${i + 1} · a partir de (pacotes no pedido)`} inputMode="numeric" defaultValue={t ? String(t.fromPacks) : ""} placeholder={i === 0 ? "Ex.: 105" : ""} />
              <Field name={`tierPct${i}`} label="Comissão nessa faixa (%)" inputMode="decimal" defaultValue={t ? t.pct.replace(".", ",") : ""} placeholder={i === 0 ? "Ex.: 12" : ""} />
            </div>
          );
        })}
      </fieldset>
      <SelectField name="userId" label="Login no ERP (acesso ao CRM)" defaultValue={s?.userId ?? ""}
        help="Com o papel Vendedor, ele entra direto no CRM e vê só os clientes da carteira dele, os pedidos que tirou e as próprias vendas. Convide a pessoa em Configurações → Equipe."
        options={[{ value: "", label: "Sem login (só para comissão e carteira)" },
          ...logins.filter((l) => !taken.has(l.userId) || taken.get(l.userId) === s?.id).map((l) => ({ value: l.userId, label: `${l.name} · ${l.email} (${l.role})` }))]} />
      <Field name="pixKey" label="Chave Pix (pagar a comissão)" defaultValue={s?.pixKey ?? ""} />
      <Field name="notes" label="Observações" defaultValue={s?.notes ?? ""} />
      {s && <SelectField name="active" label="Situação" defaultValue={s.active ? "on" : "off"} options={[{ value: "on", label: "Ativo" }, { value: "off", label: "Inativo (não aparece no pedido)" }]} />}
      <div><Submit>{s ? "Salvar vendedor" : "Cadastrar vendedor"}</Submit></div>
    </ActionForm>
  );
}

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const manage = can(t, "sales.manage");
  const [rows, logins] = await Promise.all([listSellers(t, { all: true }), manage ? sellerLoginOptions(t) : Promise.resolve([] as L)]);
  const taken = new Map(rows.filter((r) => r.s.userId).map((r) => [r.s.userId!, r.s.id]));
  const loginName = new Map(logins.map((l) => [l.userId, l.name]));
  return (
    <>
      <div className="page-head">
        <div><h1>Vendedores</h1><p>Funcionários que vendem: internos e externos. A carteira de cada um são os clientes em que ele é o responsável; o pedido desses clientes já vem com ele.</p></div>
        {manage && <Modal trigger="Novo vendedor" triggerClass="btn btn-accent" title="Novo vendedor" size="md"><SellerForm logins={logins} taken={taken} /></Modal>}
      </div>
      <ComTabs on="vendedores" />
      <section className="card">
        {rows.length === 0 ? <div className="empty"><h3>Nenhum vendedor ainda</h3><p>Pedidos sem vendedor (site, marketplaces, suas vendas diretas) continuam contando na meta da empresa.</p></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Vendedor</th><th>Tipo</th><th>Comissão</th><th>Carteira</th><th>Contato</th><th /></tr></thead>
            <tbody>{rows.map(({ s, customers }) => (
              <tr key={s.id} style={s.active ? undefined : { opacity: 0.55 }}>
                <td><b>{s.name}</b>{!s.active && <span className="badge" style={{ marginLeft: 6 }}>inativo</span>}{s.region && <div className="muted small">{s.region}</div>}
                  {s.userId && <div className="muted small">🔑 login: {loginName.get(s.userId) ?? "ligado"}</div>}</td>
                <td>{s.kind === "externo" ? "Externo" : "Interno"}</td>
                <td>{s.commissionPct.replace(".", ",")}%{(s.commissionTiers ?? []).map((x) => (
                  <div key={x.fromPacks} className="muted small">{x.fromPacks}+ pacotes: {x.pct.replace(".", ",")}%</div>))}</td>
                <td><Link href={`/app/clientes?vendedor=${s.id}`}>{customers} cliente(s)</Link></td>
                <td className="small">{[s.phone, s.email].filter(Boolean).join(" · ") || "—"}</td>
                <td>{manage && <Modal trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={`Editar ${s.name}`} size="md"><SellerForm s={s} logins={logins} taken={taken} /></Modal>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
