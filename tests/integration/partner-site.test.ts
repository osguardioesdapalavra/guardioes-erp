/* eslint-disable @typescript-eslint/no-explicit-any -- dublês de teste do site, com JSON livre */
import { beforeEach, describe, expect, it } from "vitest";
import { partnerDetail, partnersOverview } from "@/server/modules/marketing/partners";
import { addEnvoyContent, newPanelLink, saveEnvoy, setEnvoyActive, setEnvoyContentStatus } from "@/server/modules/marketing/partner-site";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(async () => {
  await resetDb();
  process.env.SITE_PEDIDOS_SENHA = "senha-do-site";
  process.env.MELHORENVIO_CLIENT_SECRET = "segredo-de-teste";
});

/** Site falso com as mesmas ações do admin (salvar, ativo, link, evento, evento-status). */
function fakeSite() {
  const db = new Map<string, Record<string, any>>();
  const calls: Record<string, any>[] = [];
  let seq = 0;
  const tok = () => (++seq).toString(16).padStart(48, "a");
  const f = (async (_url: string, init: RequestInit) => {
    const d = JSON.parse(String(init.body));
    calls.push(d);
    if ((init.headers as Record<string, string>)["x-senha"] !== "senha-do-site") return new Response(JSON.stringify({ erro: "Senha incorreta" }), { status: 401 });
    const ok = (p: Record<string, any>) => new Response(JSON.stringify({ ok: true, parceiro: { ...p, resumo: {}, vendas: [] } }), { status: 200 });
    if (d.acao === "salvar") {
      const x = d.parceiro, old = x.id ? db.get(x.id) : null;
      const cupom = (x.cupom || old?.cupom || `${String(x.instagram || "GUARDIAO").toUpperCase()}${x.descontoPct}`);
      if ([...db.values()].some((y) => y.cupom === cupom && y.id !== x.id)) return new Response(JSON.stringify({ erro: `O cupom ${cupom} já existe.` }), { status: 409 });
      const p = { ...old, ...x, id: old?.id ?? `s${db.size + 1}`, numero: old?.numero ?? x.numero, cupom,
        cuponsAntigos: old && old.cupom !== cupom ? [old.cupom] : old?.cuponsAntigos ?? [], token: old?.token ?? tok(), ativo: old?.ativo ?? true,
        eventos: old?.eventos ?? [], pagamentos: [], criado: old?.criado ?? "2026-12-05T20:00:00Z" };
      db.set(p.id, p); return ok(p);
    }
    const p = db.get(d.id)!;
    if (d.acao === "ativo") p.ativo = d.ativo;
    if (d.acao === "link") p.token = tok();
    if (d.acao === "evento") p.eventos.push({ id: `e${p.eventos.length + 1}`, ...d.evento, status: "combinado" });
    if (d.acao === "evento-status") { const e = p.eventos.find((x: any) => x.id === d.evento); e.status = d.status; if (d.link !== undefined) e.link = d.link; }
    return ok(p);
  }) as unknown as typeof fetch;
  return { f, db, calls };
}

const ana = { name: "Ana Ferreira", gender: "a" as const, instagram: "@anaferreira", whatsapp: "(47) 98888-7777", email: "Ana@x.com", pix: "ana@pix",
  city: "Itajaí", notes: "", model: "ambos" as const, discountPct: "10", commissionPct: "12,5", coupon: "",
  cep: "88301-000", street: "Rua Hercílio Luz", number: "100", complement: "", district: "Centro", uf: "sc" };

