import Link from "next/link";
import { createSupplierAction, updateSupplierAction } from "@/app/actions/purchasing";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { listSuppliers } from "@/server/modules/purchasing/purchasing";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Fornecedores" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "purchasing.read")) return <NoAccess />;
  const rows = await listSuppliers(t);
  const manage = can(t, "purchasing.manage");
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Fornecedores</div>
      <div className="page-head"><div><h1>Fornecedores</h1>
        <p>Quem vende para você. Ao importar o XML, o fornecedor é criado sozinho pelo CNPJ.</p></div></div>
      <div className="grid grid-2">
        <section className="card">
          <div className="card-head"><h2>Cadastrados</h2></div>
          {rows.length === 0 ? <div className="empty"><h3>Nenhum fornecedor ainda</h3></div> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Nome</th><th>Notas lançadas</th><th>Total comprado</th></tr></thead>
              <tbody>{rows.map(({ s, purchases, spent }) => (
                <tr key={s.id}>
                  <td>{manage ? (
                    <details><summary><b>{s.name}</b>{s.doc && <span className="sub">{s.doc}</span>}</summary>
                      <ActionForm action={updateSupplierAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <Field name="name" label="Nome" defaultValue={s.name} required />
                        <Field name="doc" label="CNPJ ou CPF" defaultValue={s.doc ?? ""} />
                        <Field name="email" label="E-mail" type="email" defaultValue={s.email ?? ""} />
                        <Field name="phone" label="Telefone" defaultValue={s.phone ?? ""} />
                        <Field name="notes" label="Observações" defaultValue={s.notes ?? ""} />
                        <Submit>Salvar</Submit>
                      </ActionForm>
                    </details>) : <><b>{s.name}</b>{s.doc && <span className="sub">{s.doc}</span>}</>}</td>
                  <td>{purchases}</td>
                  <td className="money">{formatBRL(parseMoney(spent))}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </section>
        {manage && (
          <section className="card">
            <div className="card-head"><h2>Novo fornecedor</h2></div>
            <ActionForm action={createSupplierAction} resetOnOk>
              <Field name="name" label="Nome" required placeholder="Ex.: Gráfica do Bairro" />
              <Field name="doc" label="CNPJ ou CPF" help="Opcional. Só números." />
              <Field name="email" label="E-mail" type="email" />
              <Field name="phone" label="Telefone" />
              <Field name="notes" label="Observações" />
              <Submit>Cadastrar</Submit>
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}

