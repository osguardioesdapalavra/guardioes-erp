import { exportOrgBackup } from "@/server/modules/admin/backup";
import { apiActor, apiError } from "@/server/web/api";

/** Baixa um JSON com todos os dados da organização (Configurações › Backup). */
export async function GET(req: Request) {
  try {
    const b = await exportOrgBackup(await apiActor(req));
    const day = b.geradoEm.slice(0, 10);
    return new Response(JSON.stringify(b, (_, v) => (typeof v === "bigint" ? v.toString() : v)), {
      headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="erp-backup-${day}.json"`,
        "cache-control": "no-store" },
    });
  } catch (e) { return apiError(e); }
}

