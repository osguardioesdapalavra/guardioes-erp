/**
 * Funcionários: o cadastro da pessoa (cargo, setor, contato, admissão).
 * - Acesso ao sistema é opcional: "Dar acesso" manda um convite com um papel; quando a pessoa aceita, o cadastro se liga
 *   ao usuário sozinho (pelo e-mail). O que ela vê e pode fazer é o PAPEL (Configurações › Equipe e papéis).
 * - "Também vende": cria o vendedor ligado a ele (Comercial › Vendedores), para meta e comissão.
 * - Desligar suspende o acesso na hora (o histórico fica).
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/server/db/client";
import { employees, invitations, memberships, orgMembers, roles, sellers } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { isValidCpf } from "@/server/lib/documentos";
import { audit } from "@/server/modules/audit/audit";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";
import { createInvitation, setMemberStatus } from "@/server/modules/access/team";
import { parseOrThrow } from "@/server/modules/identity/identity";

export const DEPARTMENTS = ["Produção", "Expedição", "Comercial", "Financeiro", "Administrativo", "Marketing", "Direção"] as const;
const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const date = z.string().trim().nullish().transform((v) => v || null).refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida.");

export const employeeSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome.").max(120),
  jobTitle: opt(80),
  department: opt(60),
  doc: z.string().nullish().transform((v) => (v ?? "").replace(/\D/g, "") || null).refine((v) => v === null || isValidCpf(v), "CPF inválido."),
  phone: z.string().nullish().transform((v) => (v ?? "").replace(/\D/g, "") || null).refine((v) => v === null || /^\d{10,13}$/.test(v), "Telefone com DDD."),
  email: z.string().trim().toLowerCase().nullish().transform((v) => v || null).refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido."),
  hiredOn: date,
  status: z.enum(["ativo", "afastado", "desligado"]).default("ativo"),
  leftOn: date,
  notes: opt(1000),
});
const dup = (e: unknown) => { const x = e as { code?: string; cause?: { code?: string } }; return x?.code === "23505" || x?.cause?.code === "23505"; };

/** Quem é membro e ainda não tem cadastro ganha um; cadastro sem usuário se liga ao membro com o mesmo e-mail. */
async function syncTx(tx: Tx, ctx: TenantCtx) {
  await tx.execute(sql`
    insert into erp.employees (org_id, name, email, user_id, job_title)
    select m.org_id, m.name, m.email, m.user_id, m.role_name from erp.org_members m
     where m.org_id = ${ctx.orgId} and m.status = 'active'
       and not exists (select 1 from erp.employees e where e.org_id = m.org_id and (e.user_id = m.user_id or lower(e.email::text) = lower(m.email::text)))`);
  await tx.execute(sql`
    update erp.employees e set user_id = m.user_id from erp.org_members m
     where e.org_id = ${ctx.orgId} and m.org_id = e.org_id and e.user_id is null and e.email is not null and lower(e.email::text) = lower(m.email::text)
       and not exists (select 1 from erp.employees x where x.org_id = e.org_id and x.user_id = m.user_id)`);
}

export async function listEmployees(actor: Actor) {
  return runAs(actor, "team.read", async (tx, ctx) => {
    await syncTx(tx, ctx);
    const rows = await tx.select().from(employees).orderBy(sql`case ${employees.status} when 'ativo' then 0 when 'afastado' then 1 else 2 end`, asc(employees.name));
    const members = await tx.select().from(orgMembers).where(eq(orgMembers.orgId, ctx.orgId));
    const invites = await tx.select({ email: invitations.email, roleName: roles.name, expiresAt: invitations.expiresAt }).from(invitations)
      .innerJoin(roles, eq(roles.id, invitations.roleId))
      .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), sql`${invitations.expiresAt} > now()`));
    const sl = await tx.select({ id: sellers.id, name: sellers.name, commissionPct: sellers.commissionPct }).from(sellers);
    return rows.map((e) => {
      const m = members.find((x) => x.userId === e.userId) ?? null;
      const inv = !m && e.email ? invites.find((i) => i.email.toLowerCase() === e.email!.toLowerCase()) ?? null : null;
      const access = m ? (m.status === "active" ? "ativo" : "suspenso") : inv ? "convidado" : "sem_acesso";
      return { e, member: m, invite: inv, access: access as "ativo" | "suspenso" | "convidado" | "sem_acesso", seller: sl.find((s) => s.id === e.sellerId) ?? null };
    });
  });
}

