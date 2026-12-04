import Link from "next/link";
import { inviteAction, memberRoleAction, memberStatusAction, revokeInviteAction } from "@/app/actions/org";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { listInvitations, listMembers, listRoles } from "@/server/modules/access/team";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Equipe" };


export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "team.read")) return <NoAccess />;
  const [members, invites, roles] = await Promise.all([listMembers(t), listInvitations(t), listRoles(t)]);
  const manage = can(t, "team.manage");
  const fmt = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone }).format(d);
  const roleOptions = roles.filter((r) => r.key !== "admin" || can(t, "roles.manage"))
    .map((r) => ({ value: r.id, label: r.name }));
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Equipe e papéis</div>
      <div className="page-head">
        <div>
          <h1>Equipe e papéis</h1>
          <p>Cada pessoa entra com um papel. O papel define o que ela vê e pode fazer, e muda na hora.</p>
        </div>
      </div>

      <section className="card">
        <div className="card-head"><h2>Membros</h2><span className="muted small">{members.filter((m) => m.status === "active").length} ativo(s)</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Pessoa</th><th>Papel</th><th>Situação</th>{manage && <th aria-label="Ações" />}</tr></thead>
            <tbody>
              {members.map((m) => {
                const me = m.userId === t.userId;
                return (
                  <tr key={m.membershipId}>
                    <td><b>{m.name}</b>{me && <span className="badge info" style={{ marginLeft: 6 }}>você</span>}<span className="sub">{m.email}</span></td>
                    <td>
                      {manage && !me ? (
                        <ActionForm action={memberRoleAction} className="row">
                          <input type="hidden" name="membershipId" value={m.membershipId} />
                          <label className="sr-only" htmlFor={`r-${m.membershipId}`}>Papel de {m.name}</label>
                          <select id={`r-${m.membershipId}`} name="roleId" defaultValue={m.roleId} style={{ width: "auto", minHeight: 34, padding: "4px 8px" }}>
                            {roleOptions.some((o) => o.value === m.roleId) ? null : <option value={m.roleId}>{m.roleName}</option>}
                            {roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <Submit className="btn btn-ghost btn-sm" pendingText="…">Alterar</Submit>
                        </ActionForm>
                      ) : m.roleName}
                    </td>
                    <td>{m.status === "active" ? <span className="badge ok">Ativo</span> : <span className="badge danger">Suspenso</span>}</td>
                    {manage && (
                      <td style={{ textAlign: "right" }}>
                        {!me && (
                          <ActionForm action={memberStatusAction} className="row" style={{ justifyContent: "flex-end" }}
                            confirm={m.status === "active" ? `Suspender ${m.name}? O acesso é cortado imediatamente.` : undefined}>
                            <input type="hidden" name="membershipId" value={m.membershipId} />
                            <input type="hidden" name="status" value={m.status === "active" ? "suspended" : "active"} />
                            <Submit className={m.status === "active" ? "btn btn-danger btn-sm" : "btn btn-ghost btn-sm"} pendingText="…">
                              {m.status === "active" ? "Suspender" : "Reativar"}
                            </Submit>
                          </ActionForm>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        {manage && (
          <section className="card">
            <div className="card-head"><h2>Convidar</h2></div>
            <ActionForm action={inviteAction} resetOnOk inline>
              <Field name="email" label="E-mail" type="email" required />
              <SelectField name="roleId" label="Papel" options={roleOptions}
                defaultValue={roles.find((r) => r.key === "operador_producao")?.id} />
              <div><Submit pendingText="Enviando…">Enviar convite</Submit></div>
              <p className="muted small">O convite vale 7 dias e só pode ser aceito pelo e-mail informado.</p>
            </ActionForm>
          </section>
        )}
        <section className="card">
          <div className="card-head"><h2>Convites pendentes</h2></div>
          {invites.length === 0 ? <p className="muted">Nenhum convite pendente.</p> : (
            <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {invites.map((i) => (
                <li key={i.id} className="row" style={{ justifyContent: "space-between" }}>
                  <span><b>{i.email}</b><span className="sub muted small"> {i.roleName} · vence {fmt(i.expiresAt)}</span></span>
                  {manage && (
                    <ActionForm action={revokeInviteAction} className="row" confirm="Cancelar este convite?">
                      <input type="hidden" name="id" value={i.id} />
                      <Submit className="btn btn-ghost btn-sm" pendingText="…">Cancelar</Submit>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Papéis</h2><span className="muted small">{roles.length} papéis</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Papel</th><th>Permissões</th><th>Pessoas</th><th aria-label="Ações" /></tr></thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b><span className="sub">{r.description}</span></td>
                  <td>{r.permissions.length}</td>
                  <td>{r.memberCount}</td>
                  <td style={{ textAlign: "right" }}>
                    <Link className="btn btn-ghost btn-sm" href={`/app/equipe/papeis/${r.id}`}>{can(t, "roles.manage") ? "Editar" : "Ver"}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
