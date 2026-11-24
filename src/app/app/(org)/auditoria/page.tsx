import Link from "next/link";
import { inArray } from "drizzle-orm";
import { NoAccess } from "@/app/ui/no-access";
import { runAs, can } from "@/server/modules/access/context";
import { listAudit } from "@/server/modules/audit/audit";
import { orgMembers } from "@/server/db/schema";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Auditoria" };

const LABELS: Record<string, string> = {
  "org.created": "Criou a organização", "org.updated": "Alterou a organização",
  "company.created": "Cadastrou empresa", "company.updated": "Alterou empresa",
  "company.archived": "Arquivou empresa", "company.restored": "Reativou empresa",
  "unit.created": "Cadastrou unidade", "unit.archived": "Arquivou unidade", "unit.restored": "Reativou unidade",
  "team.invited": "Convidou", "team.invite_revoked": "Cancelou convite", "team.invite_accepted": "Aceitou convite",
  "team.role_changed": "Alterou papel", "team.member_suspended": "Suspendeu membro", "team.member_reactivated": "Reativou membro",
  "roles.permissions_changed": "Alterou permissões de papel",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ antes?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "audit.read")) return <NoAccess />;
  const { antes } = await searchParams;
  const before = antes && /^\d+$/.test(antes) ? Number(antes) : undefined;
  const { rows, nextCursor, names } = await runAs(t, "audit.read", async (tx) => {
    const page = await listAudit(tx, { before, limit: 50 });
    const ids = [...new Set(page.rows.map((r) => r.actorUserId).filter(Boolean))] as string[];
    const people = ids.length ? await tx.select({ id: orgMembers.userId, name: orgMembers.name }).from(orgMembers)
      .where(inArray(orgMembers.userId, ids)) : [];
    return { ...page, names: new Map(people.map((p) => [p.id, p.name])) };
  });
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: t.timezone });
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Auditoria</div>
      <div className="page-head">
        <div>
          <h1>Auditoria</h1>
          <p>Registro permanente de quem fez o quê e quando. Ninguém consegue alterar ou apagar estas linhas.</p>
        </div>
      </div>
      {rows.length === 0 ? <div className="empty"><p>Nenhum registro ainda.</p></div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Detalhes</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{fmt.format(r.at)}</td>
                  <td>{r.actorUserId ? names.get(r.actorUserId) ?? "Ex-membro" : "Sistema"}</td>
                  <td><b>{LABELS[r.action] ?? r.action}</b><span className="sub mono">{r.entityType} {r.entityId?.slice(0, 8)}</span></td>
                  <td><code style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{Object.keys(r.data).length ? JSON.stringify(r.data) : "—"}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        {before && <Link className="btn btn-ghost btn-sm" href="/app/auditoria">Mais recentes</Link>}
        {nextCursor && <Link className="btn btn-ghost btn-sm" href={`/app/auditoria?antes=${nextCursor}`}>Mais antigos</Link>}
      </div>
    </>
  );
}

