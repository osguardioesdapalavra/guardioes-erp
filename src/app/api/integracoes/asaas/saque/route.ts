import { after } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { sendMail } from "@/server/modules/identity/mailer";

/**
 * Validação de saque do Asaas: ANTES de executar qualquer saque, transferência, pagamento de conta ou Pix pedido
 * pela API, o Asaas pergunta aqui. A resposta é SEMPRE "recusado": o ERP nunca move dinheiro, então qualquer
 * pedido desses pela API é de outra origem (chave vazada). O Daniel recebe um e-mail de alerta.
 * Saques feitos por ele no app ou no site do Asaas não passam por aqui (a validação fica ligada só para a API).
 */
const REFUSE = { status: "REFUSED", refuseReason: "Movimentações pela API estão bloqueadas pelo ERP dos Guardiões. Use o app do Asaas." };

export async function POST(req: Request) {
  let type = "desconhecido";
  let value = "";
  try {
    const d = JSON.parse((await req.text()).slice(0, 20_000)) as { type?: string; [k: string]: unknown };
    type = String(d.type ?? "desconhecido").slice(0, 40);
    const obj = Object.values(d).find((v) => v && typeof v === "object") as { value?: unknown } | undefined;
    value = obj?.value !== undefined ? String(obj.value).slice(0, 20) : "";
  } catch { /* recusa do mesmo jeito */ }
  console.warn("[asaas] movimentação pela API recusada", type, value);
  const alert = async () => {
    try {
      const rows = (await getDb().execute(sql`select distinct u.email from erp.cron_actors() c join erp.users u on u.id = c.user_id`)) as unknown as { email: string }[];
      for (const r of rows) {
        await sendMail({ to: r.email, subject: "ALERTA: tentativa de movimentar dinheiro no Asaas pela API (recusada)",
          text: `O ERP recusou agora um pedido de ${type}${value ? ` de R$ ${value}` : ""} feito pela API do Asaas.\n\n`
            + "O ERP nunca pede saques, então isso não veio dele. Nada foi movimentado.\n\n"
            + "O que fazer agora: entre no Asaas > Integrações > Chaves de API, desabilite todas as chaves e gere uma nova só de leitura. "
            + "Troque também a senha do Asaas." });
      }
    } catch (e) { console.error("alerta de saque", e); }
  };
  try { after(alert); } catch { void alert(); }   // fora de uma requisição (testes): manda direto
  return Response.json(REFUSE);
}
