import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { inScope } from "@/server/db/client";
import { createUser } from "@/server/modules/identity/identity";
import { createOrganization } from "@/server/modules/organizations/organizations";
import { mailOutbox } from "@/server/modules/identity/mailer";

/** Conexão como DONO, usada só para limpar o banco e inspecionar (nunca pela aplicação). */
export function ownerSql() {
  return postgres(process.env.TEST_DATABASE_OWNER_URL!, { max: 1, onnotice: () => {} });
}

/**
 * Conexão administrativa (superusuário local), só para INSPECIONAR nos testes.
 * Necessária porque FORCE ROW LEVEL SECURITY vale até para o dono das tabelas.
 */
export function adminSql() {
  return postgres(process.env.TEST_DATABASE_ADMIN_URL!, { max: 1, onnotice: () => {} });
}

/** Conexão direta como erp_app (o papel da aplicação), para testar a RLS em SQL puro. */
export function appSql() {
  return postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
}

export async function resetDb() {
  const sql = ownerSql();
  await sql`truncate erp.audit_log, erp.idempotency_keys, erp.invitations, erp.memberships, erp.roles,
    erp.units, erp.companies, erp.organizations, erp.password_resets, erp.sessions, erp.auth_attempts, erp.users
    restart identity cascade`;
  await sql.end();
  mailOutbox.clear();
}

export const PASSWORD = "Guardioes#2026";

export async function makeUser(name = "Fulano Teste", email = `u${randomUUID().slice(0, 8)}@teste.com`) {
  const u = await inScope({}, (tx) => createUser(tx, { name, email, password: PASSWORD }));
  return u!;
}

/** Usuário + organização + empresa; devolve o "actor" pronto para chamar os serviços. */
export async function makeOrg(name = "Guardiões da Palavra") {
  const user = await makeUser(`Dono ${name}`);
  const org = await createOrganization(user.id, {
    name, company: { legalName: `${name} LTDA`, cnpj: null, taxRegime: "simples_nacional", uf: "SC", city: "Itajaí" },
    unitName: "Ateliê",
  });
  return { user, org, actor: { userId: user.id, orgId: org.orgId } };
}

// CNPJs válidos para testes (gerados pelo algoritmo, sem relação com empresas reais)
export const CNPJ_OK = "11222333000181";
export const CNPJ_ALFA_OK = "12ABC34501DE35";

