/**
 * Equipe: membros, convites e papéis.
 * Regras:
 * - Toda organização mantém pelo menos um Administrador ativo.
 * - Ninguém altera o próprio papel nem se suspende (evita perda acidental de acesso).
 * - Só quem tem roles.manage altera permissões; o papel Administrador não perde permissões.
 * - Convite vale 7 dias, é de uso único e só pode ser aceito pelo e-mail convidado.
 */
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { inScope, type Tx } from "@/server/db/client";
import { invitations, memberships, orgMembers, organizations, roles, sessions, users } from "@/server/db/schema";
import { DomainError, fromPg } from "@/server/lib/errors";
import { hashToken, newToken } from "@/server/lib/crypto";
import { audit } from "@/server/modules/audit/audit";
import { emailSchema, parseOrThrow, type RequestMeta, createUser, createSessionFor } from "@/server/modules/identity/identity";
import { appUrl, sendMail } from "@/server/modules/identity/mailer";
import { runAs, type Actor } from "./context";
import { ALL_PERMISSIONS, isPermission, PROTECTED_ROLE } from "./permissions";

const INVITE_DAYS = 7;

export async function listMembers(actor: Actor) {
  return runAs(actor, "team.read", (tx) => tx.select().from(orgMembers)
    .where(eq(orgMembers.orgId, actor.orgId)).orderBy(asc(orgMembers.name)));
}

export async function listRoles(actor: Actor) {
  return runAs(actor, null, async (tx) => {
    const rs = await tx.select().from(roles).where(eq(roles.orgId, actor.orgId)).orderBy(asc(roles.name));
    const counts = await tx.select({ roleId: memberships.roleId, n: sql<number>`count(*)::int` })
      .from(memberships).where(and(eq(memberships.orgId, actor.orgId), eq(memberships.status, "active")))
      .groupBy(memberships.roleId);
    const byRole = new Map(counts.map((c) => [c.roleId, c.n]));
    return rs.map((r) => ({ ...r, memberCount: byRole.get(r.id) ?? 0 }));
  });
}

async function activeAdmins(tx: Tx, orgId: string) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.status, "active"), eq(roles.key, PROTECTED_ROLE)));
  return n;
}

async function memberWithRole(tx: Tx, membershipId: string) {
  // FOR UPDATE: duas alterações simultâneas não deixam a organização sem administrador
  await tx.execute(sql`select id from erp.memberships where org_id = erp.current_org_id() for update`);
  const [m] = await tx.select({ m: memberships, roleKey: roles.key }).from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId)).where(eq(memberships.id, membershipId)).limit(1);
  if (!m) throw new DomainError("not_found", "Membro não encontrado.");
  return m;
}

export async function changeMemberRole(actor: Actor, membershipId: string, roleId: string) {
  return runAs(actor, "team.manage", async (tx) => {
    const { m, roleKey } = await memberWithRole(tx, membershipId);
    if (m.userId === actor.userId) throw new DomainError("invalid_state", "Você não pode alterar o seu próprio papel.");
    const [target] = await tx.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!target) throw new DomainError("not_found", "Papel não encontrado.");
    if (roleKey === PROTECTED_ROLE && target.key !== PROTECTED_ROLE && m.status === "active" && (await activeAdmins(tx, actor.orgId)) <= 1) {
      throw new DomainError("invalid_state", "A organização precisa de pelo menos um Administrador ativo.");
    }
    await tx.update(memberships).set({ roleId }).where(eq(memberships.id, membershipId));
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "team.role_changed", entityType: "membership",
      entityId: membershipId, ip: actor.ip, data: { userId: m.userId, de: roleKey, para: target.key } });
  });
}

