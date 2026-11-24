import { listMembers } from "@/server/modules/access/team";
import { apiActor, apiError, json } from "@/server/web/api";

export async function GET(req: Request) {
  try {
    return json({ data: await listMembers(await apiActor(req)) });
  } catch (e) { return apiError(e); }
}

