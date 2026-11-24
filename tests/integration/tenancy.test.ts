/**
 * Isolamento multiempresa: o teste mais importante da fundação.
 * Verifica nas duas camadas: serviços (runAs) e banco (RLS, SQL puro como erp_app).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  createCompany, createUnit, getCompany, listCompanies, listMyOrganizations, orgOverview, updateOrganization,
} from "@/server/modules/organizations/organizations";
import { listMembers } from "@/server/modules/access/team";
import { listAudit } from "@/server/modules/audit/audit";
import { runAs } from "@/server/modules/access/context";
import { adminSql, appSql, CNPJ_ALFA_OK, CNPJ_OK, makeOrg, makeUser, ownerSql, resetDb } from "../helpers";

beforeEach(resetDb);

describe("organização nova", () => {
  it("nasce com 13 papéis, o criador como Administrador, empresa e unidade", async () => {
    const { actor } = await makeOrg();
    const ov = await orgOverview(actor);
    expect(ov).toMatchObject({ empresas: 1, unidades: 1, membros: 1, convites: 0 });
    const members = await listMembers(actor);
    expect(members[0].roleKey).toBe("admin");
    const sql = adminSql();
    const [{ n }] = await sql`select count(*)::int n from erp.roles where org_id = ${actor.orgId}`;
    await sql.end();
    expect(n).toBe(13);
  });

  it("slug repetido em outra organização ganha sufixo", async () => {
    const a = await makeOrg("Ateliê");
    const b = await makeOrg("Ateliê");
    const [oa] = await listMyOrganizations(a.user.id);
    const [ob] = await listMyOrganizations(b.user.id);
    expect(oa.slug).toBe("atelie");
    expect(ob.slug).toMatch(/^atelie-[0-9a-f]{6}$/);
  });
});

describe("isolamento entre organizações (serviços)", () => {
  it("cada organização só vê as próprias empresas", async () => {
    const A = await makeOrg("Guardiões");
    const B = await makeOrg("Tutty e Jope");
    await createCompany(A.actor, { legalName: "Empresa só da A", cnpj: CNPJ_OK });
    const la = await listCompanies(A.actor);
    const lb = await listCompanies(B.actor);
    expect(la.map((c) => c.legalName)).toContain("Empresa só da A");
    expect(lb.map((c) => c.legalName)).not.toContain("Empresa só da A");
  });

  it("buscar empresa de outra organização pelo id dá 'não encontrado'", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    const c = await createCompany(A.actor, { legalName: "Secreta" });
    await expect(getCompany(B.actor, c!.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("usuário sem vínculo não age em organização alheia, mesmo informando o orgId", async () => {
    const A = await makeOrg("Org A");
    const intruso = await makeUser("Intruso");
    const forjado = { userId: intruso.id, orgId: A.actor.orgId };
    await expect(listCompanies(forjado)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createCompany(forjado, { legalName: "Invasão" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("não cria unidade em empresa de outra organização", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    const c = await createCompany(A.actor, { legalName: "Da A" });
    await expect(createUnit(B.actor, c!.id, { name: "Unidade pirata" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("auditoria de uma organização não aparece na outra", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    await updateOrganization(A.actor, { name: "A renomeada", timezone: "America/Sao_Paulo", currency: "BRL", locale: "pt-BR" });
    const auditB = await runAs(B.actor, "audit.read", (tx) => listAudit(tx));
    expect(auditB.rows.every((r) => r.orgId === B.actor.orgId)).toBe(true);
    expect(auditB.rows.map((r) => r.action)).not.toContain("org.updated");
  });

  it("mesmo CNPJ pode existir em organizações diferentes, mas não duas vezes na mesma", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    await createCompany(A.actor, { legalName: "Xis Ltda", cnpj: CNPJ_ALFA_OK });
    await createCompany(B.actor, { legalName: "Xis Ltda", cnpj: CNPJ_ALFA_OK });
    await expect(createCompany(A.actor, { legalName: "Ypsilon Ltda", cnpj: "12.ABC.345/01DE-35" })).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("isolamento no banco (RLS, SQL puro como erp_app)", () => {
  it("sem contexto, o papel da aplicação não enxerga nenhuma linha de tenant", async () => {
    await makeOrg("Org A");
    const sql = appSql();
    const rows = await sql.begin(async (tx) => [
      await tx`select count(*)::int n from erp.companies`,
      await tx`select count(*)::int n from erp.organizations`,
      await tx`select count(*)::int n from erp.audit_log`,
    ]);
    await sql.end();
    expect(rows.map((r) => r[0].n)).toEqual([0, 0, 0]);
  });

  it("consulta sem filtro com contexto da A não traz linhas da B", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    const sql = appSql();
    const orgs = await sql.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${A.actor.orgId}, true), set_config('app.user_id', ${A.user.id}, true)`;
      return tx`select distinct org_id from erp.companies`;   // propositalmente sem WHERE
    });
    await sql.end();
    expect(orgs.map((r) => r.org_id)).toEqual([A.actor.orgId]);
    expect(orgs.map((r) => r.org_id)).not.toContain(B.actor.orgId);
  });

  it("não insere nem altera linhas de outra organização", async () => {
    const A = await makeOrg("Org A"); const B = await makeOrg("Org B");
    const sql = appSql();
    await expect(sql.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${A.actor.orgId}, true)`;
      await tx`insert into erp.companies (org_id, legal_name) values (${B.actor.orgId}, 'Injetada')`;
    })).rejects.toThrow(/row-level security/);
    const updated = await sql.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${A.actor.orgId}, true)`;
      return tx`update erp.companies set legal_name = 'Hackeada' where org_id = ${B.actor.orgId} returning id`;
    });
    await sql.end();
    expect(updated.length).toBe(0);
  });

  it("a busca de convite por token não expõe outros convites nem vaza contexto", async () => {
    const A = await makeOrg("Org A");
    const { createInvitation, listRoles, findInvitation } = await import("@/server/modules/access/team");
    const vend = (await listRoles(A.actor)).find((r) => r.key === "vendedor")!.id;
    const { link } = await createInvitation(A.actor, { email: "x1@teste.com", roleId: vend });
    await createInvitation(A.actor, { email: "x2@teste.com", roleId: vend });
    expect((await findInvitation(new URL(link).searchParams.get("token")!))?.email).toBe("x1@teste.com");
    expect(await findInvitation("token-que-nao-existe-de-jeito-nenhum")).toBeNull();
    const sql = appSql();
    const r = await sql.begin(async (tx) => {
      await tx`select * from erp.invitation_by_token(${"qualquer"})`;
      return [await tx`select count(*)::int n from erp.invitations`,
              await tx`select current_setting('app.org_id', true) as o`];
    });
    await sql.end();
    expect(r[0][0].n).toBe(0);           // sem token válido, nenhum convite visível
    expect(r[1][0].o || "").toBe("");    // contexto de organização não ficou aberto
  });

  it("o papel da aplicação não ignora RLS nem é dono das tabelas", async () => {
    const sql = ownerSql();
    const [r] = await sql`select rolbypassrls, rolsuper from pg_roles where rolname = 'erp_app'`;
    const owners = await sql`select distinct tableowner from pg_tables where schemaname = 'erp'`;
    await sql.end();
    expect(r).toMatchObject({ rolbypassrls: false, rolsuper: false });
    expect(owners.map((o) => o.tableowner)).not.toContain("erp_app");
  });
});

describe("trilha de auditoria", () => {
  it("é somente inclusão (nem o dono altera ou apaga)", async () => {
    await makeOrg("Org A");
    const app = appSql();
    await expect(app`update erp.audit_log set action = 'x'`).rejects.toThrow(/permission denied/);
    await app.end();
    // mesmo com acesso total (superusuário), o gatilho impede alterar ou apagar
    const admin = adminSql();
    await expect(admin`update erp.audit_log set action = 'x'`).rejects.toThrow(/somente inclusão/);
    await expect(admin`delete from erp.audit_log`).rejects.toThrow(/somente inclusão/);
    await admin.end();
    // e o dono das tabelas, sem contexto, nem enxerga as linhas (FORCE RLS)
    const owner = ownerSql();
    expect((await owner`select count(*)::int n from erp.audit_log`)[0].n).toBe(0);
    await owner.end();
  });

  it("registra antes e depois numa alteração", async () => {
    const A = await makeOrg("Nome antigo");
    await updateOrganization(A.actor, { name: "Nome novo", timezone: "America/Sao_Paulo", currency: "BRL", locale: "pt-BR" });
    const { rows } = await runAs(A.actor, "audit.read", (tx) => listAudit(tx, { action: "org.updated" }));
    expect(rows[0].data).toMatchObject({ antes: { name: "Nome antigo" }, depois: { name: "Nome novo" } });
    expect(rows[0].actorUserId).toBe(A.user.id);
  });
});

describe("validações de cadastro", () => {
  it("rejeita CNPJ inválido, UF inválida e fuso inexistente", async () => {
    const A = await makeOrg("Org A");
    await expect(createCompany(A.actor, { legalName: "Xis Ltda", cnpj: "11.222.333/0001-00" })).rejects.toMatchObject({ code: "validation" });
    await expect(createCompany(A.actor, { legalName: "Xis Ltda", uf: "XX" })).rejects.toMatchObject({ code: "validation" });
    await expect(updateOrganization(A.actor, { name: "A", timezone: "Marte/Olympus", currency: "BRL", locale: "pt-BR" }))
      .rejects.toMatchObject({ code: "validation" });
  });
});

