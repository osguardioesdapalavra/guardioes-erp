import { afterEach, describe, expect, it, vi } from "vitest";
import { sendMail } from "@/server/modules/identity/mailer";

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; vi.restoreAllMocks(); });

describe("envio pelo Resend", () => {
  it("monta a chamada da API com remetente, destinatário e chave", async () => {
    process.env.MAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_teste_123";
    process.env.MAIL_FROM = "Guardiões <nao-responda@mail.exemplo.com.br>";
    process.env.MAIL_REPLY_TO = "contato@exemplo.com.br";
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "abc" }), { status: 200 }));
    const r = await sendMail({ to: "cliente@teste.com", subject: "Oi", text: "Corpo" });
    expect(r).toEqual({ id: "abc" });
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_teste_123");
    expect(JSON.parse(init.body as string)).toEqual({
      from: "Guardiões <nao-responda@mail.exemplo.com.br>", to: ["cliente@teste.com"], subject: "Oi", text: "Corpo",
      reply_to: "contato@exemplo.com.br",
    });
  });

  it("falha claramente sem configuração ou quando o provedor recusa", async () => {
    process.env.MAIL_PROVIDER = "resend";
    delete process.env.RESEND_API_KEY;
    await expect(sendMail({ to: "a@b.com", subject: "x", text: "y" })).rejects.toThrow(/RESEND_API_KEY/);
    process.env.RESEND_API_KEY = "re_x"; process.env.MAIL_FROM = "a@b.com";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"message":"domain not verified"}', { status: 403 }));
    await expect(sendMail({ to: "a@b.com", subject: "x", text: "y" })).rejects.toThrow(/403.*domain not verified/);
  });
});

