import { cronKeyOk, dailyRoutine } from "@/server/modules/marketing/monthly";

/** Chamado pela tarefa agendada do Netlify (netlify/functions/rotina-diaria.mjs). Sem a senha da tarefa: 404. */
export async function POST(req: Request) {
  if (!cronKeyOk(req.headers.get("x-cron"))) return new Response("Not found", { status: 404 });
  const report = await dailyRoutine();
  return Response.json({ ok: true, report }, { headers: { "cache-control": "no-store" } });
}
