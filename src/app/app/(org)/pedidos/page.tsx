import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { formatQty } from "@/server/lib/qty";
import { listLots, listOrders, orderSummary, productionDemand } from "@/server/modules/sales/orders";
import { formatOrderNumber, KIND_LABEL, ORDER_STATUSES, STATUS_LABEL, STATUS_TONE, type OrderStatus } from "@/server/modules/sales/format";
import { getSiteSync } from "@/server/modules/sales/site-import";
import { requireTenant } from "@/server/web/session";
import { SiteSync } from "./site-sync";
import { MlImport } from "./ml-import";
import { importMlAction, mapSkuAction } from "@/app/actions/site";
import { listChannelSkus } from "@/server/modules/sales/ml-import";
import { listItems } from "@/server/modules/catalog/catalog";

export const metadata = { title: "Pedidos" };

type SP = { status?: string; tipo?: string; lote?: string; q?: string; pagos?: string; de?: string; ate?: string; por?: string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const status = (ORDER_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status as OrderStatus : undefined;
  const kind = sp.tipo === "pre_venda" || sp.tipo === "pronta_entrega" ? (sp.tipo as "pre_venda" | "pronta_entrega") : undefined;
  const lote = sp.lote === "sem" || /^[0-9a-f-]{36}$/.test(sp.lote ?? "") ? sp.lote : undefined;
  let de = DAY.test(sp.de ?? "") ? sp.de : undefined;
  let ate = DAY.test(sp.ate ?? "") ? sp.ate : undefined;
  let por: "pedido" | "pagamento" = sp.por === "pagamento" ? "pagamento" : "pedido";
  if (/^\d{4}-\d{2}$/.test(sp.pagos ?? "")) {   // link antigo do painel ("Pagos no mês") = mês inteiro pela data do pagamento
    const [y, m] = sp.pagos!.split("-").map(Number);
    de = `${sp.pagos}-01`; ate = `${sp.pagos}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; por = "pagamento";
  }
  const q = sp.q?.trim() || undefined;
  const filter = { kind, lotId: lote, q, from: de, to: ate, dateBy: por };
  const lotDemand = lote && lote !== "sem" ? lote : undefined;
  const [lots, rows, summary, demand, site, skus, sellable] = await Promise.all([   // tudo em paralelo: cada ida ao banco conta
    listLots(t), listOrders(t, { ...filter, status }), orderSummary(t, filter), productionDemand(t, { lotId: lotDemand }), getSiteSync(t),
    listChannelSkus(t), can(t, "catalog.read") ? listItems(t) : Promise.resolve([]),
  ]);
  const count = (s: OrderStatus) => summary.find((x) => x.status === s)?.n ?? 0;
  const all = summary.reduce((a, x) => a + x.n, 0);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ status, tipo: kind, lote, q, de, ate, por: de || ate ? por : undefined, ...p })
      .filter(([, v]) => v) as [string, string][]);
    return `/app/pedidos${u.size ? `?${u}` : ""}`;
  };
  const filtered = !!(kind || lote || q || de || ate);
  const total = rows.reduce((a, r) => a + parseMoney(r.order.total), 0n);
  const br = (d: string) => d.split("-").reverse().join("/");
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pedidos</h1>
          <p>Pré-venda vira demanda de produção; pronta entrega reserva estoque na hora. Tudo com histórico.</p>
        </div>
        <div className="row">
          <Link className="btn btn-ghost" href="/app/pedidos/lotes">Lotes de pré-venda</Link>
          {manage && <Link className="btn btn-accent" href="/app/pedidos/novo">Novo pedido</Link>}
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Aguardando pagamento</div><div className="value">{count("aberto")}</div></div>
        <div className="stat"><div className="label">Pagos a produzir</div><div className="value">{count("pago") + count("em_producao")}</div></div>
        <div className="stat"><div className="label">Separados</div><div className="value">{count("pronto")}</div></div>
        <div className="stat"><div className="label">Enviados / entregues</div><div className="value">{count("enviado") + count("entregue")}</div></div>
      </div>

      <SiteSync s={site} manage={manage} tz={t.timezone} />
      {manage && <MlImport action={importMlAction} mapAction={mapSkuAction}
        items={sellable.filter((r) => r.item.sellable).map((r) => ({ id: r.item.id, sku: r.item.sku, name: r.item.name }))}
        mapped={skus.filter((m) => m.m.channel === "mercado_livre").map((m) => ({ sku: m.m.externalSku, item: m.sku }))} />}

      {lots.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><h2>Lotes</h2><Link className="btn btn-ghost btn-sm" href="/app/pedidos/lotes">Gerenciar</Link></div>
          <div className="row" style={{ flexWrap: "wrap", gap: 16 }}>
            {lots.map((l) => (
              <div key={l.id} style={{ minWidth: 220 }}>
                <b>{l.name}</b> {l.closedAt && <span className="badge">Encerrado</span>}
                <div className="muted small">{l.paid} de {l.capacity} pedidos pagos · {l.open} aguardando pagamento</div>
                <progress value={l.paid} max={l.capacity} style={{ width: "100%" }} aria-label={`Ocupação do ${l.name}`} />
              </div>
            ))}
          </div>
        </section>
      )}

      {demand.rows.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><h2>Demanda de produção (pré-venda)</h2><span className="muted small">{demand.orders} pedido(s) pagos ainda não separados</span></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Item</th><th>Precisa</th><th>Livre em estoque</th><th>Falta produzir / comprar</th></tr></thead>
            <tbody>{demand.rows.map((r) => (
              <tr key={r.id}><td><span className="mono">{r.sku}</span> · {r.name}</td><td>{formatQty(r.needed, r.unit)}</td>
                <td>{formatQty(r.free, r.unit)}</td><td>{Number(r.missing) > 0 ? <b>{formatQty(r.missing, r.unit)}</b> : <span className="badge ok">Coberto</span>}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="muted small" style={{ marginTop: 8 }}>Pacotes prontos entram no estoque pela tela Estoque (entrada de PACOTE-ORIGEM depois de embalar).</p>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Lista</h2>
          <span className="muted small">{rows.length}{rows.length === 500 ? "+" : ""} pedido(s) · {formatBRL(total)}</span>
        </div>
        <form className="row filters" action="/app/pedidos" style={{ flexWrap: "wrap", alignItems: "flex-end", gap: 10, marginBottom: 10 }}>
          {status && <input type="hidden" name="status" value={status} />}
          <div className="field" style={{ margin: 0 }}><label htmlFor="q">Buscar</label>
            <input id="q" name="q" defaultValue={q} placeholder="Nome, e-mail, nº ou GP-…" style={{ width: 200 }} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="de">De</label><input id="de" name="de" type="date" defaultValue={de} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="ate">Até</label><input id="ate" name="ate" type="date" defaultValue={ate} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="por">Pela data</label>
            <select id="por" name="por" defaultValue={por}><option value="pedido">do pedido</option><option value="pagamento">do pagamento</option></select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="lote">Lote</label>
            <select id="lote" name="lote" defaultValue={lote ?? ""}><option value="">Todos</option>
              {lots.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}<option value="sem">Sem lote</option></select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="tipo">Tipo</label>
            <select id="tipo" name="tipo" defaultValue={kind ?? ""}><option value="">Todos</option>
              <option value="pre_venda">Pré-venda</option><option value="pronta_entrega">Pronta entrega</option></select></div>
          <button className="btn btn-primary btn-sm">Filtrar</button>
          {(filtered || status) && <Link className="btn btn-ghost btn-sm" href="/app/pedidos">Limpar filtros</Link>}
        </form>
        {(de || ate) && por === "pagamento" && (
          <p className="muted small" style={{ marginTop: 0 }}>Pela data do pagamento: entram os pedidos pagos{de ? ` desde ${br(de)}` : ""}{ate ? ` até ${br(ate)}` : ""},
            em qualquer situação de hoje (pago, separado, enviado, entregue). É o mesmo número do painel.</p>
        )}
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
          <Link className={`btn btn-sm ${!status ? "btn-primary" : "btn-ghost"}`} href={qs({ status: undefined })}>Todos ({all})</Link>
          {ORDER_STATUSES.map((s) => (
            <Link key={s} className={`btn btn-sm ${status === s ? "btn-primary" : "btn-ghost"}`} href={qs({ status: s })}>{STATUS_LABEL[s]} ({count(s)})</Link>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="empty"><h3>Nenhum pedido {status || filtered ? "com esse filtro" : "ainda"}</h3>
            {manage && !status && !filtered && <p><Link className="btn btn-accent" href="/app/pedidos/novo">Criar o primeiro pedido</Link></p>}</div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nº</th><th>Cliente</th><th>Tipo</th><th>Itens</th><th>Total</th><th>Status</th><th>Data</th></tr></thead>
            <tbody>{rows.map(({ order: o, lotName, itemsCount }) => (
              <tr key={o.id}>
                <td><Link href={`/app/pedidos/${o.id}`}><b>{formatOrderNumber(o.number)}</b></Link>{o.externalRef && <div className="muted small">{o.externalRef}</div>}</td>
                <td>{o.customerName}{o.customerEmail && <div className="muted small">{o.customerEmail}</div>}</td>
                <td>{KIND_LABEL[o.kind]}{lotName && <div className="muted small">{lotName}</div>}</td>
                <td>{itemsCount}</td>
                <td className="money">{formatBRL(parseMoney(o.total))}</td>
                <td><span className={`badge ${STATUS_TONE[o.status]}`}>{STATUS_LABEL[o.status]}</span></td>
                <td>{fmt.format(o.createdAt)}{o.paidAt && <div className="muted small">pago {fmt.format(o.paidAt)}</div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

