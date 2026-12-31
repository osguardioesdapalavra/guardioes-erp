import { crmPhoto } from "@/server/modules/crm/crm";
import { apiActor, apiError } from "@/server/web/api";

/** Foto da caixa no balcão tirada na visita. Só quem vê o CRM. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Não encontrado", { status: 404 });
    const a = await crmPhoto(await apiActor(req), id);
    return new Response(new Uint8Array(a.data), {
      headers: { "content-type": a.mime, "cache-control": "private, max-age=3600", "content-disposition": "inline",
        "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; sandbox" },
    });
  } catch (e) { return apiError(e); }
}
