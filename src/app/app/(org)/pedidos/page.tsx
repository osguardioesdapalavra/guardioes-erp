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

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string; tipo?: string; lote?: string; q?: string; pagos?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const status = (ORDER_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status as OrderStatus : undefined;
  const kind = sp.tipo === "pre_venda" || sp.tipo === "pronta_entrega" ? sp.tipo : undefined;
  const lotId = /^[0-9a-f-]{36}$/.test(sp.lote ?? "") ? sp.lote : undefined;
  const paidMonth = /^\d{4}-\d{2}$/.test(sp.pagos ?? "") ? sp.pagos : undefined;
  const monthLabel = paidMonth ? new Date(`${paidMonth}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) : "";   // tudo em paralelo: cada ida ao banco conta
  const [lots, rows, summary, demand, site, skus, sellable] = await Promise.all([
    listLots(t), listOrders(t, { status, kind, lotId, q: sp.q, paidMonth }), orderSummary(t), productionDemand(t, { lotId }), getSiteSync(t),
    listChannelSkus(t), can(t, "catalog.read") ? listItems(t) : Promise.resolve([]),
  ]);
  const count = (s: OrderStatus) => summary.find((x) => x.status === s)?.n ?? 0;
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ status, tipo: kind, lote: lotId, q: sp.q, pagos: paidMonth, ...p }).filter(([, v]) => v) as [string, string][]);
    return `/app/pedidos${u.size ? `?${u}` : ""}`;
  };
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
          <form className="row" action="/app/pedidos">
            {status && <input type="hidden" name="status" value={status} />}
            {kind && <input type="hidden" name="tipo" value={kind} />}
            {lotId && <input type="hidden" name="lote" value={lotId} />}
            {paidMonth && <input type="hidden" name="pagos" value={paidMonth} />}
            <label className="sr-only" htmlFor="q">Buscar</label>
            <input id="q" name="q" defaultValue={sp.q} placeholder="Nome, e-mail, nº ou GP-…" style={{ width: 220 }} />
            <button className="btn btn-ghost btn-sm">Buscar</button>
          </form>
        </div>
        {paidMonth && (
          <div className="alert ok" style={{ marginBottom: 10 }}>
            <b>Pagos em {monthLabel}: {rows.length} pedido(s), {formatBRL(rows.reduce((a, r) => a + parseMoney(r.order.total), 0n))}</b>
            {" "}— o mesmo número do painel: conta pela data do pagamento, em qualquer situação atual (pago, separado, enviado, entregue).
            Os botões abaixo mostram a situação de hoje, de qualquer mês. <Link href={qs({ pagos: undefined })}>Tirar este filtro</Link>
          </div>
        )}
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
          <Link className={`btn btn-sm ${!status ? "btn-primary" : "btn-ghost"}`} href={qs({ status: undefined })}>Todos</Link>
          {ORDER_STATUSES.map((s) => (
            <Link key={s} className={`btn btn-sm ${status === s ? "btn-primary" : "btn-ghost"}`} href={qs({ status: s })}>{STATUS_LABEL[s]} ({count(s)})</Link>
          ))}
          <span className="muted small">|</span>
          <Link className={`btn btn-sm ${kind === "pre_venda" ? "btn-primary" : "btn-ghost"}`} href={qs({ tipo: kind === "pre_venda" ? undefined : "pre_venda" })}>Pré-venda</Link>
          <Link className={`btn btn-sm ${kind === "pronta_entrega" ? "btn-primary" : "btn-ghost"}`} href={qs({ tipo: kind === "pronta_entrega" ? undefined : "pronta_entrega" })}>Pronta entrega</Link>
        </div>
        {rows.length === 0 ? (
          <div className="empty"><h3>Nenhum pedido {status || kind || sp.q ? "com esse filtro" : "ainda"}</h3>
            {manage && !status && !sp.q && <p><Link className="btn btn-accent" href="/app/pedidos/novo">Criar o primeiro pedido</Link></p>}</div>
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
                <td>{fmt.format(o.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

