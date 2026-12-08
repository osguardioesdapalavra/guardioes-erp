/**
 * Organizações (tenants), empresas (CNPJs) e unidades operacionais.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { inScope, type Tx } from "@/server/db/client";
import { companies, memberships, organizations, roles, units } from "@/server/db/schema";
import { DomainError, fromPg } from "@/server/lib/errors";
import { formatCnpj, isValidCnpj, normalizeCnpj, UFS } from "@/server/lib/documentos";
import { audit } from "@/server/modules/audit/audit";
import { DEFAULT_ROLES } from "@/server/modules/access/permissions";
import { runAs, type Actor } from "@/server/modules/access/context";
import { parseOrThrow } from "@/server/modules/identity/identity";

const TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));

const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const ufSchema = z.string().trim().toUpperCase().nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (UFS as readonly string[]).includes(v), "UF inválida.");

export const companySchema = z.object({
  legalName: z.string().trim().min(2, "Informe a razão social (ou seu nome, se for pessoa física).").max(160),
  tradeName: optText(160),
  cnpj: z.string().trim().nullish().transform((v) => (v ? normalizeCnpj(v) : null))
    .refine((v) => v === null || isValidCnpj(v), "CNPJ inválido."),
  taxRegime: z.enum(["nao_definido", "mei", "simples_nacional", "lucro_presumido", "lucro_real"]).default("nao_definido"),
  stateReg: optText(30),
  city: optText(80),
  uf: ufSchema,
  /** 0041: chave Pix para cobrança (Portal do Lojista e pedidos). Opcional: quem não manda não mexe. */
  pixKey: z.string().trim().max(120).optional().transform((v) => (v === undefined ? undefined : v || null))
    .refine((v) => v == null || v.length >= 3, "Chave Pix curta demais."),
});
export type CompanyInput = z.input<typeof companySchema>;

export const unitSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome à unidade.").max(120),
  kind: z.enum(["fabrica", "deposito", "loja", "escritorio", "outro"]).default("fabrica"),
  city: optText(80),
  uf: ufSchema,
});

export const orgSettingsSchema = z.object({
  name: z.string().trim().min(2, "Dê um nome à organização.").max(120),
  timezone: z.string().refine((t) => TIMEZONES.has(t), "Fuso horário inválido."),
  currency: z.enum(["BRL"]),
  locale: z.enum(["pt-BR"]),
});

export function slugify(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "org";
}

// --------------------------------------------------------- organização
/**
 * Cria a organização, os papéis padrão, o vínculo do criador como
 * Administrador e (opcionalmente) a primeira empresa e unidade — tudo ou nada.
 */
export async function createOrganization(userId: string, input: {
  name: string; company?: CompanyInput | null; unitName?: string | null;
}, meta: { ip?: string | null } = {}) {
  const name = parseOrThrow(orgSettingsSchema.shape.name, input.name);
  const company = input.company ? parseOrThrow(companySchema, input.company) : null;
  const orgId = randomUUID();
  return inScope({ userId, orgId }, async (tx) => {
    // A RLS não deixa ver slugs de outras organizações: tenta, e se colidir usa sufixo (savepoint).
    let slug = slugify(name);
    try {
      await tx.transaction((sp) => sp.insert(organizations).values({ id: orgId, name, slug, createdBy: userId }));
    } catch (e) {
      const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
      if (code !== "23505") throw e;
      slug = `${slug}-${orgId.slice(0, 6)}`;
      await tx.insert(organizations).values({ id: orgId, name, slug, createdBy: userId });
    }
    const created = await tx.insert(roles).values(DEFAULT_ROLES.map((r) => ({
      orgId, key: r.key, name: r.name, description: r.description, permissions: r.permissions, isSystem: true,
    }))).returning({ id: roles.id, key: roles.key });
    const adminRole = created.find((r) => r.key === "admin")!;
    await tx.insert(memberships).values({ orgId, userId, roleId: adminRole.id });
    let companyId: string | null = null;
    if (company) {
      const [c] = await tx.insert(companies).values({ orgId, ...company }).returning({ id: companies.id });
      companyId = c.id;
      const unitName = input.unitName?.trim();
      if (unitName) await tx.insert(units).values({ orgId, companyId, name: unitName, kind: "fabrica", city: company.city, uf: company.uf });
    }
    await audit(tx, { orgId, actorUserId: userId, action: "org.created", entityType: "organization", entityId: orgId,
      data: { name, slug, companyId }, ip: meta.ip });
    return { orgId, slug, companyId };
  });
}

/** Organizações em que o usuário tem vínculo ativo (para o seletor). */
export async function listMyOrganizations(userId: string) {
  return inScope({ userId }, (tx) => tx.select({
    id: organizations.id, name: organizations.name, slug: organizations.slug, roleName: roles.name,
  }).from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), isNull(organizations.archivedAt)))
    .orderBy(asc(organizations.name)));
}

export async function getOrganization(actor: Actor) {
  return runAs(actor, "org.read", async (tx) => {
    const [o] = await tx.select().from(organizations).where(eq(organizations.id, actor.orgId)).limit(1);
    if (!o) throw new DomainError("not_found", "Organização não encontrada.");
    return o;
  });
}

export async function updateOrganization(actor: Actor, input: z.input<typeof orgSettingsSchema>) {
  const data = parseOrThrow(orgSettingsSchema, input);
  return runAs(actor, "org.manage", async (tx) => {
    const [before] = await tx.select().from(organizations).where(eq(organizations.id, actor.orgId));
    await tx.update(organizations).set(data).where(eq(organizations.id, actor.orgId));
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "org.updated", entityType: "organization",
      entityId: actor.orgId, ip: actor.ip, data: { antes: pick(before, data), depois: data } });
  });
}

