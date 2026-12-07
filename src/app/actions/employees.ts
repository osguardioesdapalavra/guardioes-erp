"use server";

import { revalidatePath } from "next/cache";
import { inviteEmployee, makeSeller, saveEmployee } from "@/server/modules/workspace/employees";
import { changeMemberRole, setMemberStatus } from "@/server/modules/access/team";
import { requireTenant } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

const actorOf = async () => { const t = await requireTenant(); return { userId: t.userId, orgId: t.orgId, ip: t.ip }; };
const touch = () => { revalidatePath("/app/cadastros/funcionarios"); revalidatePath("/app/equipe"); revalidatePath("/app/comercial/vendedores"); };

export async function saveEmployeeAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await saveEmployee(await actorOf(), str(f, "id") || null, {
      name: str(f, "name"), jobTitle: str(f, "jobTitle"), department: str(f, "department"), doc: str(f, "doc"), phone: str(f, "phone"),
      email: str(f, "email"), hiredOn: str(f, "hiredOn"), status: (str(f, "status") || "ativo") as "ativo", leftOn: str(f, "leftOn"), notes: str(f, "notes"),
    });
    touch();
    return { ok: true, message: "Funcionário salvo.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function inviteEmployeeAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const inv = await inviteEmployee(await actorOf(), str(f, "id"), str(f, "roleId"));
    touch();
    const noMail = !process.env.MAIL_PROVIDER || process.env.MAIL_PROVIDER === "console";
    return { ok: true, at: Date.now(), message: noMail
      ? `Acesso liberado. O envio de e-mail ainda não está ligado: mande este link para a pessoa pelo WhatsApp (vale 7 dias, só para o e-mail cadastrado): ${inv.link}`
      : "Convite enviado por e-mail. Quando a pessoa aceitar, o acesso aparece aqui." };
  } catch (e) { return toFormState(e); }
}

export async function employeeRoleAction(_: FormState, f: FormData): Promise<FormState> {
  try { await changeMemberRole(await actorOf(), str(f, "membershipId"), str(f, "roleId")); touch(); return { ok: true, message: "Acesso alterado.", at: Date.now() }; }
  catch (e) { return toFormState(e); }
}

export async function employeeAccessAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const on = str(f, "status") === "active";
    await setMemberStatus(await actorOf(), str(f, "membershipId"), on ? "active" : "suspended");
    touch();
    return { ok: true, message: on ? "Acesso reativado." : "Acesso suspenso.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function makeSellerAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await makeSeller(await actorOf(), str(f, "id"), { kind: (str(f, "kind") || "interno") as "interno", commissionPct: str(f, "commissionPct") || "0" });
    touch(); revalidatePath("/app/comercial");
    return { ok: true, message: "Vendedor criado. Defina a carteira e a meta em Comercial.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}
