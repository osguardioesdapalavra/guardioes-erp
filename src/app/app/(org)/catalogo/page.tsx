import Link from "next/link";
import { unitCostLabel } from "@/server/lib/cost";
import { NoAccess } from "@/app/ui/no-access";
import { listItems, KINDS, type ItemKind } from "@/server/modules/catalog/catalog";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatQty } from "@/server/lib/qty";
import { requireTenant } from "@/server/web/session";
import { KIND_LABEL } from "./item-form";

export const metadata = { title: "Catálogo" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tipo?: string; q?: string; arquivados?: string}> }) {
  const t = await requireTenant();
  if (!can(t, "catalog.read")) return <NoAccess />;
  const sp = await searchParams;
  const kind = (KINDS as readonly string[]).includes(sp.tipo ?? "") ? (sp.tipo as ItemKind) : undefined;
  const list = await listItems(t, { kind, q: sp.q, includeArchived: sp.arquivados === "1" });
  const manage = can(t, "catalog.manage");
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ tipo: kind, q: sp.q, ...p }).filter(([, v]) => v) as [string, string][]);
    return `/app/catalogo${u.size ? `?${u}` : ""}`;
  };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Catálogo</h1>
          <p>Produtos, kits, matérias-primas e embalagens. Kit não tem estoque próprio: o estoque é dos componentes.</p>
        </div>
        {manage && <Link className="btn btn-accent" href="/app/catalogo/novo">Novo item</Link>}
      </div>

      <div className="row" style={{ marginBottom: 14 }}>
        <Link className={`btn btn-sm ${!kind ? "btn-primary" : "btn-ghost"}`} href={qs({ tipo: undefined })}>Todos</Link>
        {KINDS.map((k) => (
          <Link key={k} className={`btn btn-sm ${kind === k ? "btn-primary" : "btn-ghost"}`} href={qs({ tipo: k })}>{KIND_LABEL[k]}</Link>
        ))}
        <form action="/app/catalogo" className="row" style={{ marginLeft: "auto" }}>
          {kind && <input type="hidden" name="tipo" value={kind} />}
          <label className="sr-only" htmlFor="q">Buscar</label>
          <input id="q" name="q" defaultValue={sp.q} placeholder="Buscar por nome ou SKU" style={{ width: 220, minHeight: 34 }} />
          <button className="btn btn-ghost btn-sm">Buscar</button>
        </form>
      </div>

      {list.length === 0 && !kind && !sp.q ? (
        <div className="empty">
          <h3>Catálogo vazio</h3>
          <p>Cadastre produtos, filamentos e embalagens. Na instalação do sistema, a Coleção Origem já vem cadastrada.</p>
          {manage && <Link className="btn btn-accent" href="/app/catalogo/novo">Cadastrar item</Link>}
        </div>
      ) : list.length === 0 ? (
        <div className="empty"><p>Nenhum item com esse filtro.</p></div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>SKU</th><th>Item</th><th>Tipo</th><th>Preço</th><th>Custo médio</th><th>Estoque</th></tr></thead>
            <tbody>
              {list.map(({ item: i, onHand, reserved }) => (
                <tr key={i.id} className={i.archivedAt ? "archived" : undefined}>
                  <td className="mono">{i.sku}</td>
                  <td><Link href={`/app/catalogo/${i.id}`}><b>{i.name}</b></Link>
                    {i.attributes?.raridade ? <span className="sub">{String(i.attributes.raridade)}{i.attributes.tiragem_por_200 ? ` · ${i.attributes.tiragem_por_200} por lote de 200` : ""}</span> : null}
                    {i.archivedAt && <span className="badge warn">Arquivado</span>}</td>
                  <td>{KIND_LABEL[i.kind]}{i.sellable && <span className="sub">vendável</span>}</td>
                  <td>{i.price ? formatBRL(parseMoney(i.price)) : <span className="muted">—</span>}</td>
                  <td className="money">{i.avgCost ? unitCostLabel(i.avgCost, i.unit) : <span className="muted">—</span>}</td>
                  <td>{i.stockTracked ? <>{formatQty(onHand, i.unit)}{Number(reserved) > 0 && <span className="sub">{formatQty(reserved, i.unit)} reservado</span>}</> : <span className="muted">pelos componentes</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <Link className="btn-link small" href={qs({ arquivados: sp.arquivados === "1" ? undefined : "1" })}>
          {sp.arquivados === "1" ? "Ocultar arquivados" : "Mostrar arquivados"}
        </Link>
      </div>
    </>
  );
}