function pick<T extends object>(obj: T, keysOf: object) {
  return Object.fromEntries(Object.keys(keysOf).map((k) => [k, (obj as Record<string, unknown>)[k]]));
}

// ------------------------------------------------------------- empresas
export async function listCompanies(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  return runAs(actor, "company.read", async (tx) => {
    const rows = await tx.select({
      c: companies, unitCount: sql<number>`(select count(*)::int from erp.units u where u.company_id = ${companies.id} and u.archived_at is null)`,
    }).from(companies).where(opts.includeArchived ? undefined : isNull(companies.archivedAt)).orderBy(asc(companies.legalName));
    return rows.map((r) => ({ ...r.c, cnpjFormatado: r.c.cnpj ? formatCnpj(r.c.cnpj) : null, unitCount: r.unitCount }));
  });
}

export async function getCompany(actor: Actor, companyId: string) {
  return runAs(actor, "company.read", async (tx) => {
    const [c] = await tx.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!c) throw new DomainError("not_found", "Empresa não encontrada.");
    const us = await tx.select().from(units).where(eq(units.companyId, companyId)).orderBy(asc(units.name));
    return { ...c, cnpjFormatado: c.cnpj ? formatCnpj(c.cnpj) : null, units: us };
  });
}

export async function createCompany(actor: Actor, input: CompanyInput, opts: { tx?: Tx } = {}) {
  const data = parseOrThrow(companySchema, input);
  const run = async (tx: Tx) => {
    try {
      const [c] = await tx.insert(companies).values({ orgId: actor.orgId, ...data }).returning();
      await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "company.created", entityType: "company",
        entityId: c.id, ip: actor.ip, data: { legalName: c.legalName, cnpj: c.cnpj } });
      return c;
    } catch (e) {
      fromPg(e, "Já existe uma empresa com esse CNPJ nesta organização.");
    }
  };
  // opts.tx: usado pela camada de idempotência, que já abriu runAs com a permissão conferida
  return opts.tx ? run(opts.tx) : runAs(actor, "company.manage", run);
}

export async function updateCompany(actor: Actor, companyId: string, input: CompanyInput) {
  const data = parseOrThrow(companySchema, input);
  return runAs(actor, "company.manage", async (tx) => {
    const [before] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
    if (!before) throw new DomainError("not_found", "Empresa não encontrada.");
    try {
      await tx.update(companies).set(data).where(eq(companies.id, companyId));
    } catch (e) { fromPg(e, "Já existe uma empresa com esse CNPJ nesta organização."); }
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "company.updated", entityType: "company",
      entityId: companyId, ip: actor.ip, data: { antes: pick(before, data), depois: data } });
  });
}

export async function setCompanyArchived(actor: Actor, companyId: string, archived: boolean) {
  return runAs(actor, "company.manage", async (tx) => {
    const r = await tx.update(companies).set({ archivedAt: archived ? new Date() : null })
      .where(eq(companies.id, companyId)).returning({ id: companies.id });
    if (!r.length) throw new DomainError("not_found", "Empresa não encontrada.");
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: archived ? "company.archived" : "company.restored",
      entityType: "company", entityId: companyId, ip: actor.ip });
  });
}

// ------------------------------------------------------------- unidades
export async function createUnit(actor: Actor, companyId: string, input: z.input<typeof unitSchema>) {
  const data = parseOrThrow(unitSchema, input);
  return runAs(actor, "company.manage", async (tx) => {
    const [c] = await tx.select({ id: companies.id, archivedAt: companies.archivedAt }).from(companies).where(eq(companies.id, companyId));
    if (!c) throw new DomainError("not_found", "Empresa não encontrada.");
    if (c.archivedAt) throw new DomainError("invalid_state", "Empresa arquivada não recebe novas unidades.");
    try {
      const [u] = await tx.insert(units).values({ orgId: actor.orgId, companyId, ...data }).returning();
      await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: "unit.created", entityType: "unit",
        entityId: u.id, ip: actor.ip, data: { companyId, name: u.name, kind: u.kind } });
      return u;
    } catch (e) { fromPg(e, "Já existe uma unidade com esse nome nesta empresa."); }
  });
}

export async function setUnitArchived(actor: Actor, unitId: string, archived: boolean) {
  return runAs(actor, "company.manage", async (tx) => {
    const r = await tx.update(units).set({ archivedAt: archived ? new Date() : null })
      .where(eq(units.id, unitId)).returning({ id: units.id });
    if (!r.length) throw new DomainError("not_found", "Unidade não encontrada.");
    await audit(tx, { orgId: actor.orgId, actorUserId: actor.userId, action: archived ? "unit.archived" : "unit.restored",
      entityType: "unit", entityId: unitId, ip: actor.ip });
  });
}

export async function orgOverview(actor: Actor) {
  return runAs(actor, null, async (tx) => {
    const [r] = await tx.execute(sql`select
      (select count(*)::int from erp.companies where archived_at is null) as empresas,
      (select count(*)::int from erp.units where archived_at is null) as unidades,
      (select count(*)::int from erp.memberships where status = 'active') as membros,
      (select count(*)::int from erp.invitations where accepted_at is null and revoked_at is null and expires_at > now()) as convites,
      (select count(*)::int from erp.items where archived_at is null) as itens,
      (select count(*)::int from erp.stock_balances b join erp.items i on i.id = b.item_id
        where i.archived_at is null and i.min_stock is not null and b.on_hand - b.reserved < i.min_stock) as estoque_baixo`
    ) as unknown as [{ empresas: number; unidades: number; membros: number; convites: number; itens: number; estoque_baixo: number }];
    return r;
  });
}
