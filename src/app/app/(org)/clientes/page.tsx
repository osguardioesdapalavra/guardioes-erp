import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { customerSegments, listCustomers, priceTableNames } from "@/server/modules/customers/customers";
import { CHANNEL_LABEL, type OrderChannel } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { ComTabs } from "../comercial/tabs";
import { LojistasTable } from "./cadastros";
import { allApplications } from "@/server/modules/portal/portal";

export const metadata = { title: "Clientes" };
const MOD = { venda: "Venda", faturada: "Faturada", consignacao: "Consignação" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; segmento?: string; modalidade?: string; vendedor?: string; tipo?: string; situacao?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  if (sp.tipo === "cadastros") sp.tipo = "lojistas";   // link antigo: tudo em Lojistas
  const lojistas = sp.tipo === "lojistas";
  const [rows, segments, tables, apps] = await Promise.all([
    listCustomers(t, { q, segment: sp.segmento || undefined, modality: sp.modalidade || undefined, sellerId: sp.vendedor || undefined,
      reseller: sp.tipo === "lojistas" ? true : sp.tipo === "consumidores" ? false : undefined }), customerSegments(t), priceTableNames(t),
    can(t, "crm.read") ? allApplications(t) : Promise.resolve([] as Awaited<ReturnType<typeof allApplications>>)]);
  const pendingApps = apps.filter((a) => a.status === "novo" || a.status === "em_analise").length;
  const tipoTab = (key: string | null, label: string, dot = 0) => {
    const u = new URLSearchParams(Object.entries({ q, segmento: sp.segmento, modalidade: sp.modalidade, vendedor: sp.vendedor, tipo: key ?? undefined })
      .filter(([, v]) => v) as [string, string][]).toString();
    return <Link href={`/app/clientes${u ? `?${u}` : ""}`} className={(sp.tipo ?? null) === key ? "on" : ""}>{label}{dot ? <span className="nav-dot" style={{ marginLeft: 6 }} title="cadastros esperando aprovação">{dot}</span> : null}</Link>;
  };
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const doc = (d: string | null) => !d ? null : d.length === 14 ? d.replace(/^(\w{2})(\w{3})(\w{3})(\w{4})(\w{2})$/, "$1.$2.$3/$4-$5") : d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return (
    <>
      <div className="page-head">
        <div><h1>Clientes</h1><p>Um cadastro só para todos: <b>Lojistas</b> (revendedores) e <b>Consumidores finais</b> (site, Mercado Livre, marketplaces, redes sociais: entram sozinhos). Em Lojistas aparecem também as lojas que se cadastraram pelo site e esperam aprovação.</p></div>
        {can(t, "sales.manage") && <Link className="btn btn-accent" href="/app/clientes/novo">Novo cliente</Link>}
      </div>
      <ComTabs on="clientes" />
      <nav className="tabs tabs-sub" aria-label="Tipo de cliente" style={{ marginBottom: 12 }}>
        {tipoTab(null, "Todos")}{tipoTab("lojistas", "Lojistas", pendingApps)}{tipoTab("consumidores", "Consumidores finais")}
      </nav>
      <section className="card">
        <form className="row filters" action="/app/clientes" style={{ flexWrap: "wrap", alignItems: "flex-end", gap: 10, marginBottom: 10 }}>
          <div className="field" style={{ margin: 0 }}><label htmlFor="q">Buscar</label>
            {sp.tipo && <input type="hidden" name="tipo" value={sp.tipo} />}<input id="q" name="q" defaultValue={q} placeholder="Nome, CPF/CNPJ, e-mail, cidade" style={{ width: 240 }} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="segmento">Segmento</label>
            <select id="segmento" name="segmento" defaultValue={sp.segmento ?? ""}><option value="">Todos</option>{segments.map((s) => <option key={s}>{s}</option>)}</select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="modalidade">Compra</label>
            <select id="modalidade" name="modalidade" defaultValue={sp.modalidade ?? ""}><option value="">Todas</option>
              {Object.entries(MOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <button className="btn btn-primary btn-sm">Filtrar</button>
          {sp.vendedor && <input type="hidden" name="vendedor" value={sp.vendedor} />}
          {(q || sp.segmento || sp.modalidade || sp.vendedor) && <Link className="btn btn-ghost btn-sm" href="/app/clientes">Limpar</Link>}
        </form>
        {lojistas ? <LojistasTable rows={rows} apps={apps} q={q} tz={t.timezone} /> : rows.length === 0 ? <div className="empty"><h3>Nenhum cliente {q ? "com essa busca" : "ainda"}</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Cliente</th><th>Segmento</th><th>Cidade</th><th>Compra</th><th>Pedidos</th><th>Total comprado</th><th>Último pedido</th></tr></thead>
            <tbody>{rows.map(({ c, orders, spent, lastAt }) => (
              <tr key={c.id}>
                <td><Link href={`/app/clientes/${c.id}`}><b>{c.tradeName || c.name}</b></Link>{c.reseller && <> <span className="badge info">Lojista</span></>}{c.portalEnabled && <> <span className="badge ok">Portal</span></>}
                  <div className="muted small">{[c.tradeName ? c.name : null, doc(c.doc)].filter(Boolean).join(" · ") || c.email}</div></td>
                <td>{c.segment ?? <span className="muted">—</span>}</td>
                <td>{c.city ? `${c.city}${c.uf ? `/${c.uf}` : ""}` : <span className="muted">—</span>}</td>
                <td>{MOD[c.defaultModality]}{c.priceTableId && <div className="muted small">{tables.get(c.priceTableId)}</div>}
                  {c.originChannel && <div className="muted small">veio de {CHANNEL_LABEL[c.originChannel as OrderChannel] ?? c.originChannel}</div>}</td>
                <td>{orders}</td>
                <td className="money">{formatBRL(parseMoney(spent))}</td>
                <td>{lastAt ? fmt.format(new Date(lastAt)) : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
