import { createUnit } from "@/server/modules/organizations/organizations";
import { apiActor, apiError, json, readJson } from "@/server/web/api";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await apiActor(req);
    const { id } = await params;
    const body = await readJson(req);
    return json({ data: await createUnit(actor, id, body as never) }, 201);
  } catch (e) { return apiError(e); }
}

