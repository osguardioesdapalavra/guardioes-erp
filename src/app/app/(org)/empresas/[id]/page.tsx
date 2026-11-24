import Link from "next/link";
import { notFound } from "next/navigation";
import { archiveCompanyAction, archiveUnitAction, createUnitAction, updateCompanyAction } from "@/app/actions/org";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { getCompany } from "@/server/modules/organizations/organizations";
import { can } from "@/server/modules/access/context";
import { isDomainError } from "@/server/lib/errors";
import { UFS } from "@/server/lib/documentos";
import { requireTenant } from "@/server/web/session";
import { NoAccess } from "@/app/ui/no-access";
import { CompanyFields } from "../company-form";

const KINDS = [
  { value: "fabrica", label: "Fábrica / ateliê" }, { value: "deposito", label: "Depósito" },
  { value: "loja", label: "Loja / ponto de venda" }, { value: "escritorio", label: "Escritório" }, { value: "outro", label: "Outro" },
];

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "company.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const c = await getCompany(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const manage = can(t, "company.manage");
  const kind = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;
  return (
    <>
      <div className="crumbs"><Link href="/app/empresas">Empresas</Link> / {c.legalName}</div>
      <div className="page-head">
        <div>
          <h1>{c.legalName}</h1>
          <p>{c.cnpjFormatado ? <span className="mono">{c.cnpjFormatado}</span> : "Sem CNPJ cadastrado"}
            {c.archivedAt && <> · <span className="badge warn">Arquivada</span></>}</p>
        </div>
        {manage && (
          <ActionForm action={archiveCompanyAction} className="row"
            confirm={c.archivedAt ? undefined : "Arquivar esta empresa? Ela some das listas, mas o histórico é mantido."}>
            <input type="hidden" name="id" value={c.id} />
            <input type="hidden" name="archived" value={c.archivedAt ? "0" : "1"} />
            <Submit className={c.archivedAt ? "btn btn-ghost btn-sm" : "btn btn-danger btn-sm"} pendingText="…">
              {c.archivedAt ? "Reativar empresa" : "Arquivar empresa"}
            </Submit>
          </ActionForm>
        )}
      </div>

      <section className="card">
        <div className="card-head"><h2>Unidades</h2><span className="muted small">{c.units.length} cadastrada(s)</span></div>
        {c.units.length === 0 ? (
          <div className="empty" style={{ padding: 18 }}><p>Nenhuma unidade. Cadastre onde a empresa fabrica, guarda ou vende.</p></div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Unidade</th><th>Tipo</th><th>Local</th>{manage && <th aria-label="Ações" />}</tr></thead>
              <tbody>
                {c.units.map((u) => (
                  <tr key={u.id} className={u.archivedAt ? "archived" : undefined}>
                    <td><b>{u.name}</b>{u.archivedAt && <> <span className="badge warn">Arquivada</span></>}</td>
                    <td>{kind(u.kind)}</td>
                    <td>{[u.city, u.uf].filter(Boolean).join("/") || "—"}</td>
                    {manage && (
                      <td style={{ textAlign: "right" }}>
                        <ActionForm action={archiveUnitAction} className="row" style={{ justifyContent: "flex-end" }}>
                          <input type="hidden" name="id" value={u.id} />
                          <input type="hidden" name="companyId" value={c.id} />
                          <input type="hidden" name="archived" value={u.archivedAt ? "0" : "1"} />
                          <Submit className="btn btn-ghost btn-sm" pendingText="…">{u.archivedAt ? "Reativar" : "Arquivar"}</Submit>
                        </ActionForm>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {manage && !c.archivedAt && (
          <details style={{ marginTop: 14 }}>
            <summary className="btn btn-ghost btn-sm">Adicionar unidade</summary>
            <ActionForm action={createUnitAction} resetOnOk style={{ marginTop: 12 }}>
              <input type="hidden" name="companyId" value={c.id} />
              <div className="grid grid-2">
                <Field name="name" label="Nome" required placeholder="Ex.: Ateliê Itajaí" />
                <SelectField name="kind" label="Tipo" options={KINDS} defaultValue="fabrica" />
              </div>
              <div className="grid grid-2">
                <Field name="city" label="Cidade" />
                <SelectField name="uf" label="UF" options={[{ value: "", label: "—" }, ...UFS.map((u) => ({ value: u, label: u }))]} />
              </div>
              <div><Submit>Adicionar</Submit></div>
            </ActionForm>
          </details>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h2>Dados da empresa</h2></div>
        {manage ? (
          <ActionForm action={updateCompanyAction}>
            <input type="hidden" name="id" value={c.id} />
            <CompanyFields c={c} />
            <div><Submit>Salvar alterações</Submit></div>
          </ActionForm>
        ) : (
          <dl className="grid grid-2">
            <div><dt className="muted small">Nome fantasia</dt><dd>{c.tradeName ?? "—"}</dd></div>
            <div><dt className="muted small">Inscrição estadual</dt><dd>{c.stateReg ?? "—"}</dd></div>
          </dl>
        )}
      </section>
    </>
  );
}

