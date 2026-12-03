/**
 * Cifra segredos de integrações (tokens OAuth) antes de irem ao banco: AES-256-GCM.
 * A chave sai de INTEGRATIONS_KEY ou, na falta, do Client Secret do Melhor Envio (que só existe na Netlify).
 * Trocar a chave = reconectar a integração (os tokens antigos deixam de abrir).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DomainError } from "./errors";

function key(): Buffer {
  const src = process.env.INTEGRATIONS_KEY || process.env.MELHORENVIO_CLIENT_SECRET;
  if (!src) throw new DomainError("invalid_state", "Falta a chave das integrações na Netlify (MELHORENVIO_CLIENT_SECRET).");
  return createHash("sha256").update(`erp-integracoes:${src}`).digest();
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}

export function open(box: string): string {
  const [v, iv, tag, enc] = box.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new DomainError("invalid_state", "Credencial da integração em formato inválido: reconecte.");
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
  } catch {
    throw new DomainError("invalid_state", "Não consegui abrir a credencial da integração (a chave mudou?): reconecte.");
  }
}