describe("Embaixadores cadastrados no ERP e enviados ao site", () => {
  it("convocar: número do ERP, cupom ativo, token só cifrado e link do painel na tela", async () => {
    const o = await makeOrg("Guardiões");
    const site = fakeSite();
    const r = await saveEnvoy(o.actor, null, ana, site.f);
    expect(r).toMatchObject({ number: 1, coupon: "ANAFERREIRA10" });
    expect(site.calls[0]).toMatchObject({ acao: "salvar", parceiro: { nome: "Ana Ferreira", genero: "a", numero: 1, instagram: "anaferreira", whatsapp: "47988887777",
      email: "ana@x.com", comissaoPct: 12.5, descontoPct: 10, modelo: "ambos" } });
    const b = await saveEnvoy(o.actor, null, { ...ana, name: "João", gender: "o", instagram: "joao" }, site.f);
    expect(b.number).toBe(2);

    const d = await partnerDetail(o.actor, r.id);
    expect(d.partner).toMatchObject({ number: 1, gender: "a", couponCode: "ANAFERREIRA10", active: true, panelToken: null,
      city: "Itajaí", addrCep: "88301000", addrStreet: "Rua Hercílio Luz", addrNumber: "100", addrDistrict: "Centro", addrUf: "SC", addrComplement: null });
    expect(site.calls[0].parceiro).not.toHaveProperty("cep");   // endereço fica só no ERP
    const token = site.db.get("s1")!.token;
    expect(d.panelLink).toBe(`https://osguardioesdapalavra.com.br/embaixador/#${token}`);
    const sql = adminSql();
    const [row] = await sql`select panel_token from erp.partners where id = ${r.id}`;
    const [aud] = await sql`select action, data from erp.audit_log where entity_id = ${r.id} order by id limit 1`;
    await sql.end();
    expect(row.panel_token).toMatch(/^v1\./);
    expect(row.panel_token).not.toContain(token);
    expect(aud).toMatchObject({ action: "partner.created", data: { via: "erp → site", numero: 1 } });
  });

  it("editar troca o cupom (o antigo fica para as vendas antigas); pausar; novo link; conteúdo combinado e entregue", async () => {
    const o = await makeOrg("Guardiões");
    const site = fakeSite();
    const { id } = await saveEnvoy(o.actor, null, ana, site.f);
    await saveEnvoy(o.actor, id, { ...ana, coupon: "ana 10" }, site.f);
    let d = await partnerDetail(o.actor, id);
    expect(d.partner).toMatchObject({ couponCode: "ANA10", oldCoupons: ["ANAFERREIRA10"], number: 1 });
    await expect(saveEnvoy(o.actor, null, { ...ana, name: "Outra", coupon: "ANA10" }, site.f)).rejects.toThrow("O site não aceitou: O cupom ANA10 já existe.");

    await setEnvoyActive(o.actor, id, false, site.f);
    expect((await partnersOverview(o.actor)).rows[0].active).toBe(false);
    const before = (await partnerDetail(o.actor, id)).panelLink;
    await newPanelLink(o.actor, id, site.f);
    d = await partnerDetail(o.actor, id);
    expect(d.panelLink).not.toBe(before);

    await addEnvoyContent(o.actor, id, { kind: "reel", date: "2026-12-10", value: "150,00", link: "", notes: "Natal" }, site.f);
    d = await partnerDetail(o.actor, id);
    expect(d.contents.map((c) => [c.kind, c.status, c.value])).toEqual([["reel", "combinado", "150.00"]]);
    await setEnvoyContentStatus(o.actor, d.contents[0].id, "entregue", "https://instagram.com/p/x", site.f);
    d = await partnerDetail(o.actor, id);
    expect(d.contents[0]).toMatchObject({ status: "entregue", link: "https://instagram.com/p/x" });
  });

  it("site fora do ar ou senha errada: nada muda no ERP", async () => {
    const o = await makeOrg("Guardiões");
    const down = (async () => { throw new Error("rede"); }) as unknown as typeof fetch;
    await expect(saveEnvoy(o.actor, null, ana, down)).rejects.toThrow("Não consegui falar com o site");
    process.env.SITE_PEDIDOS_SENHA = "errada";
    await expect(saveEnvoy(o.actor, null, ana, fakeSite().f)).rejects.toThrow("O site recusou a senha");
    expect((await partnersOverview(o.actor)).rows).toHaveLength(0);
  });
});
