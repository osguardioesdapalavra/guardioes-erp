// Tarefa agendada do ERP: todo dia às 06h de Brasília (09h UTC) chama /api/cron/diario, que traz pedidos do site,
// fecha o mês dos Embaixadores no dia 1 (repasses para o dia 10, resumo por e-mail) e leva os Pix pagos ao painel deles.
// A senha é derivada do mesmo segredo que o ERP já tem (CRON_SECRET ou DATABASE_URL): nada novo para configurar.
import { createHash } from "node:crypto";

export default async () => {
  const src = process.env.CRON_SECRET || process.env.DATABASE_URL;
  const base = (process.env.URL || process.env.APP_URL || "").replace(/\/$/, "");
  if (!src || !base) { console.error("rotina-diaria: falta DATABASE_URL ou URL"); return; }
  const key = createHash("sha256").update(`erp-cron:${src}`).digest("hex");
  const r = await fetch(`${base}/api/cron/diario`, { method: "POST", headers: { "x-cron": key } });
  console.log("rotina-diaria", r.status, (await r.text()).slice(0, 2000));
};

export const config = { schedule: "0 9 * * *" };
