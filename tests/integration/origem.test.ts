/** Painel Coleção Origem: chamada assinada (200), assinatura errada (401), cache de 10 min e último guardado se o site cair. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { origemMetrics, testOrigemConnection } from "@/server/modules/insights/origem";
import { makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);
const SECRET = "segredo-de-teste-com-32-caracteres!!";
const ENV = { ...process.env };
beforeAll(() => { process.env.SITE_WEBHOOK_SECRET = SECRET; });
afterAll(() => { process.env = ENV; });

const sample = { geradoEm: "2026-12-10T15:00:00Z", periodo: { de: "2026-11-10", ate: "2026-12-10", dias: 30 },
  contas: { total: 120, novas7: 18, novas30: 60, ativos7: 40, ativos30: 75, comColecao: 100, completas: 3, mediaGuardioes: 4.2, porGuardiao: { davi: 50 },
    comHistoria: 70, comMissao: 55, missoesTotal: 300, quizTotal: 210, quizCertos: 170 },
  fichas: { total: 140, comConta: 110, semConta: 30, porGuardiao: { davi: 25 } }, compradores: { clientes: 90, comConta: 54, pct: 60 },
  uso: { visitas: 900, visitasLogado: 500, origem: { ficha: 300, caixa: 40 }, cadastros: 60, logins: 120, missoes: 280, quiz: 200, quizCertos: 160, albunsCompletos: 2 },
  serie: [{ dia: "2026-12-10", novasContas: 3, fichas: 7, visitas: 40 }] };

/** o site de mentira confere a assinatura do mesmo jeito que o de verdade */
function fakeSite(state = { down: false, calls: 0 }) {
  const fetcher = (async (_url: string, init?: RequestInit) => {
    state.calls++;
    if (state.down) throw new TypeError("fetch failed");
    const h = new Headers(init?.headers);
    const ts = h.get("x-ts") ?? ""; const got = (h.get("x-assinatura") ?? "").replace(/^sha256=/, "");
    const want = createHmac("sha256", SECRET).update(`${ts}.origem-metricas`).digest("hex");
    const fresh = /^\d{13}$/.test(ts) && Math.abs(Date.now() - Number(ts)) < 5 * 60_000;
    const ok = fresh && got.length === 64 && timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(want, "hex"));
    return ok ? Response.json(sample) : Response.json({ erro: "assinatura" }, { status: 401 });
  }) as unknown as typeof fetch;
  return { fetcher, state };
}

describe("Coleção Origem", () => {
  it("assinada responde 200, assinatura errada 401 (a chave não aparece no resultado)", async () => {
    const s = fakeSite();
    const r = await testOrigemConnection({ fetcher: s.fetcher });
    expect(r).toEqual({ signed: 200, wrong: 401, error: null });
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("guarda por 10 minutos, Atualizar força, e se o site cair mostra o último guardado", async () => {
    const o = await makeOrg("Guardiões");
    const s = fakeSite();
    const a = await origemMetrics(o.actor, 30, { fetcher: s.fetcher });
    expect(a).toMatchObject({ fromCache: false, error: null });
    expect(a.data!.compradores.pct).toBe(60);
    const b = await origemMetrics(o.actor, 30, { fetcher: s.fetcher });
    expect(b.fromCache).toBe(true);
    expect(s.state.calls).toBe(1);
    s.state.down = true;
    const c = await origemMetrics(o.actor, 30, { fetcher: s.fetcher, force: true });
    expect(c.error).toMatch(/site/);
    expect(c.data!.contas.total).toBe(120);
  });
});