export async function setMemberStatus(actor: Actor, membershipId: string, status: "active" | "suspended") {
  return runAs(actor, "team.manage", async (tx) => {
    const { m, roleKey } = await memberWithRole(tx, membershipId);
    if (m.userId === actor.userId) throw new DomainError("invalid_state", "Você não pode suspender a si mesmo.");
    if (status === "suspended" && roleKey === PROTECTED_ROLE && m.status === "active" && (await activeAdmins(tx, actor.orgId)) <= 1) {
      throw new DomainError("invalid_state", "A organização precisa de pelo menos um Administrador ativo.");
    }
    await tx.update(memberships).set({ status }).where(eq(memberships.id, membershipId));
    if (status === "suspended") {
      // encerra o acesso imediato a esta organização nas sessões do membro
      await tx.update(sessions).set({ activeOrgId: null })
        .where(and(eq(sessions.userId, m.userId), eq(sessions.activeOrgId, actor.orgId)));
    }
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId,
      action: status === "suspended" ? "team.member_suspended" : "team.member_reactivated",
      entityType: "membership", entityId: membershipId, ip: actor.ip, data: { userId: m.userId } });
  });
}

// ----------------------------------------------------------------- papéis
export async function updateRolePermissions(actor: Actor, roleId: string, permissions: string[]) {
  const unknown = permissions.filter((p) => !isPermission(p));
  if (unknown.length) throw new DomainError("validation", `Permissões desconhecidas: ${unknown.join(", ")}`);
  const perms = [...new Set(permissions)].sort();
  return runAs(actor, "roles.manage", async (tx) => {
    const [r] = await tx.select().from(roles).where(eq(roles.id, roleId)).limit(1).for("update");
    if (!r) throw new DomainError("not_found", "Papel não encontrado.");
    if (r.key === PROTECTED_ROLE && perms.length !== ALL_PERMISSIONS.length) {
      throw new DomainError("invalid_state", "O papel Administrador sempre tem todas as permissões.");
    }
    await tx.update(roles).set({ permissions: perms }).where(eq(roles.id, roleId));
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "roles.permissions_changed", entityType: "role",
      entityId: roleId, ip: actor.ip, data: {
        papel: r.key,
        adicionadas: perms.filter((p) => !r.permissions.includes(p)),
        removidas: r.permissions.filter((p) => !perms.includes(p)),
      } });
  });
}

// ---------------------------------------------------------------- convites
const inviteSchema = z.object({ email: emailSchema, roleId: z.uuid("Escolha um papel.") });

export async function createInvitation(actor: Actor, input: { email: string; roleId: string }) {
  const { email, roleId } = parseOrThrow(inviteSchema, input);
  const token = newToken();
  const result = await runAs(actor, "team.manage", async (tx, ctx) => {
    const [r] = await tx.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!r) throw new DomainError("not_found", "Papel não encontrado.");
    if (r.key === PROTECTED_ROLE && !ctx.permissions.has("roles.manage")) {
      throw new DomainError("forbidden", "Só administradores convidam outros administradores.");
    }
    const [already] = await tx.select({ id: orgMembers.membershipId }).from(orgMembers)
      .where(and(eq(orgMembers.orgId, actor.orgId), eq(orgMembers.email, email))).limit(1);
    if (already) throw new DomainError("conflict", "Essa pessoa já faz parte da equipe.");
    try {
      const [inv] = await tx.insert(invitations).values({
        orgId: actor.orgId, email, roleId, tokenHash: hashToken(token), invitedBy: actor.userId,
        expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5),
      }).returning({ id: invitations.id });
      const [org] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, actor.orgId));
      const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, actor.userId));
      await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "team.invited", entityType: "invitation",
        entityId: inv.id, ip: actor.ip, data: { email, papel: r.key } });
      return { id: inv.id, orgName: org.name, inviter: me.name, roleName: r.name };
    } catch (e) { fromPg(e, "Já existe um convite pendente para esse e-mail."); }
  });
  const link = appUrl(`/convite?token=${token}`);
  await sendMail({
    to: email,
    subject: `${result!.inviter} convidou você para ${result!.orgName}`,
    text: `Você foi convidado(a) como ${result!.roleName}. Para aceitar (válido por ${INVITE_DAYS} dias):\n\n${link}`,
  });
  return { id: result!.id, link };
}

