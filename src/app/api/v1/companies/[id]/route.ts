import { getCompany } from "@/server/modules/organizations/organizations";
import { apiActor, apiError, json } from "@/server/web/api";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await apiActor(req);
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: { code: "not_found", message: "Empresa não encontrada." } }, 404);
    return json({ data: await getCompany(actor, id) });
  } catch (e) { return apiError(e); }
}

