/**
 * Busca do topo ("Buscar ou fazer…"): pedidos, clientes, produtos e fornecedores, respeitando o papel de quem busca.
 * Uma ida ao banco só (as quatro consultas na mesma transação), no máximo 5 resultados de cada.
 */
import { sql } from "drizzle-orm";
import { can, runAs, type Actor } from "@/server/modules/access/context";

export type SearchHit = { group: "Pedidos" | "Clientes" | "Produtos" | "Fornecedores"; label: string; sub: string; href: string };

export async function searchAll(actor: Actor, raw: string): Promise<SearchHit[]> {
  const q = raw.trim().slice(0, 60);
  if (q.length < 2) return [];
  return runAs(actor, null, async (tx, ctx) => {
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, "");
    const num = /^p?0*\d{1,7}$/i.test(q) ? Number(q.replace(/\D/g, "")) : null;
    const out: SearchHit[] = [];
    if (can(ctx, "sales.read")) {
      const rows = (await tx.execute(sql`
        select id, number, customer_name, status::text, total::text from erp.orders
         where ${num !== null ? sql`number = ${num} or ` : sql``} customer_name ilike ${like} or external_ref ilike ${like}
            ${digits.length >= 4 ? sql`or customer_doc like ${`%${digits}%`}` : sql``}
         order by created_at desc limit 5`)) as unknown as { id: string; number: number; customer_name: string; status: string; total: string }[];
      for (const r of rows) out.push({ group: "Pedidos", label: `P${String(r.number).padStart(5, "0")} · ${r.customer_name}`,
        sub: `R$ ${r.total.replace(".", ",")} · ${r.status.replace("_", " ")}`, href: `/app/pedidos/${r.id}` });
      const cs = (await tx.execute(sql`
        select id, name, trade_name, city, uf from erp.customers
         where archived_at is null and (name ilike ${like} or trade_name ilike ${like} or email ilike ${like} or city ilike ${like}
            ${digits.length >= 4 ? sql`or doc like ${`%${digits}%`} or phone like ${`%${digits}%`}` : sql``})
         order by name limit 5`)) as unknown as { id: string; name: string; trade_name: string | null; city: string | null; uf: string | null }[];
      for (const c of cs) out.push({ group: "Clientes", label: c.trade_name || c.name, sub: [c.trade_name ? c.name : null, c.city && `${c.city}${c.uf ? `/${c.uf}` : ""}`].filter(Boolean).join(" · "),
        href: `/app/clientes/${c.id}` });
    }
    if (can(ctx, "catalog.read")) {
      const its = (await tx.execute(sql`
        select id, sku, name, kind::text from erp.items where archived_at is null and (sku ilike ${like} or name ilike ${like})
         order by sellable desc, name limit 5`)) as unknown as { id: string; sku: string; name: string; kind: string }[];
      for (const i of its) out.push({ group: "Produtos", label: `${i.sku} · ${i.name}`, sub: i.kind, href: `/app/catalogo/${i.id}` });
    }
    if (can(ctx, "purchasing.read")) {
      const ss = (await tx.execute(sql`
        select id, name from erp.suppliers where archived_at is null and (name ilike ${like} ${digits.length >= 4 ? sql`or doc like ${`%${digits}%`}` : sql``})
         order by name limit 5`)) as unknown as { id: string; name: string }[];
      for (const s of ss) out.push({ group: "Fornecedores", label: s.name, sub: "fornecedor", href: `/app/fornecedores?q=${encodeURIComponent(s.name)}` });
    }
    return out;
  });
}
