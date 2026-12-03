import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { authorizeUrl, connectMelhorEnvio, disconnectMelhorEnvio, meFetch, melhorEnvioStatus } from "@/server/modules/integrations/melhorenvio";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeAll(() => {
  process.env.MELHORENVIO_CLIENT_ID = "12345";
  process.env.MELHORENVIO_CLIENT_SECRET = "segredo-de-teste";
  process.env.APP_URL = "https://erp.exemplo";
  delete process.env.MELHORENVIO_ENV;
});
beforeEach(resetDb);

type Call = { url: string; body: Record<string, unknown> | null; auth: string | null; ua: string | null };
function fakeMe(opts: { expiresIn?: number } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const f = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const h = new Headers(init?.headers);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, auth: h.get("authorization"), ua: h.get("user-agent") });
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/oauth/token")) { n++; return ok({ token_type: "Bearer", expires_in: opts.expiresIn ?? 2592000, access_token: `acesso-${n}`, refresh_token: `renova-${n}` }); }
    if (url.endsWith("/api/v2/me")) return ok({ firstname: "Daniel", lastname: "Tavares", email: "dono@exemplo.com" });
    if (url.endsWith("/api/v2/me/companies")) return ok({ data: [{ id: 7, name: "Guardiões da Palavra", document: "11222333000181" }] });
    if (url.endsWith("/api/v2/me/balance")) return ok({ balance: 87.5, reserved: 0, debts: 0 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe("Melhor Envio · conexão OAuth", () => {
  it("monta o link de autorização com o retorno do ERP e os escopos de etiqueta", () => {
    const u = new URL(authorizeUrl("estado-123"));
    expect(u.origin).toBe("https://melhorenvio.com.br");
    expect(u.searchParams.get("redirect_uri")).toBe("https://erp.exemplo/api/integracoes/melhorenvio/callback");
    expect(u.searchParams.get("state")).toBe("estado-123");
    expect(u.searchParams.get("scope")).toContain("shipping-generate");
  });

  it("conecta, guarda os tokens cifrados, mostra conta, lojas e saldo, e desconecta", async () => {
    const o = await makeOrg();
    const me = fakeMe();
    const acc = await connectMelhorEnvio(o.actor, "codigo-de-autorizacao-1", me.f);
    expect(acc).toMatchObject({ name: "Daniel Tavares", email: "dono@exemplo.com", companies: [{ id: "7", name: "Guardiões da Palavra" }] });
    const tok = me.calls.find((c) => c.url.endsWith("/oauth/token"))!;
    expect(tok.body).toMatchObject({ grant_type: "authorization_code", client_id: "12345", code: "codigo-de-autorizacao-1" });
    expect(me.calls.every((c) => c.ua?.includes("@"))).toBe(true);   // User-Agent com e-mail (exigência do ME)

    const [row] = await adminSql()`select access_token_enc, refresh_token_enc from erp.integrations`;
    expect(row.access_token_enc).not.toContain("acesso-1");
    expect(row.refresh_token_enc).not.toContain("renova-1");

    const s = await melhorEnvioStatus(o.actor, me.f);
    expect(s).toMatchObject({ configured: true, env: "producao", balance: 87.5, problem: null });
    expect(me.calls.at(-1)!.auth).toBe("Bearer acesso-1");

    const log = await adminSql()`select action from erp.audit_log where entity_type = 'integration'`;
    expect(log.map((r) => r.action)).toContain("integration.connected");

    await disconnectMelhorEnvio(o.actor);
    expect((await melhorEnvioStatus(o.actor, me.f)).connection).toBeNull();
    await expect(meFetch(o.actor, "sales.read", "/api/v2/me/balance", { method: "GET" }, me.f)).rejects.toThrow(/não conectado/);
  });

  it("renova o token sozinho quando falta pouco para vencer", async () => {
    const o = await makeOrg();
    const me = fakeMe({ expiresIn: 3600 });   // vence em 1 h: renova na próxima chamada
    await connectMelhorEnvio(o.actor, "codigo-de-autorizacao-2", me.f);
    await meFetch(o.actor, "sales.read", "/api/v2/me/balance", { method: "GET" }, me.f);
    const refresh = me.calls.filter((c) => c.url.endsWith("/oauth/token")).at(-1)!;
    expect(refresh.body).toMatchObject({ grant_type: "refresh_token", refresh_token: "renova-1" });
    expect(me.calls.at(-1)!.auth).toBe("Bearer acesso-2");
  });

  it("só quem configura integrações pode conectar", async () => {
    const o = await makeOrg();
    await expect(connectMelhorEnvio({ ...o.actor, userId: "00000000-0000-0000-0000-000000000000" }, "codigo-de-autorizacao-3", fakeMe().f)).rejects.toThrow();
  });
});
