import { createCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { runAs } from "@/server/modules/access/context";
import { idempotent } from "@/server/modules/platform/idempotency";
import { apiActor, apiError, json, readJson } from "@/server/web/api";

export async function GET(req: Request) {
  try {
    const actor = await apiActor(req);
    const url = new URL(req.url);
    return json({ data: await listCompanies(actor, { includeArchived: url.searchParams.get("arquivadas") === "1" }) });
  } catch (e) { return apiError(e); }
}

/** Aceita o cabeçalho Idempotency-Key: repetir a mesma chamada não cria outra empresa. */
export async function POST(req: Request) {
  try {
    const actor = await apiActor(req);
    const body = await readJson(req);
    const key = req.headers.get("idempotency-key");
    const { result, replayed } = await runAs(actor, "company.manage", (tx) =>
      idempotent(tx, actor.orgId, "companies.create", key, body, () => createCompany(actor, body as never, { tx })));
    return json({ data: result }, replayed ? 200 : 201, replayed ? { "idempotent-replayed": "true" } : {});
  } catch (e) { return apiError(e); }
}

