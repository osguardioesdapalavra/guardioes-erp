"use server";

import { redirect } from "next/navigation";
import { inScope } from "@/server/db/client";
import { DomainError } from "@/server/lib/errors";
import {
  changePassword, createSessionFor, createUser, login, logout, parseOrThrow, requestPasswordReset, resetPassword, revokeSession,
  setActiveOrg,
} from "@/server/modules/identity/identity";
import { acceptInvitation } from "@/server/modules/access/team";
import { assertSignupAllowed } from "@/server/modules/identity/signup-policy";
import { companySchema, createOrganization, listMyOrganizations } from "@/server/modules/organizations/organizations";
import { clearSessionCookie, getSession, requestMeta, requireSession, setSessionCookie } from "@/server/web/session";
import { str, toFormState, type FormState } from "@/server/web/form";

/** Só volta para caminhos internos conhecidos (evita redirecionamento aberto). */
function safeNext(next: string) {
  return /^\/(app(\/|$)|convite\?token=[\w-]+$)/.test(next) ? next : "/app";
}

export async function loginAction(_: FormState, f: FormData): Promise<FormState> {
  let dest = "/app";
  try {
    const s = await login({ email: str(f, "email"), password: str(f, "password") }, await requestMeta());
    await setSessionCookie(s.token, s.expiresAt);
    dest = safeNext(str(f, "next"));
  } catch (e) { return toFormState(e); }
  redirect(dest);
}

/** Cria a conta, a organização e (opcional) a primeira empresa, e já entra. */
export async function signupAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const meta = await requestMeta();
    assertSignupAllowed(str(f, "email"));
    if (str(f, "password") !== str(f, "password2")) {
      throw new DomainError("validation", "As senhas não conferem.", { password2: "As senhas não conferem." });
    }
    const orgName = str(f, "orgName").trim();
    if (orgName.length < 2) throw new DomainError("validation", "Dê um nome à organização.", { orgName: "Obrigatório." });
    const legalName = str(f, "legalName").trim();
    const company = legalName ? { legalName, cnpj: str(f, "cnpj"), uf: str(f, "uf"), city: str(f, "city") } : null;
    if (company) parseOrThrow(companySchema, company);   // valida antes de criar a conta (sem conta "órfã")
    const user = await inScope({}, (tx) => createUser(tx, { name: str(f, "name"), email: str(f, "email"), password: str(f, "password") }));
    const org = await createOrganization(user!.id, {
      name: orgName, company, unitName: company ? "Unidade principal" : null,
    }, meta);
    const s = await createSessionFor(user!.id, meta, org.orgId);
    await setSessionCookie(s.token, s.expiresAt);
  } catch (e) { return toFormState(e); }
  redirect("/app");
}

export async function logoutAction() {
  const s = await getSession();
  if (s) await logout(s.sessionId, s.userId);
  await clearSessionCookie();
  redirect("/entrar");
}

export async function forgotAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    await requestPasswordReset(str(f, "email"), await requestMeta());
    return { ok: true, message: "Se esse e-mail tiver conta, enviamos um link para criar uma nova senha. Ele vale por 1 hora." };
  } catch (e) { return toFormState(e); }
}

export async function resetAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    if (str(f, "password") !== str(f, "password2")) throw new DomainError("validation", "As senhas não conferem.");
    await resetPassword(str(f, "token"), str(f, "password"), await requestMeta());
    return { ok: true, message: "Senha redefinida. Por segurança, encerramos as sessões abertas. Entre com a nova senha." };
  } catch (e) { return toFormState(e); }
}

export async function acceptInviteAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const meta = await requestMeta();
    const s = await getSession();
    const r = await acceptInvitation(str(f, "token"), s
      ? { sessionUser: { id: s.userId, email: s.user.email } }
      : { newAccount: { name: str(f, "name"), password: str(f, "password") } }, meta);
    if (r.session) await setSessionCookie(r.session.token, r.session.expiresAt);
    else if (s) await setActiveOrg(s.sessionId, s.userId, r.orgId);
  } catch (e) { return toFormState(e); }
  redirect("/app");
}

export async function switchOrgAction(f: FormData) {
  const s = await requireSession();
  const orgId = str(f, "orgId");
  const mine = await listMyOrganizations(s.userId);
  if (mine.some((o) => o.id === orgId)) await setActiveOrg(s.sessionId, s.userId, orgId);
  redirect("/app");
}

export async function createOrgAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const s = await requireSession();
    assertSignupAllowed(s.user.email);
    const meta = await requestMeta();
    const legalName = str(f, "legalName").trim();
    const org = await createOrganization(s.userId, {
      name: str(f, "orgName"),
      company: legalName ? { legalName, cnpj: str(f, "cnpj"), uf: str(f, "uf"), city: str(f, "city") } : null,
      unitName: legalName ? "Unidade principal" : null,
    }, meta);
    await setActiveOrg(s.sessionId, s.userId, org.orgId);
  } catch (e) { return toFormState(e); }
  redirect("/app");
}

export async function changePasswordAction(_: FormState, f: FormData): Promise<FormState> {
  try {
    const s = await requireSession();
    if (str(f, "password") !== str(f, "password2")) throw new DomainError("validation", "As senhas novas não conferem.");
    await changePassword(s.userId, s.sessionId, str(f, "current"), str(f, "password"));
    return { ok: true, message: "Senha alterada. As outras sessões foram encerradas.", at: Date.now() };
  } catch (e) { return toFormState(e); }
}

export async function revokeSessionAction(f: FormData) {
  const s = await requireSession();
  const id = str(f, "sessionId");
  if (id && id !== s.sessionId) await revokeSession(s.userId, id).catch(() => {});
  redirect("/app/conta");
}

