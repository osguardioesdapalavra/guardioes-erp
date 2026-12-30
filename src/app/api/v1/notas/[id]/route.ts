import { saleInvoiceXml } from "@/server/modules/sales/sale-invoices";
import { apiActor, apiError } from "@/server/web/api";

/** Baixa o XML guardado de uma nota de venda (para o contador). Só quem vê pedidos. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Não encontrado", { status: 404 });
    const n = await saleInvoiceXml(await apiActor(req), id);
    return new Response(n.xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "private, no-store",
      "content-disposition": `attachment; filename="NFe${n.key}.xml"`, "x-content-type-options": "nosniff" } });
  } catch (e) { return apiError(e); }
}
