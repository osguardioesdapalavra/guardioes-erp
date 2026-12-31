/**
 * Anexos (NF, RPA, comprovante). O arquivo fica dentro do banco (bytea, até 4 MB): mesma RLS da empresa, mesmo backup,
 * nenhuma chave nova. Só PDF, imagem (JPG, PNG, WebP) e XML.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { attachments } from "@/server/db/schema";
import { DomainError } from "@/server/lib/errors";
import { runAs, type Actor, type TenantCtx } from "@/server/modules/access/context";

export const MAX_FILE = 4 * 1024 * 1024;
export type UploadedFile = { name: string; type: string; bytes: Buffer };
const ALLOWED: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", xml: "application/xml" };

/** Confere o tipo pelos primeiros bytes (não confia só na extensão nem no navegador). */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  const head = b.subarray(0, 200).toString("utf8").replace(/^﻿/, "").trimStart();
  if (head.startsWith("<?xml") || head.startsWith("<nfeProc") || head.startsWith("<NFe")) return "application/xml";
  return null;
}

export function checkFile(f: UploadedFile): { mime: string; name: string } {
  if (!f.bytes.length) throw new DomainError("validation", "Arquivo vazio.");
  if (f.bytes.length > MAX_FILE) throw new DomainError("validation", "Arquivo maior que 4 MB. Mande um PDF ou uma foto menor.");
  const mime = sniff(f.bytes);
  const ext = (f.name.split(".").pop() ?? "").toLowerCase();
  if (!mime || (ALLOWED[ext] && ALLOWED[ext] !== mime && !(mime === "application/xml" && ext === "xml")))
    throw new DomainError("validation", "Envie PDF, foto (JPG, PNG, WebP) ou XML.");
  const name = f.name.replace(/[\\/\u0000-\u001f]/g, "").trim().slice(-160) || `arquivo.${Object.keys(ALLOWED).find((k) => ALLOWED[k] === mime)}`;
  return { mime, name };
}

export async function saveAttachmentTx(tx: Tx, ctx: Pick<TenantCtx, "orgId" | "userId">,
  a: { entityType: "partner_payout" | "fin_entry" | "purchase" | "crm_visit"; entityId: string; kind: "nf" | "rpa" | "comprovante" | "foto" | "outro"; file: UploadedFile }) {
  const { mime, name } = checkFile(a.file);
  const [r] = await tx.insert(attachments).values({
    orgId: ctx.orgId, entityType: a.entityType, entityId: a.entityId, kind: a.kind, fileName: name, mime, size: a.file.bytes.length,
    sha256: createHash("sha256").update(a.file.bytes).digest("hex"), data: a.file.bytes, createdBy: ctx.userId,
  }).returning({ id: attachments.id });
  return r.id;
}

/** Arquivo para download (só quem vê o financeiro). */
export async function getAttachment(actor: Actor, id: string) {
  return runAs(actor, "finance.read", async (tx) => {
    const [a] = await tx.select().from(attachments).where(eq(attachments.id, id));
    if (!a) throw new DomainError("not_found", "Anexo não encontrado.");
    return a;
  });
}

export async function deleteAttachment(actor: Actor, id: string) {
  return runAs(actor, "finance.manage", async (tx) => {
    const r = await tx.delete(attachments).where(and(eq(attachments.id, id))).returning({ id: attachments.id });
    if (!r.length) throw new DomainError("not_found", "Anexo não encontrado.");
  });
}

/** FormData → arquivo (ou null se o campo veio vazio). */
export async function fileFrom(f: FormData, key: string): Promise<UploadedFile | null> {
  const v = f.get(key);
  if (!v || typeof v === "string" || !("arrayBuffer" in v) || v.size === 0) return null;
  return { name: v.name || key, type: v.type, bytes: Buffer.from(await v.arrayBuffer()) };
}