export async function listInvitations(actor: Actor) {
  return runAs(actor, "team.read", (tx) => tx.select({
    id: invitations.id, email: invitations.email, roleName: roles.name, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt,
  }).from(invitations).innerJoin(roles, eq(roles.id, invitations.roleId))
    .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date())))
    .orderBy(asc(invitations.email)));
}

export async function revokeInvitation(actor: Actor, invitationId: string) {
  return runAs(actor, "team.manage", async (tx) => {
    const r = await tx.update(invitations).set({ revokedAt: new Date() })
      .where(and(eq(invitations.id, invitationId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning({ email: invitations.email });
    if (!r.length) throw new DomainError("not_found", "Convite não encontrado ou já encerrado.");
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "team.invite_revoked", entityType: "invitation",
      entityId: invitationId, ip: actor.ip, data: { email: r[0].email } });
  });
}

type InvitationView = { id: string; org_id: string; org_name: string; email: string; role_id: string; role_name: string;
  expires_at: Date; accepted_at: Date | null; revoked_at: Date | null };

export async function findInvitation(token: string) {
  if (!token) return null;
  const rows = await inScope({}, (tx) => tx.execute(sql`select * from erp.invitation_by_token(${hashToken(token)})`)) as unknown as InvitationView[];
  const inv = rows[0];
  if (!inv) return null;
  const valid = !inv.accepted_at && !inv.revoked_at && new Date(inv.expires_at) > new Date();
  return { id: inv.id, orgId: inv.org_id, orgName: inv.org_name, email: inv.email, roleName: inv.role_name, roleId: inv.role_id, valid };
}

/**
 * Aceita o convite. Se o e-mail ainda não tem conta, cria a conta (nome + senha).
 * Se já tem, exige que a pessoa esteja logada com esse mesmo e-mail.
 */
export async function acceptInvitation(token: string, opts: {
  sessionUser?: { id: string; email: string } | null;
  newAccount?: { name: string; password: string } | null;
}, meta: RequestMeta) {
  const inv = await findInvitation(token);
  if (!inv || !inv.valid) throw new DomainError("invalid_state", "Convite inválido, expirado ou já utilizado.");

  let userId: string;
  if (opts.sessionUser) {
    if (opts.sessionUser.email.toLowerCase() !== inv.email.toLowerCase()) {
      throw new DomainError("forbidden", `Este convite é para ${inv.email}. Entre com essa conta para aceitar.`);
    }
    userId = opts.sessionUser.id;
  } else {
    if (!opts.newAccount) throw new DomainError("unauthenticated", "Entre na sua conta para aceitar o convite.");
    const u = await inScope({}, (tx) => createUser(tx, { ...opts.newAccount!, email: inv.email }));
    userId = u!.id;
  }

  await inScope({ userId, orgId: inv.orgId }, async (tx) => {
    const r = await tx.update(invitations).set({ acceptedAt: new Date(), acceptedBy: userId })
      .where(and(eq(invitations.id, inv.id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning({ id: invitations.id });
    if (!r.length) throw new DomainError("invalid_state", "Convite já utilizado.");
    try {
      await tx.insert(memberships).values({ orgId: inv.orgId, userId, roleId: inv.roleId });
    } catch (e) { fromPg(e, "Você já faz parte desta organização."); }
    await audit(tx, { orgId: inv.orgId, actorUserId: userId, action: "team.invite_accepted", entityType: "invitation",
      entityId: inv.id, ip: meta.ip, data: { email: inv.email } });
  });

  const session = opts.sessionUser ? null : await createSessionFor(userId, meta, inv.orgId);
  return { orgId: inv.orgId, userId, session };
}


