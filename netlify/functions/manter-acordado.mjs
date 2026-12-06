// Mantém o ERP acordado: a cada 5 minutos chama /api/health (que também consulta o banco).
// Sem isso, depois de alguns minutos parado o servidor "dorme" e o próximo clique espera 3 a 6 segundos para ele ligar.
export default async () => {
  const base = (process.env.URL || process.env.APP_URL || "").replace(/\/$/, "");
  if (!base) return;
  const started = Date.now();
  try {
    const r = await fetch(`${base}/api/health`, { headers: { "cache-control": "no-store" } });
    console.log("manter-acordado", r.status, Date.now() - started, "ms", (await r.text()).slice(0, 200));
  } catch (e) { console.error("manter-acordado", String(e)); }
};

export const config = { schedule: "*/5 * * * *" };
