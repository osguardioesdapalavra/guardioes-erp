/** Reorganização (07/12): funcionários e acesso, busca do topo, atalhos e avisos por pessoa, menu por papel. */
import { beforeEach, describe, expect, it } from "vitest";
import { listItems } from "@/server/modules/catalog/catalog";
import { moveStock } from "@/server/modules/inventory/inventory";
import { seedColecaoOrigem } from "@/server/modules/catalog/seed-origem";
import { listSellers } from "@/server/modules/commercial/commercial";
import { listMembers, listRoles } from "@/server/modules/access/team";
import { DEFAULT_ROLES } from "@/server/modules/access/permissions";
import { menuFor } from "@/server/modules/access/menu";
import { getCompany, listCompanies } from "@/server/modules/organizations/organizations";
import { createOrder } from "@/server/modules/sales/orders";
import { inviteEmployee, listEmployees, makeSeller, saveEmployee } from "@/server/modules/workspace/employees";
import { markNotices, myNotices, unreadCount } from "@/server/modules/workspace/notices";
import { myShortcuts, saveShortcuts } from "@/server/modules/workspace/prefs";
import { searchAll } from "@/server/modules/workspace/search";
import { todaySummary } from "@/server/modules/workspace/today";
import { adminSql, makeOrg, resetDb } from "../helpers";

beforeEach(resetDb);

describe("funcionários e acessos", () => {
  it("dono vira funcionário; cadastro, convite com papel, vendedor; desligar suspende o acesso", async () => {
    const o = await makeOrg("Guardiões");
    let rows = await listEmployees(o.actor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ access: "ativo" });
    const ana = await saveEmployee(o.actor, null, { name: "Ana Operadora", jobTitle: "Operadora de impressão", department: "Produção", phone: "(47) 99999-0000" });
    await expect(inviteEmployee(o.actor, ana.id, (await listRoles(o.actor))[0].id)).rejects.toMatchObject({ code: "validation" });
    await saveEmployee(o.actor, ana.id, { name: "Ana Operadora", email: "ana@fabrica.com", department: "Produção" });
    const op = (await listRoles(o.actor)).find((r) => r.key === "operador_producao")!;
    const inv = await inviteEmployee(o.actor, ana.id, op.id);
    expect(inv.link).toContain("/convite?token=");
    rows = await listEmployees(o.actor);
    expect(rows.find((r) => r.e.id === ana.id)).toMatchObject({ access: "convidado", invite: { roleName: op.name } });
    const s = await makeSeller(o.actor, ana.id, { kind: "interno", commissionPct: "3" });
    expect((await listSellers(o.actor)).map((x) => x.s.id)).toContain(s.id);
    await expect(makeSeller(o.actor, ana.id, { kind: "interno", commissionPct: "3" })).rejects.toMatchObject({ code: "conflict" });
    await expect(saveEmployee(o.actor, null, { name: "CPF ruim", doc: "111.111.111-11" })).rejects.toMatchObject({ code: "validation" });

    // um membro que entrou por convite: o cadastro se liga a ele pelo e-mail; desligar suspende
    const admin = adminSql();
    const [u] = await admin`insert into erp.users (email, name, password_hash) values ('ana@fabrica.com', 'Ana Operadora', 'x') returning id`;
    await admin`insert into erp.memberships (org_id, user_id, role_id) values (${o.actor.orgId}, ${u.id}, ${op.id})`;
    rows = await listEmployees(o.actor);
    expect(rows.find((r) => r.e.id === ana.id)).toMatchObject({ access: "ativo", e: { userId: u.id } });
    await saveEmployee(o.actor, ana.id, { name: "Ana Operadora", email: "ana@fabrica.com", status: "desligado" });
    expect((await listMembers(o.actor)).find((m) => m.userId === u.id)!.status).toBe("suspended");
  });

  it("o menu de cada papel mostra só o que ele pode ver", () => {
    const perms = (key: string) => new Set(DEFAULT_ROLES.find((r) => r.key === key)!.permissions as string[]);
    const labels = (key: string) => menuFor((p) => perms(key).has(p)).flatMap((g) => g.items.map((i) => i.label));
    expect(labels("operador_producao")).toEqual(["Painel", "Produção", "Estoque", "Cadastros"]);
    expect(labels("financeiro")).toContain("Financeiro");
    expect(labels("financeiro")).not.toContain("Produção");
    expect(labels("admin")).toEqual(["Painel", "Financeiro", "Comercial", "CRM · Rota e lojistas", "Pedidos", "Consignados", "Recuperar vendas", "Envios", "Produção", "Estoque", "Compras", "Embaixadores", "Coleção Origem", "Cadastros"]);
  });
});

describe("busca, atalhos, avisos e resumo do dia", () => {
  it("busca acha pedido pelo número e cliente; atalhos por pessoa; aviso lido volta quando muda", async () => {
    const o = await makeOrg("Guardiões");
    await seedColecaoOrigem(o.actor);
    const [company] = await listCompanies(o.actor);
    const { units } = await getCompany(o.actor, company.id);
    const all = await listItems(o.actor);
    const kit = all.find((r) => r.item.sku === "KIT-1")!.item.id;
    await moveStock(o.actor, { itemId: all.find((r) => r.item.sku === "PACOTE-ORIGEM")!.item.id, unitId: units[0].id, kind: "entrada", qty: 5, reason: "teste" });
    const p = (await createOrder(o.actor, { kind: "pronta_entrega", unitId: units[0].id, customerName: "Jaqueline Souza", lines: [{ itemId: kit, qty: 1 }] }))!;

    const byName = await searchAll(o.actor, "jaque");
    expect(byName.map((h) => h.group)).toEqual(expect.arrayContaining(["Pedidos", "Clientes"]));
    const byNum = await searchAll(o.actor, `P${String(p.number).padStart(5, "0")}`);
    expect(byNum[0]).toMatchObject({ group: "Pedidos", href: `/app/pedidos/${p.id}` });
    expect((await searchAll(o.actor, "KIT-1")).some((h) => h.group === "Produtos")).toBe(true);
    expect(await searchAll(o.actor, "x")).toEqual([]);

    expect((await myShortcuts(o.actor)).chosen.map((a) => a.key)).toEqual(["novo_pedido", "envios", "apontar", "lancar_conta", "nova_compra"]);
    await saveShortcuts(o.actor, ["metas", "inexistente", "novo_cliente"]);
    expect((await myShortcuts(o.actor)).chosen.map((a) => a.key)).toEqual(["metas", "novo_cliente"]);

    // pedido aberto há 3 dias vira aviso; marcar como lido some da contagem
    const admin = adminSql();
    await admin`update erp.orders set created_at = now() - interval '3 days' where id = ${p.id}`;
    const n = await myNotices(o.actor);
    const w = n.find((x) => x.key === `aguardando:${p.id}`)!;
    expect(w).toMatchObject({ read: false, urgent: false, area: "Pedidos" });
    const before = (await unreadCount(o.actor)).unread;
    await markNotices(o.actor, [w.key], true);
    expect((await unreadCount(o.actor)).unread).toBe(before - 1);
    await markNotices(o.actor, [w.key], false);
    expect((await unreadCount(o.actor)).unread).toBe(before);

    const td = await todaySummary(o.actor);
    expect(td.orders).toMatchObject({ andamento: 0, cancelados: 0 });
    expect(td.prod).toMatchObject({ good: 0, trays: 0 });
  });
});
