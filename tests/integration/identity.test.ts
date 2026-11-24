import { beforeEach, describe, expect, it } from "vitest";
import {
  changePassword, listSessions, login, logout, requestPasswordReset, resetPassword, resolveSession, revokeSession,
} from "@/server/modules/identity/identity";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { makeOrg, makeUser, ownerSql, PASSWORD, resetDb } from "../helpers";

const meta = { ip: "203.0.113.10", userAgent: "vitest" };

beforeEach(resetDb);

describe("cadastro e login", () => {
  it("cria conta, entra e resolve a sessão", async () => {
    const u = await makeUser("Daniel", "daniel@teste.com");
    const s = await login({ email: "DANIEL@teste.com ", password: PASSWORD }, meta);
    expect(s.user.id).toBe(u.id);
    const r = await resolveSession(s.token);
    expect(r?.userId).toBe(u.id);
    expect(r?.user.email).toBe("daniel@teste.com");
  });

  it("rejeita e-mail duplicado (sem diferenciar maiúsculas)", async () => {
    await makeUser("Ana", "dup@teste.com");
    await expect(makeUser("Bia", "DUP@teste.com")).rejects.toMatchObject({ code: "conflict" });
  });

  it("rejeita senha fraca", async () => {
    const { inScope } = await import("@/server/db/client");
    const { createUser } = await import("@/server/modules/identity/identity");
    await expect(inScope({}, (tx) => createUser(tx, { name: "X Y", email: "x@t.com", password: "curta1" })))
      .rejects.toMatchObject({ code: "validation" });
    await expect(inScope({}, (tx) => createUser(tx, { name: "X Y", email: "x@t.com", password: "somenteletras" })))
      .rejects.toMatchObject({ code: "validation" });
  });

  it("mesma mensagem para e-mail inexistente e senha errada", async () => {
    await makeUser("Ana", "a@teste.com");
    const e1 = await login({ email: "a@teste.com", password: "errada12345" }, meta).catch((e) => e);
    const e2 = await login({ email: "naoexiste@teste.com", password: "errada12345" }, meta).catch((e) => e);
    expect(e1.code).toBe("unauthenticated");
    expect(e1.message).toBe(e2.message);
  });

  it("bloqueia após 5 falhas no mesmo e-mail", async () => {
    await makeUser("Ana", "alvo@teste.com");
    for (let i = 0; i < 5; i++) await login({ email: "alvo@teste.com", password: "errada12345" }, meta).catch(() => {});
    await expect(login({ email: "alvo@teste.com", password: PASSWORD }, meta)).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("nunca grava o token de sessão em texto puro", async () => {
    await makeUser("Ana", "tok@teste.com");
    const s = await login({ email: "tok@teste.com", password: PASSWORD }, meta);
    const sql = ownerSql();
    const rows = await sql`select token_hash from erp.sessions`;
    await sql.end();
    expect(rows.map((r) => r.token_hash)).not.toContain(s.token);
  });
});

describe("sessões", () => {
  it("logout invalida a sessão", async () => {
    const u = await makeUser("Ana", "out@teste.com");
    const s = await login({ email: "out@teste.com", password: PASSWORD }, meta);
    await logout(s.sessionId, u.id);
    expect(await resolveSession(s.token)).toBeNull();
  });

  it("lista e revoga outra sessão do próprio usuário", async () => {
    const u = await makeUser("Ana", "multi@teste.com");
    const s1 = await login({ email: "multi@teste.com", password: PASSWORD }, meta);
    const s2 = await login({ email: "multi@teste.com", password: PASSWORD }, meta);
    expect((await listSessions(u.id)).length).toBe(2);
    await revokeSession(u.id, s2.sessionId);
    expect(await resolveSession(s2.token)).toBeNull();
    expect(await resolveSession(s1.token)).not.toBeNull();
  });

  it("não revoga sessão de outro usuário", async () => {
    const a = await makeUser("Ana", "a1@teste.com");
    await makeUser("Bia", "b1@teste.com");
    const sb = await login({ email: "b1@teste.com", password: PASSWORD }, meta);
    await expect(revokeSession(a.id, sb.sessionId)).rejects.toMatchObject({ code: "not_found" });
    expect(await resolveSession(sb.token)).not.toBeNull();
  });

  it("sessão expirada não vale", async () => {
    await makeUser("Ana", "exp@teste.com");
    const s = await login({ email: "exp@teste.com", password: PASSWORD }, meta);
    const sql = ownerSql();
    await sql`update erp.sessions set expires_at = now() - interval '1 minute' where id = ${s.sessionId}`;
    await sql.end();
    expect(await resolveSession(s.token)).toBeNull();
  });

  it("token malformado não consulta nada", async () => {
    expect(await resolveSession("")).toBeNull();
    expect(await resolveSession("curto")).toBeNull();
    expect(await resolveSession(undefined)).toBeNull();
  });
});

describe("senha", () => {
  it("troca de senha encerra as outras sessões", async () => {
    const u = await makeUser("Ana", "troca@teste.com");
    const s1 = await login({ email: "troca@teste.com", password: PASSWORD }, meta);
    const s2 = await login({ email: "troca@teste.com", password: PASSWORD }, meta);
    await changePassword(u.id, s1.sessionId, PASSWORD, "NovaSenha#2027");
    expect(await resolveSession(s1.token)).not.toBeNull();
    expect(await resolveSession(s2.token)).toBeNull();
    await expect(login({ email: "troca@teste.com", password: PASSWORD }, meta)).rejects.toBeTruthy();
    expect((await login({ email: "troca@teste.com", password: "NovaSenha#2027" }, meta)).user.id).toBe(u.id);
  });

  it("recuperação: link de uso único que redefine a senha", async () => {
    await makeUser("Ana", "esqueci@teste.com");
    await requestPasswordReset("esqueci@teste.com", meta);
    const mail = mailOutbox.last("esqueci@teste.com")!;
    const token = /token=([\w-]+)/.exec(mail.text)![1];
    await resetPassword(token, "Recuperada#2026", meta);
    expect((await login({ email: "esqueci@teste.com", password: "Recuperada#2026" }, meta)).user.email).toBe("esqueci@teste.com");
    await expect(resetPassword(token, "OutraSenha#2026", meta)).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("recuperação para e-mail inexistente não envia nada nem dá erro", async () => {
    await requestPasswordReset("ninguem@teste.com", meta);
    expect(mailOutbox.all()).toHaveLength(0);
  });
});

describe("primeira entrada", () => {
  it("com uma organização só, o login já entra nela; sem nenhuma, fica sem organização", async () => {
    const { user, org } = await makeOrg("Guardiões Login");
    const s = await login({ email: user.email, password: PASSWORD }, {});
    expect((await resolveSession(s.token))!.activeOrgId).toBe(org.orgId);
    const lone = await makeUser();
    const s2 = await login({ email: lone.email, password: PASSWORD }, {});
    expect((await resolveSession(s2.token))!.activeOrgId).toBeNull();
  });
});

