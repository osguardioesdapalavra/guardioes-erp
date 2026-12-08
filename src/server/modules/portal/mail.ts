/**
 * E-mails do Portal do Lojista, com a mesma cara do pedido de venda (faixa azul, botão amarelo).
 * Tabelas e estilo inline: funciona no Gmail e no Outlook.
 */
import { esc } from "@/server/modules/sales/documents";

export type BrandMail = {
  who: string;
  subtitle: string;
  first: string;
  /** título grande no começo (ex.: aprovação) */
  headline?: string;
  paragraphs: string[];
  rows?: [string, string][];
  cta?: { label: string; url: string; note?: string };
  phone?: string | null;
  footer?: string;
};

export function brandHtml(m: BrandMail) {
  const phone = m.phone?.replace(/\D/g, "");
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f2ec;font-family:Arial,Helvetica,sans-serif;color:#1c2033">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f2ec;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:#13206b;padding:22px 28px">
  <div style="font-size:22px;font-weight:800;color:#ffc928;letter-spacing:.3px">${esc(m.who)}</div>
  <div style="font-size:13px;color:#cfd6ff;margin-top:2px">${esc(m.subtitle)}</div>
</td></tr>
<tr><td style="padding:26px 28px 8px">
  ${m.headline ? `<p style="margin:0 0 6px;font-size:40px;line-height:1">🎉</p><h1 style="margin:0 0 16px;font-size:28px;line-height:1.15;font-weight:800;color:#13206b">${esc(m.headline)}</h1>` : ""}
  <p style="margin:0 0 12px;font-size:17px;font-weight:700">Olá, ${esc(m.first)}!</p>
  ${m.paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#3a4060">${esc(p)}</p>`).join("")}
  ${m.rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fb;border-radius:12px">
    ${m.rows.map(([k, v]) => `<tr><td style="padding:9px 14px;font-size:13px;color:#5b6178">${esc(k)}</td><td style="padding:9px 14px;font-size:14px;font-weight:700;text-align:right">${esc(v)}</td></tr>`).join("")}
  </table>` : ""}
</td></tr>
${m.cta ? `<tr><td align="center" style="padding:22px 28px 6px">
  <a href="${esc(m.cta.url)}" style="display:inline-block;background:#ffc928;color:#13206b;font-weight:800;font-size:16px;text-decoration:none;padding:14px 28px;border-radius:999px">${esc(m.cta.label)}</a>
  ${m.cta.note ? `<p style="margin:12px 0 0;font-size:12px;color:#5b6178">${esc(m.cta.note)}</p>` : ""}
</td></tr>` : ""}
<tr><td style="padding:22px 28px 26px;font-size:13px;color:#5b6178;line-height:1.5">
  Qualquer dúvida, é só responder este e-mail${phone ? ` ou chamar no <a href="https://wa.me/55${phone}" style="color:#13206b;font-weight:700">WhatsApp</a>` : ""}.<br>${esc(m.footer ?? "Obrigado pela parceria!")}<br><b style="color:#1c2033">${esc(m.who)}</b>
</td></tr>
</table>
</td></tr></table></body></html>`;
}

export function brandText(m: BrandMail) {
  return [...(m.headline ? [`🎉 ${m.headline}`, ""] : []), `Olá, ${m.first}!`, "", ...m.paragraphs.flatMap((p) => [p, ""]),
    ...(m.rows ?? []).map(([k, v]) => `${k}: ${v}`), ...(m.rows?.length ? [""] : []),
    ...(m.cta ? [`${m.cta.label}: ${m.cta.url}`, ""] : []),
    `Qualquer dúvida, é só responder este e-mail${m.phone ? ` ou chamar no WhatsApp ${m.phone}` : ""}.`, m.footer ?? "Obrigado pela parceria!", m.who].join("\n");
}
