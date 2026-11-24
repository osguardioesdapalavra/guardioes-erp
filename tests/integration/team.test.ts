import { beforeEach, describe, expect, it } from "vitest";
import {
  acceptInvitation, changeMemberRole, createInvitation, findInvitation, listInvitations, listMembers, listRoles,
  revokeInvitation, setMemberStatus, updateRolePermissions,
} from "@/server/modules/access/team";
import { createCompany, setCompanyArchived, updateOrganization } from "@/server/modules/organizations/organizations";
import { resolveSession } from "@/server/modules/identity/identity";
import { mailOutbox } from "@/server/modules/identity/mailer";
import { runAs } from "@/server/modules/access/context";
import { idempotent } from "@/server/modules/platform/idempotency";
import { makeOrg, makeUser, PASSWORD, resetDb } from "../helpers";

const meta = { ip: "198.51.100.7" };
beforeEach(resetDb);

async function roleId(actor: { userId: string; orgId: string }, key: string) {
  return (await listRoles(actor)).find((r) => r.key === key)!.id;
}

/** Convida e aceita criando conta nova; devolve o actor do convidado. */
async function addMember(owner: { userId: string; orgId: string }, key: string, email: string) {
  const { link } = await createInvitation(owner, { email, roleId: await roleId(owner, key) });
  const token = new URL(link).searchParams.get("token")!;
  const r = await acceptInvitation(token, { newAccount: { name: `Pessoa ${key}`, password: PASSWORD } }, meta);
  return { userId: r.userId, orgId: owner.orgId, session: r.session };
}

describe("convites", () => {
  it("convida, envia e-mail e o convidado entra já na organização", async () => {
    const { actor } = await makeOrg();
    const m = await addMember(actor, "vendedor", "vendedora@teste.com");
    expect(mailOutbox.last("vendedora@teste.com")?.subject).toContain("convidou você");
    const s = await resolveSession(m.session!.token);
    expect(s?.activeOrgId).toBe(actor.orgId);
    const members = await listMembers(actor);
    expect(members.find((x) => x.email === "vendedora@teste.com")?.roleKey).toBe("vendedor");
  });

  it("convite é de uso único", async () => {
    const { actor } = await makeOrg();
    const { link } = await createInvitation(actor, { email: "uma@teste.com", roleId: await roleId(actor, "vendedor") });
    const token = new URL(link).searchParams.get("token")!;
    await acceptInvitation(token, { newAccount: { name: "Uma Vez", password: PASSWORD } }, meta);
    await expect(acceptInvitation(token, { newAccount: { name: "Duas", password: PASSWORD } }, meta))
      .rejects.toMatchObject({ code: "invalid_state" });
  });

  it("conta existente precisa estar logada com o e-mail convidado", async () => {
    const { actor } = await makeOrg();
    const outra = await makeUser("Outra", "outra@teste.com");
    const { link } = await createInvitation(actor, { email: "certa@teste.com", roleId: await roleId(actor, "vendedor") });
    const token = new URL(link).searchParams.get("token")!;
    await expect(acceptInvitation(token, { sessionUser: { id: outra.id, email: outra.email } }, meta))
      .rejects.toMatchObject({ code: "forbidden" });
  });

  it("convite revogado não pode ser aceito", async () => {
    const { actor } = await makeOrg();
    const { id, link } = await createInvitation(actor, { email: "rev@teste.com", roleId: await roleId(actor, "vendedor") });
    await revokeInvitation(actor, id);
    expect(await listInvitations(actor)).toHaveLength(0);
    const token = new URL(link).searchParams.get("token")!;
    expect((await findInvitation(token))?.valid).toBe(false);
  });

  it("não convida quem já é membro nem duplica convite pendente", async () => {
    const { actor, user } = await makeOrg();
    await expect(createInvitation(actor, { email: user.email, roleId: await roleId(actor, "vendedor") }))
      .rejects.toMatchObject({ code: "conflict" });
    await createInvitation(actor, { email: "pend@teste.com", roleId: await roleId(actor, "vendedor") });
    await expect(createInvitation(actor, { email: "PEND@teste.com", roleId: await roleId(actor, "vendedor") }))
      .rejects.toMatchObject({ code: "conflict" });
  });
});