export async function saveEmployee(actor: Actor, id: string | null, input: z.input<typeof employeeSchema>) {
  const d = parseOrThrow(employeeSchema, input);
  const res = await runAs(actor, "team.manage", async (tx, ctx) => {
    let row;
    try {
      row = id ? (await tx.transaction((sp) => sp.update(employees).set(d).where(eq(employees.id, id)).returning()))[0]
        : (await tx.transaction((sp) => sp.insert(employees).values({ ...d, orgId: ctx.orgId }).returning()))[0];
    } catch (e) { if (dup(e)) throw new DomainError("conflict", "Já existe funcionário com esse CPF.", { doc: "Já cadastrado." }); throw e; }
    if (!row) throw new DomainError("not_found", "Funcionário não encontrado.");
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: id ? "employee.updated" : "employee.created", entityType: "employee", entityId: row.id,
      data: { name: d.name, jobTitle: d.jobTitle, department: d.department, status: d.status }, ip: actor.ip });
    // desligado ou afastado: o acesso ao sistema é suspenso na hora
    const [m] = row.userId && d.status !== "ativo"
      ? await tx.select({ id: memberships.id, status: memberships.status }).from(memberships).where(eq(memberships.userId, row.userId)) : [];
    return { row, suspend: m && m.status === "active" ? m.id : null };
  });
  if (res.suspend) await setMemberStatus(actor, res.suspend, "suspended");
  return res.row;
}

/** Dá acesso ao sistema: convite para o e-mail do funcionário com o papel escolhido. */
export async function inviteEmployee(actor: Actor, employeeId: string, roleId: string) {
  const emp = await runAs(actor, "team.manage", async (tx) => (await tx.select().from(employees).where(eq(employees.id, employeeId)))[0]);
  if (!emp) throw new DomainError("not_found", "Funcionário não encontrado.");
  if (!emp.email) throw new DomainError("validation", "Cadastre o e-mail do funcionário antes: o convite vai para ele.", { email: "Informe o e-mail." });
  if (emp.status !== "ativo") throw new DomainError("invalid_state", "Só funcionário ativo recebe acesso.");
  return createInvitation(actor, { email: emp.email, roleId });
}

/** "Também vende": cria o vendedor com os dados do funcionário e liga os dois. */
export async function makeSeller(actor: Actor, employeeId: string, input: { kind: "interno" | "externo"; commissionPct: string }) {
  return runAs(actor, "sales.manage", async (tx, ctx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).for("update");
    if (!emp) throw new DomainError("not_found", "Funcionário não encontrado.");
    if (emp.sellerId) throw new DomainError("conflict", "Este funcionário já é vendedor.");
    const pct = Number(String(input.commissionPct || "0").replace(",", "."));
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) throw new DomainError("validation", "Comissão entre 0% e 50%.");
    let s;
    try {
      [s] = await tx.transaction((sp) => sp.insert(sellers).values({ orgId: ctx.orgId, name: emp.name, kind: input.kind, email: emp.email, phone: emp.phone,
        doc: emp.doc, userId: emp.userId, commissionPct: pct.toFixed(2) }).returning());
    } catch (e) { if (dup(e)) throw new DomainError("conflict", "Já existe vendedor com esse nome. Ligue pelo cadastro do vendedor."); throw e; }
    await tx.update(employees).set({ sellerId: s.id }).where(eq(employees.id, emp.id));
    await audit(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "employee.seller", entityType: "employee", entityId: emp.id,
      data: { sellerId: s.id, kind: input.kind, pct }, ip: actor.ip });
    return s;
  });
}
