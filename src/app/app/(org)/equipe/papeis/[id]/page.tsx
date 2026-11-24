import Link from "next/link";
import { notFound } from "next/navigation";
import { rolePermissionsAction } from "@/app/actions/org";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { listRoles } from "@/server/modules/access/team";
import { can } from "@/server/modules/access/context";
import { PERMISSIONS, type Permission } from "@/server/modules/access/permissions";
import { requireTenant } from "@/server/web/session";

const GROUPS: { title: string; prefix: string[] }[] = [
  { title: "Fundação", prefix: ["org.", "company.", "team.", "roles.", "audit."] },
  { title: "Comercial", prefix: ["crm.", "catalog.", "sales."] },
  { title: "Estoque e compras", prefix: ["inventory.", "purchasing.", "costs."] },
  { title: "Fábrica 3D", prefix: ["engineering.", "production.", "quality.", "maintenance."] },
  { title: "Financeiro, fiscal e operação", prefix: ["finance.", "fiscal.", "shipping.", "integrations.", "reports."] },
];

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "team.read")) return <NoAccess />;
  const { id } = await params;
  const role = (await listRoles(t)).find((r) => r.id === id);
  if (!role) notFound();
  const edit = can(t, "roles.manage") && role.key !== "admin";
  const has = new Set(role.permissions);
  const keys = Object.keys(PERMISSIONS) as Permission[];
  return (
    <>
      <div className="crumbs"><Link href="/app/equipe">Equipe e papéis</Link> / {role.name}</div>
      <div className="page-head">
        <div><h1>{role.name}</h1><p>{role.description}</p></div>
      </div>
      {role.key === "admin" && <div className="alert warn" style={{ marginBottom: 14 }}>O Administrador sempre tem todas as permissões.</div>}
      <section className="card">
        <ActionForm action={rolePermissionsAction}>
          <input type="hidden" name="roleId" value={role.id} />
          {GROUPS.map((g) => (
            <fieldset key={g.title} disabled={!edit}>
              <legend>{g.title}</legend>
              <div className="checks">
                {keys.filter((k) => g.prefix.some((p) => k.startsWith(p))).map((k) => (
                  <label key={k} className="check">
                    <input type="checkbox" name="perm" value={k} defaultChecked={has.has(k)} />
                    <span>{PERMISSIONS[k]}<code>{k}</code></span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {edit && <div><Submit>Salvar permissões</Submit></div>}
          <p className="muted small">Permissões de módulos ainda em construção já podem ser definidas: valem assim que o módulo entrar.</p>
        </ActionForm>
      </section>
    </>
  );
}

