import { DomainError } from "@/server/lib/errors";

/**
 * Quem pode criar uma organização nova.
 * SIGNUP_ALLOWLIST vazio → aberto (desenvolvimento e, no futuro, o SaaS).
 * SIGNUP_ALLOWLIST="a@x.com, b@y.com" → só esses e-mails criam conta/organização pela tela.
 * Quem chega por convite não passa por aqui: o convite já é a autorização.
 */
export function signupAllowed(email: string, raw = process.env.SIGNUP_ALLOWLIST): boolean {
  const list = (raw ?? "").split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.length === 0 || list.includes(email.trim().toLowerCase());
}

export function assertSignupAllowed(email: string) {
  if (!signupAllowed(email)) {
    throw new DomainError("forbidden", "Cadastro fechado neste ambiente. Peça um convite ao administrador.");
  }
}

