import Link from "next/link";
import { employeeAccessAction, employeeRoleAction, inviteEmployeeAction, makeSellerAction, saveEmployeeAction } from "@/app/actions/employees";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { menuFor } from "@/server/modules/access/menu";
import { listRoles } from "@/server/modules/access/team";
import { DEPARTMENTS, listEmployees } from "@/server/modules/workspace/employees";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Funcionários" };
type Row = Awaited<ReturnType<typeof listEmployees>>[number];
const ACCESS = { ativo: ["Com acesso", "ok"], suspenso: ["Acesso suspenso", "danger"], convidado: ["Convite enviado", "warn"], sem_acesso: ["Sem acesso", ""] } as const;

function EmployeeForm({ r }: { r?: Row }) {
  const e = r?.e;
  return (
    <ActionForm action={saveEmployeeAction}>
      {e && <input type="hidden" name="id" value={e.id} />}
      <Field name="name" label="Nome" required defaultValue={e?.name} />
      <div className="grid grid-2">
        <Field name="jobTitle" label="Cargo" defaultValue={e?.jobTitle ?? ""} placeholder="Ex.: Operador de impressão" />
        <div className="field"><label htmlFor={`dep-${e?.id ?? "novo"}`}>Setor</label>
          <input id={`dep-${e?.id ?? "novo"}`} name="department" list="setores" defaultValue={e?.department ?? ""} />
          <datalist id="setores">{DEPARTMENTS.map((d) => <option key={d} value={d} />)}</datalist></div>
      </div>
      <div className="grid grid-2">
        <Field name="email" label="E-mail" type="email" defaultValue={e?.email ?? ""} help="Necessário para dar acesso ao sistema." />
        <Field name="phone" label="Telefone / WhatsApp" inputMode="tel" defaultValue={e?.phone ?? ""} />
      </div>
      <div className="grid grid-3">
        <Field name="doc" label="CPF" inputMode="numeric" defaultValue={e?.doc ?? ""} />
        <Field name="hiredOn" label="Admissão" type="date" defaultValue={e?.hiredOn ?? ""} />
        <SelectField name="status" label="Situação" defaultValue={e?.status ?? "ativo"}
          options={[{ value: "ativo", label: "Ativo" }, { value: "afastado", label: "Afastado" }, { value: "desligado", label: "Desligado" }]} />
      </div>
      {e && <Field name="leftOn" label="Data de saída (se desligado)" type="date" defaultValue={e.leftOn ?? ""} />}
      <Field name="notes" label="Observações" defaultValue={e?.notes ?? ""} />
      <p className="muted small">Afastado ou desligado tem o acesso ao sistema suspenso na hora. O histórico do que ele fez continua.</p>
      <div><Submit>{e ? "Salvar" : "Cadastrar funcionário"}</Submit></div>
    </ActionForm>
  );
}

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "team.read")) return <NoAccess />;
  const [rows, roles] = await Promise.all([listEmployees(t), listRoles(t)]);
  const manage = can(t, "team.manage");
  const roleOpts = roles.filter((r) => r.key !== "admin" || can(t, "roles.manage")).map((r) => ({ value: r.id, label: r.name }));
  const sees = (roleId: string) => {
    const perms = new Set(roles.find((r) => r.id === roleId)?.permissions ?? []);
    return menuFor((p) => perms.has(p)).flatMap((g) => g.items).map((i) => i.label).join(", ");
  };
  const fmt = (d: string | null) => (d ? d.split("-").reverse().join("/") : null);
  return (
    <>
      <div className="crumbs"><Link href="/app/cadastros">Cadastros</Link> / Funcionários</div>
      <div className="page-head">
        <div><h1>Funcionários</h1><p>Quem trabalha com você. Dê acesso ao sistema escolhendo um papel: a pessoa só vê o que o papel permite.
          Os papéis e as permissões ficam em <Link href="/app/equipe">Configurações › Equipe e papéis</Link>.</p></div>
        {manage && <Modal trigger="Novo funcionário" triggerClass="btn btn-accent" title="Novo funcionário" size="md"><EmployeeForm /></Modal>}
      </div>
      <section className="card">
        {rows.length === 0 ? <div className="empty"><h3>Nenhum funcionário</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Funcionário</th><th>Setor</th><th>Acesso ao sistema</th><th>Vende?</th><th>Contato</th><th /></tr></thead>
            <tbody>{rows.map((r) => {
              const me = r.e.userId === t.userId;
              return (
                <tr key={r.e.id} style={r.e.status === "desligado" ? { opacity: 0.55 } : undefined}>
                  <td><b>{r.e.name}</b>{me && <span className="badge info" style={{ marginLeft: 6 }}>você</span>}
                    {r.e.status !== "ativo" && <span className="badge" style={{ marginLeft: 6 }}>{r.e.status}</span>}
                    <div className="muted small">{[r.e.jobTitle, r.e.hiredOn && `desde ${fmt(r.e.hiredOn)}`].filter(Boolean).join(" · ")}</div></td>
                  <td>{r.e.department ?? <span className="muted">—</span>}</td>
                  <td><span className={`badge ${ACCESS[r.access][1]}`}>{ACCESS[r.access][0]}</span>
                    {r.member && <div className="small"><b>{r.member.roleName}</b><div className="muted small" title="O que aparece no menu dele">vê: {sees(r.member.roleId)}</div></div>}
                    {r.invite && <div className="muted small">como {r.invite.roleName}</div>}</td>
                  <td>{r.seller ? <Link href="/app/comercial/vendedores">Sim · {r.seller.commissionPct.replace(".", ",")}%</Link> : <span className="muted">Não</span>}</td>
                  <td className="small">{[r.e.phone, r.e.email].filter(Boolean).join(" · ") || "—"}</td>
                  <td>{manage && (
                    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <Modal trigger="Editar" triggerClass="btn btn-ghost btn-sm" title={`Editar ${r.e.name}`} size="md"><EmployeeForm r={r} /></Modal>
                      {r.access === "sem_acesso" && r.e.status === "ativo" && (
                        <Modal trigger="Dar acesso" triggerClass="btn btn-ghost btn-sm" title={`Acesso ao sistema · ${r.e.name}`} size="md">
                          <ActionForm action={inviteEmployeeAction} inline>
                            <input type="hidden" name="id" value={r.e.id} />
                            {!r.e.email && <div className="alert warn">Cadastre o e-mail dele primeiro (Editar).</div>}
                            <SelectField name="roleId" label="Papel" options={roleOpts} defaultValue={roles.find((x) => x.key === "operador_producao")?.id} />
                            <p className="muted small">O convite vai para {r.e.email ?? "o e-mail do funcionário"}. O papel define as telas e o que ele pode alterar; dá para mudar depois.</p>
                            <div><Submit>Liberar acesso</Submit></div>
                          </ActionForm>
                        </Modal>
                      )}
                      {r.member && !me && (
                        <Modal trigger="Acesso" triggerClass="btn btn-ghost btn-sm" title={`Acesso · ${r.e.name}`} size="md">
                          <ActionForm action={employeeRoleAction}>
                            <input type="hidden" name="membershipId" value={r.member.membershipId} />
                            <SelectField name="roleId" label="Papel" options={roleOpts} defaultValue={r.member.roleId} />
                            <div><Submit>Trocar papel</Submit></div>
                          </ActionForm>
                          <hr />
                          <ActionForm action={employeeAccessAction}>
                            <input type="hidden" name="membershipId" value={r.member.membershipId} />
                            <input type="hidden" name="status" value={r.member.status === "active" ? "suspended" : "active"} />
                            <Submit className={r.member.status === "active" ? "btn btn-danger" : "btn btn-primary"}>{r.member.status === "active" ? "Suspender acesso" : "Reativar acesso"}</Submit>
                          </ActionForm>
                        </Modal>
                      )}
                      {!r.seller && can(t, "sales.manage") && r.e.status === "ativo" && (
                        <Modal trigger="Também vende" triggerClass="btn btn-ghost btn-sm" title={`${r.e.name} como vendedor`} size="md">
                          <ActionForm action={makeSellerAction}>
                            <input type="hidden" name="id" value={r.e.id} />
                            <div className="grid grid-2">
                              <SelectField name="kind" label="Tipo" options={[{ value: "interno", label: "Interno" }, { value: "externo", label: "Externo" }]} />
                              <Field name="commissionPct" label="Comissão (%)" inputMode="decimal" defaultValue="0" />
                            </div>
                            <div><Submit>Criar vendedor</Submit></div>
                          </ActionForm>
                        </Modal>
                      )}
                    </div>
                  )}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
