// A cada 5 minutos: o ERP traz pedidos novos e pagamentos do site, manda ao site o que ficou na fila
// (enviado, desfazer envio, nota) e confere site × ERP. Mesma senha derivada da rotina diária: nada novo para configurar.
import { createHash } from "node:crypto";
export default async () => {
  const src = process.env.CRON_SECRET || process.env.DATABASE_URL;
  const base = (process.env.URL || process.env.APP_URL || "").replace(/\/$/, "");
  if (!src || !base) { console.error("sincronizar-site: falta DATABASE_URL ou URL"); return; }
  const key = createHash("sha256").update(`erp-cron:${src}`).digest("hex");
  const r = await fetch(`${base}/api/cron/site`, { method: "POST", headers: { "x-cron": key } });
  console.log("sincronizar-site", r.status, (await r.text()).slice(0, 1500));
};
export const config = { schedule: "*/5 * * * *" };
