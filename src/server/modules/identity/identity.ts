/**
 * Identidade: contas, login, sessões e recuperação de senha.
 * Regras:
 * - Mensagens de erro de login não revelam se o e-mail existe.
 * - 5 falhas por e-mail ou 30 por IP em 15 min bloqueiam novas tentativas.
 * - Sessões expiram em 30 dias (renovadas com o uso) e podem ser revogadas.
 * - Trocar ou redefinir a senha encerra as demais sessões.
 */
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { inScope, type Tx } from "@/server/db/client";
import { authAttempts, memberships, passwordResets, sessions, users } from "@/server/db/schema";
import { DomainError, fromPg } from "@/server/lib/errors";
import { dummyVerify, hashPassword, hashToken, newToken, verifyPassword } from "@/server/lib/crypto";
import { audit } from "@/server/modules/audit/audit";
import { appUrl, sendMail } from "./mailer";

export const SESSION_DAYS = 30;
const RESET_MINUTES = 60;
const LIMIT_WINDOW_MIN = 15, LIMIT_EMAIL = 5, LIMIT_IP = 30;

const COMMON = new Set(["1234567890", "12345678910", "senha12345", "password123", "qwertyuiop", "guardioes123"]);

export const passwordSchema = z.string()
  .min(10, "A senha precisa ter pelo menos 10 caracteres.")
  .max(200, "Senha longa demais.")
  .refine((p) => !COMMON.has(p.toLowerCase()), "Essa senha é muito comum. Escolha outra.")
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "Use letras e números.");

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email("E-mail inválido."));
export const nameSchema = z.string().trim().min(2, "Informe seu nome.").max(120);

export type RequestMeta = { ip?: string | null; userAgent?: string | null };

export function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join(".") || "_"] ??= i.message;
  throw new DomainError("validation", Object.values(fields)[0] ?? "Dados inválidos.", fields);
}

// ------------------------------------------------------------- contas
export async function createUser(tx: Tx, input: { name: string; email: string; password: string }) {
  const name = parseOrThrow(nameSchema, input.name);
  const email = parseOrThrow(emailSchema, input.email);
  const password = parseOrThrow(passwordSchema, input.password);
  const passwordHash = await hashPassword(password);
  try {
    const [u] = await tx.insert(users).values({ name, email, passwordHash })
      .returning({ id: users.id, name: users.name, email: users.email });
    return u;
  } catch (e) {
    fromPg(e, "Já existe uma conta com esse e-mail. Use Entrar ou Esqueci minha senha.");
  }
}

// ------------------------------------------------------------- sessões
async function openSession(tx: Tx, userId: string, meta: RequestMeta, activeOrgId: string | null = null) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  const [s] = await tx.insert(sessions).values({
    userId, tokenHash: hashToken(token), activeOrgId, ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 300) ?? null, expiresAt,
  }).returning({ id: sessions.id });
  return { token, sessionId: s.id, expiresAt };
}

export async function createSessionFor(userId: string, meta: RequestMeta, activeOrgId: string | null = null) {
  return inScope({ userId }, (tx) => openSession(tx, userId, meta, activeOrgId));
}

async function tooManyAttempts(tx: Tx, email: string, ip?: string | null) {
  const since = sql`now() - make_interval(mins => ${LIMIT_WINDOW_MIN})`;
  const [{ n: byEmail }] = await tx.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
    .where(and(eq(authAttempts.email, email), eq(authAttempts.success, false), gt(authAttempts.at, since)));
  if (byEmail >= LIMIT_EMAIL) return true;
  if (ip) {
    const [{ n: byIp }] = await tx.select({ n: sql<number>`count(*)::int` }).from(authAttempts)
      .where(and(sql`${authAttempts.ip} = ${ip}::inet`, eq(authAttempts.success, false), gt(authAttempts.at, since)));
    if (byIp >= LIMIT_IP) return true;
  }
  return false;
}

export async function login(input: { email: string; password: string }, meta: RequestMeta) {
  const email = String(input.email ?? "").trim().toLowerCase();
  const password = String(input.password ?? "");
  const fail = new DomainError("unauthenticated", "E-mail ou senha incorretos.");

  // 1) limite de tentativas e verificação (gravada mesmo se a autenticação falhar)
  const result = await inScope({}, async (tx) => {
    if (await tooManyAttempts(tx, email, meta.ip)) {
      return { error: new DomainError("rate_limited", "Muitas tentativas. Aguarde 15 minutos ou redefina sua senha.") };
    }
    const [u] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    const ok = u && !u.disabledAt ? await verifyPassword(password, u.passwordHash) : (await dummyVerify(password), false);
    await tx.insert(authAttempts).values({ email, ip: meta.ip ?? null, success: !!ok });
    return ok && u ? { user: u } : { error: fail };
  });
  if ("error" in result) throw result.error;

  // 2) abre a sessão já na última organização usada (se ainda for membro)
  const u = result.user;
  return inScope({ userId: u.id }, async (tx) => {
    const [last] = await tx.select({ org: sessions.activeOrgId }).from(sessions)
      .where(and(eq(sessions.userId, u.id), sql`${sessions.activeOrgId} is not null`))
      .orderBy(desc(sessions.lastSeenAt)).limit(1);
    let orgId = last?.org ?? null;
    if (!orgId) {
      // primeira entrada (ex.: conta criada por convite ou instalação): com uma organização só, já entra nela
      const mine = await tx.select({ org: memberships.orgId }).from(memberships)
        .where(and(eq(memberships.userId, u.id), eq(memberships.status, "active"))).limit(2);
      if (mine.length === 1) orgId = mine[0].org;
    }
    const s = await openSession(tx, u.id, meta, orgId);
    await audit(tx, { orgId: null, actorUserId: u.id, action: "auth.login", entityType: "session", entityId: s.sessionId, ip: meta.ip });
    return { ...s, user: { id: u.id, name: u.name, email: u.email } };
  });
}

