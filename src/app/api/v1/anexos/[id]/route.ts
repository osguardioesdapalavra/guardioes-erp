import { getAttachment } from "@/server/modules/files/attachments";
import { apiActor, apiError } from "@/server/web/api";

/** Abre/baixa um anexo (NF, RPA, comprovante). Só quem vê o financeiro. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Não encontrado", { status: 404 });
    const a = await getAttachment(await apiActor(req), id);
    const safe = a.fileName.replace(/[^\w.\- ]/g, "_");
    return new Response(new Uint8Array(a.data), {
      headers: { "content-type": a.mime, "content-length": String(a.size), "cache-control": "private, no-store",
        "content-disposition": `${a.mime === "application/pdf" || a.mime.startsWith("image/") ? "inline" : "attachment"}; filename="${safe}"`,
        "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" },
    });
  } catch (e) { return apiError(e); }
}
