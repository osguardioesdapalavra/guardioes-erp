"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createCompany, createUnit, setCompanyArchived, setUnitArchived, updateCompany, updateOrganization,
} from "@/server/modules/organizations/organizations";
import {
  changeMemberRole, createInvitation, revokeInvitation, setMemberStatus, updateRolePermissions,
} from "@/server/modules/access/team";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => {
  const t = await requireTenant();
  return { userId: t.userId, orgId: t.orgId, ip: t.ip };
};

function companyFields(f: FormData) {
  return {
    legalName: str(f, "legalName"), tradeName: str(f, "tradeName"), cnpj: str(f, "cnpj"),
    taxRegime: (str(f, "taxRegime") || "nao_definido") as "nao_definido",
    stateReg: str(f, "stateReg"), city: str(f, "city"), uf: str(f, "uf"),
    ...(f.has("pixKey") ? { pixKey: str(f, "pixKey") } : {}),
  };
}

export async function createCompanyAction(_: FormState, f: FormData): Promise<FormState> {
  let id: string;
  try {
    const c = await createCompany(await actorOf(), companyFields(f));
    id = c!.id;
  } catch (e) { return toFormState(e); }
  redirect(`/app/empresas/${id}`);
}

export async function updateCompanyAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateCompany(await actorOf(), str(f, "id"), companyFields(f));
    revalidatePath(`/app/empresas/${str(f, "id")}`);
    return { ok: true, message: "Empresa atualizada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function archiveCompanyAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await setCompanyArchived(await actorOf(), str(f, "id"), str(f, "archived") === "1");
    revalidatePath(`/app/empresas/${str(f, "id")}`);
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function createUnitAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await createUnit(await actorOf(), str(f, "companyId"), {
      name: str(f, "name"), kind: (str(f, "kind") || "fabrica") as "fabrica", city: str(f, "city"), uf: str(f, "uf"),
    });
    revalidatePath(`/app/empresas/${str(f, "companyId")}`);
    return { ok: true, message: "Unidade criada.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function archiveUnitAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await setUnitArchived(await actorOf(), str(f, "id"), str(f, "archived") === "1");
    revalidatePath(`/app/empresas/${str(f, "companyId")}`);
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function updateOrgAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateOrganization(await actorOf(), {
      name: str(f, "name"), timezone: str(f, "timezone"), currency: "BRL", locale: "pt-BR",
    });
    revalidatePath("/app", "layout");
    return { ok: true, message: "Configurações salvas.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function inviteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const inv = await createInvitation(await actorOf(), { email: str(f, "email"), roleId: str(f, "roleId") });
    revalidatePath("/app/equipe");
    // sem provedor de e-mail, quem convidou recebe o link para mandar pelo WhatsApp (só ela vê, uma vez)
    const noMail = !process.env.MAIL_PROVIDER || process.env.MAIL_PROVIDER === "console";
    return { ok: true, at: Date.now(), message: noMail
      ? `Convite criado. O envio de e-mail ainda não está ligado: copie este link e mande para a pessoa (vale 7 dias, só para o e-mail convidado): ${inv.link}`
      : "Convite enviado por e-mail." };
  } catch (e) { return toFormState(e); }
}

export async function revokeInviteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await revokeInvitation(await actorOf(), str(f, "id"));
    revalidatePath("/app/equipe");
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function memberRoleAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await changeMemberRole(await actorOf(), str(f, "membershipId"), str(f, "roleId"));
    revalidatePath("/app/equipe");
    return { ok: true, message: "Papel alterado.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function memberStatusAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await setMemberStatus(await actorOf(), str(f, "membershipId"), str(f, "status") === "active" ? "active" : "suspended");
    revalidatePath("/app/equipe");
    return { ok: true, at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function rolePermissionsAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await updateRolePermissions(await actorOf(), str(f, "roleId"), f.getAll("perm").map(String));
    revalidatePath("/app/equipe");
    return { ok: true, message: "Permissões salvas. Valem imediatamente para quem tem esse papel.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
