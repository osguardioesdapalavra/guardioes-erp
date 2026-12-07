/**
 * Envio de e-mails transacionais. Em desenvolvimento ("console") a mensagem
 * vai para o log do servidor. Em produção um provedor real é obrigatório:
 * sem ele, convites e recuperação de senha não chegam a ninguém.
 */
export type Mail = { to: string; subject: string; text: string; html?: string };

const sent: Mail[] = [];   // usado pelos testes

export async function sendMail(m: Mail) {
  const provider = process.env.MAIL_PROVIDER ?? "console";
  if (provider === "console") {
    sent.push(m);
    if (process.env.NODE_ENV !== "test") console.info(`[e-mail → ${m.to}] ${m.subject}\n${m.text}`);
    return;
  }
  if (provider === "file") {
    // Só para desenvolvimento e testes de ponta a ponta: grava cada e-mail como uma linha JSON.
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.MAIL_FILE ?? "mail-outbox.jsonl", JSON.stringify({ ...m, at: new Date().toISOString() }) + "\n");
    return;
  }
  if (provider === "resend") return sendViaResend(m);
  throw new Error(`Provedor de e-mail "${provider}" desconhecido (use console, file ou resend)`);
}

/**
 * Resend (API REST oficial). Variáveis: RESEND_API_KEY (só envio) e MAIL_FROM,
 * ex.: "Guardiões da Palavra <nao-responda@mail.osguardioesdapalavra.com.br>".
 * MAIL_REPLY_TO opcional (para onde vão as respostas do cliente).
 */
async function sendViaResend(m: Mail) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) throw new Error("Configure RESEND_API_KEY e MAIL_FROM para enviar pelo Resend");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}),
      ...(process.env.MAIL_REPLY_TO ? { reply_to: process.env.MAIL_REPLY_TO } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // Não registra o corpo do e-mail (pode conter link de senha); só o status e a resposta do provedor.
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Resend recusou o envio (${res.status}): ${detail}`);
  }
  return (await res.json().catch(() => ({}))) as { id?: string };
}

export const mailOutbox = {
  all: () => [...sent],
  last: (to?: string) => [...sent].reverse().find((m) => !to || m.to.toLowerCase() === to.toLowerCase()),
  clear: () => { sent.length = 0; },
};

export function appUrl(path: string) {
  return new URL(path, process.env.APP_URL ?? "http://localhost:3000").toString();
}
