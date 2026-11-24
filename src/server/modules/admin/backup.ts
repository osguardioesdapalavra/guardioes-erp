/**
 * Backup da organização (o Supabase gratuito não guarda cópia diária): todas as tabelas com org_id,
 * lidas pela RLS (só a organização de quem pede). Fora: convites e chaves de idempotência (segredos/efêmeros).
 */
import { sql } from "drizzle-orm";
import { runAs, type Actor } from "@/server/modules/access/context";
import { audit } from "@/server/modules/audit/audit";

const SKIP = new Set(["invitations", "idempotency_keys"]);

export async function exportOrgBackup(actor: Actor) {
  return runAs(actor, "org.manage", async (tx, ctx) => {
    const tabs = await tx.execute(sql`
      select c.table_name from information_schema.columns c join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
       where c.table_schema = 'erp' and c.column_name = 'org_id' order by c.table_name`) as unknown as { table_name: string }[];
    const data: Record<string, unknown[]> = {};
    for (const { table_name: t } of tabs) {
      if (SKIP.has(t) || !/^[a-z_]+$/.test(t)) continue;
      data[t] = await tx.execute(sql.raw(`select * from erp.${t}`)) as unknown as unknown[];
    }
    const [{ name }] = await tx.execute(sql`select name from erp.organizations where id = ${ctx.orgId}`) as unknown as { name: string }[];
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "org.backup.downloaded", entityType: "organization", entityId: ctx.orgId,
      data: { tables: Object.keys(data).length }, ip: actor.ip });
    return { formato: "erp-backup-v1", geradoEm: new Date().toISOString(), organizacao: { id: ctx.orgId, name }, tabelas: data };
  });
}