describe("permissões por papel", () => {
  it("operador de produção não altera empresa, organização nem equipe", async () => {
    const { actor } = await makeOrg();
    const op = await addMember(actor, "operador_producao", "op@teste.com");
    await expect(createCompany(op, { legalName: "Xis Ltda" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateOrganization(op, { name: "Xis", timezone: "America/Sao_Paulo", currency: "BRL", locale: "pt-BR" }))
      .rejects.toMatchObject({ code: "forbidden" });
    await expect(createInvitation(op, { email: "z@t.com", roleId: await roleId(actor, "admin") }))
      .rejects.toMatchObject({ code: "forbidden" });
    await expect(listMembers(op)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("auditor lê empresas mas não arquiva", async () => {
    const { actor } = await makeOrg();
    const c = await createCompany(actor, { legalName: "Lida" });
    const aud = await addMember(actor, "auditor", "aud@teste.com");
    await expect(setCompanyArchived(aud, c!.id, true)).rejects.toMatchObject({ code: "forbidden" });
    await expect(runAs(aud, "audit.read", async () => "ok")).resolves.toBe("ok");
  });

  it("mudar permissões do papel vale na hora (sem relogar)", async () => {
    const { actor } = await makeOrg();
    const v = await addMember(actor, "vendedor", "v@teste.com");
    await expect(createCompany(v, { legalName: "Antes" })).rejects.toMatchObject({ code: "forbidden" });
    const vendedor = (await listRoles(actor)).find((r) => r.key === "vendedor")!;
    await updateRolePermissions(actor, vendedor.id, [...vendedor.permissions, "company.manage"]);
    await expect(createCompany(v, { legalName: "Depois" })).resolves.toBeTruthy();
  });

  it("rejeita permissão desconhecida e não reduz o Administrador", async () => {
    const { actor } = await makeOrg();
    await expect(updateRolePermissions(actor, await roleId(actor, "vendedor"), ["inventar.tudo"]))
      .rejects.toMatchObject({ code: "validation" });
    await expect(updateRolePermissions(actor, await roleId(actor, "admin"), ["org.read"]))
      .rejects.toMatchObject({ code: "invalid_state" });
  });

  it("só administrador convida administrador", async () => {
    const { actor } = await makeOrg();
    const dir = await addMember(actor, "diretor", "dir@teste.com");
    await expect(createInvitation(dir, { email: "novoadm@teste.com", roleId: await roleId(actor, "admin") }))
      .rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("regras da equipe", () => {
  it("suspenso perde o acesso imediatamente e volta ao ser reativado", async () => {
    const { actor } = await makeOrg();
    const v = await addMember(actor, "vendedor", "susp@teste.com");
    const mid = (await listMembers(actor)).find((m) => m.userId === v.userId)!.membershipId;
    await setMemberStatus(actor, mid, "suspended");
    await expect(runAs(v, null, async () => 1)).rejects.toMatchObject({ code: "forbidden" });
    expect((await resolveSession(v.session!.token))?.activeOrgId).toBeNull();
    await setMemberStatus(actor, mid, "active");
    await expect(runAs(v, null, async () => 1)).resolves.toBe(1);
  });

  it("organização nunca fica sem Administrador ativo", async () => {
    const { actor } = await makeOrg();
    const adm2 = await addMember(actor, "admin", "adm2@teste.com");
    const members = await listMembers(actor);
    const mAdm2 = members.find((m) => m.userId === adm2.userId)!.membershipId;
    const mDono = members.find((m) => m.userId === actor.userId)!.membershipId;
    // dono rebaixa o adm2: ok (continua havendo 1 admin)
    await changeMemberRole(actor, mAdm2, await roleId(actor, "vendedor"));
    // ninguém mexe no próprio papel
    await expect(changeMemberRole(actor, mDono, await roleId(actor, "vendedor"))).rejects.toMatchObject({ code: "invalid_state" });
    await expect(setMemberStatus(actor, mDono, "suspended")).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("não deixa rebaixar o último administrador por outro caminho", async () => {
    const { actor } = await makeOrg();
    const adm2 = await addMember(actor, "admin", "adm3@teste.com");
    const members = await listMembers(actor);
    const mDono = members.find((m) => m.userId === actor.userId)!.membershipId;
    const mAdm2 = members.find((m) => m.userId === adm2.userId)!.membershipId;
    await setMemberStatus(actor, mAdm2, "suspended");          // sobra 1 admin ativo (o dono)
    await setMemberStatus(actor, mAdm2, "active");
    await changeMemberRole(adm2, mDono, await roleId(actor, "vendedor"));   // adm2 rebaixa o dono: ok
    await expect(changeMemberRole(actor, mAdm2, await roleId(actor, "vendedor"))).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("idempotência", () => {
  it("mesma chave devolve o mesmo resultado sem criar de novo", async () => {
    const { actor } = await makeOrg();
    const body = { legalName: "Idempotente LTDA" };
    const call = () => runAs(actor, "company.manage", (tx) =>
      idempotent(tx, actor.orgId, "companies.create", "chave-123456", body,
        async () => createCompany(actor, body, { tx })));
    const r1 = await call(); const r2 = await call();
    expect(r1.replayed).toBe(false);
    expect(r2.replayed).toBe(true);
    expect(r2.result!.id).toBe(r1.result!.id);
    const count = (await (await import("@/server/modules/organizations/organizations")).listCompanies(actor))
      .filter((c) => c.legalName === "Idempotente LTDA").length;
    expect(count).toBe(1);
  });

  it("mesma chave com outro conteúdo é rejeitada", async () => {
    const { actor } = await makeOrg();
    const run = (legalName: string) => runAs(actor, "company.manage", (tx) =>
      idempotent(tx, actor.orgId, "companies.create", "chave-abcdefgh", { legalName },
        async () => createCompany(actor, { legalName }, { tx })));
    await run("Primeira");
    await expect(run("Segunda")).rejects.toMatchObject({ code: "idempotency_mismatch" });
  });

  it("requisições simultâneas com a mesma chave criam uma única empresa", async () => {
    const { actor } = await makeOrg();
    const body = { legalName: "Concorrente LTDA" };
    const run = () => runAs(actor, "company.manage", (tx) =>
      idempotent(tx, actor.orgId, "companies.create", "chave-paralela", body, async () => createCompany(actor, body, { tx })));
    const rs = await Promise.all([run(), run(), run()]);
    expect(new Set(rs.map((r) => r.result!.id)).size).toBe(1);
  });
});