export type SessionInfo = {
  sessionId: string; userId: string; activeOrgId: string | null; expiresAt: Date;
  user: { id: string; name: string; email: string };
};

/** Resolve o token do cookie. Renova a validade quando falta menos da metade. */
export async function resolveSession(token: string | undefined | null): Promise<SessionInfo | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  return inScope({}, (tx) => resolveSessionTx(tx, token));
}

/** Mesma resolução, dentro de uma transação já aberta (usada para juntar sessão + organização numa ida ao banco). */
export async function resolveSessionTx(tx: Tx, token: string | undefined | null): Promise<SessionInfo | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const [row] = await tx.select({
    s: sessions, u: { id: users.id, name: users.name, email: users.email, disabledAt: users.disabledAt },
  }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row || row.u.disabledAt) return null;
  const halfLife = (SESSION_DAYS * 864e5) / 2;
  let expiresAt = row.s.expiresAt;
  if (expiresAt.getTime() - Date.now() < halfLife || Date.now() - row.s.lastSeenAt.getTime() > 5 * 60e3) {
    if (expiresAt.getTime() - Date.now() < halfLife) expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
    await tx.update(sessions).set({ lastSeenAt: new Date(), expiresAt }).where(eq(sessions.id, row.s.id));
  }
  return {
    sessionId: row.s.id, userId: row.u.id, activeOrgId: row.s.activeOrgId, expiresAt,
    user: { id: row.u.id, name: row.u.name, email: row.u.email },
  };
}

export async function logout(sessionId: string, userId: string) {
  await inScope({ userId }, async (tx) => {
    await tx.update(sessions).set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
    await audit(tx, { orgId: null, actorUserId: userId, action: "auth.logout", entityType: "session", entityId: sessionId });
  });
}

export async function listSessions(userId: string) {
  return inScope({ userId }, (tx) => tx.select({
    id: sessions.id, ip: sessions.ip, userAgent: sessions.userAgent, createdAt: sessions.createdAt,
    lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt,
  }).from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.lastSeenAt)));
}

export async function revokeSession(userId: string, sessionId: string) {
  return inScope({ userId }, async (tx) => {
    const r = await tx.update(sessions).set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    if (!r.length) throw new DomainError("not_found", "Sessão não encontrada.");
    await audit(tx, { orgId: null, actorUserId: userId, action: "auth.session_revoked", entityType: "session", entityId: sessionId });
  });
}

async function revokeOthers(tx: Tx, userId: string, keepSessionId?: string) {
  await tx.update(sessions).set({ revokedAt: new Date() }).where(and(
    eq(sessions.userId, userId), isNull(sessions.revokedAt),
    keepSessionId ? sql`${sessions.id} <> ${keepSessionId}` : undefined));
}

export async function setActiveOrg(sessionId: string, userId: string, orgId: string | null) {
  await inScope({ userId }, (tx) => tx.update(sessions).set({ activeOrgId: orgId })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId))));
}

// ------------------------------------------------------------- senhas
export async function changePassword(userId: string, sessionId: string, current: string, next: string) {
  const password = parseOrThrow(passwordSchema, next);
  await inScope({ userId }, async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u || !(await verifyPassword(current, u.passwordHash))) {
      throw new DomainError("validation", "Senha atual incorreta.", { current: "Senha atual incorreta." });
    }
    await tx.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, userId));
    await revokeOthers(tx, userId, sessionId);
    await audit(tx, { orgId: null, actorUserId: userId, action: "auth.password_changed", entityType: "user", entityId: userId });
  });
}

/** Sempre responde igual, exista ou não o e-mail (não revela contas). */
export async function requestPasswordReset(emailInput: string, meta: RequestMeta) {
  const email = String(emailInput ?? "").trim().toLowerCase();
  const token = newToken();
  const target = await inScope({}, async (tx) => {
    const [u] = await tx.select({ id: users.id, email: users.email, disabledAt: users.disabledAt })
      .from(users).where(eq(users.email, email)).limit(1);
    if (!u || u.disabledAt) return null;
    await tx.insert(passwordResets).values({
      userId: u.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60e3),
    });
    await tx.insert(authAttempts).values({ email, ip: meta.ip ?? null, success: true });
    return u;
  });
  if (target) {
    await sendMail({
      to: target.email,
      subject: "Redefinir sua senha",
      text: `Para criar uma nova senha, abra o link abaixo (válido por ${RESET_MINUTES} minutos):\n\n` +
        `${appUrl(`/redefinir-senha?token=${token}`)}\n\nSe não foi você, ignore este e-mail.`,
    });
  }
}

export async function resetPassword(token: string, nextPassword: string, meta: RequestMeta) {
  const password = parseOrThrow(passwordSchema, nextPassword);
  const invalid = new DomainError("invalid_state", "Link inválido ou expirado. Peça um novo.");
  const userId = await inScope({}, async (tx) => {
    const [r] = await tx.select().from(passwordResets)
      .where(eq(passwordResets.tokenHash, hashToken(String(token ?? "")))).limit(1).for("update");
    if (!r || r.usedAt || r.expiresAt < new Date()) throw invalid;
    await tx.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, r.id));
    await tx.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, r.userId));
    await revokeOthers(tx, r.userId);
    return r.userId;
  });
  await inScope({ userId }, (tx) => audit(tx, {
    orgId: null, actorUserId: userId, action: "auth.password_reset", entityType: "user", entityId: userId, ip: meta.ip,
  }));
}

