import Link from "next/link";
import { StatusBadge } from "@/app/ui/status-badge";
import { NoAccess } from "@/app/ui/no-access";
import { Modal } from "@/app/ui/modal";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { listLots, listOrders, orderSummary, productionDemand } from "@/server/modules/sales/orders";
import {
  CHANNEL_FILTER_LABEL, CHANNEL_GROUPS, channelLabel, formatOrderNumber, KIND_LABEL, MODALITY_LABEL, ORDER_MODALITIES, ORDER_STATUSES,
  STATUS_LABEL, type ChannelFilter, type OrderModality, type OrderStatus,
} from "@/server/modules/sales/format";
import { overdueConsignments } from "@/server/modules/consignment/consignment";
import { getSiteSync } from "@/server/modules/sales/site-import";
import { requireTenant } from "@/server/web/session";
import { SiteSync } from "./site-sync";
import { WhatsMenu } from "./whats-menu";
import { lastWhatsapp, whatsContext } from "@/server/modules/sales/whatsapp-orders";
import { TEMPLATES, whatsPlan } from "@/server/modules/sales/whatsapp";
import { SiteStrip } from "./site-strip";
import { lastSiteChecks, type SiteCheck } from "@/server/modules/sales/site-check";
import { markListSeen } from "@/server/modules/sales/seen";
import { MlImport } from "./ml-import";
import { importMlAction, mapSkuAction } from "@/app/actions/site";
import { listChannelSkus } from "@/server/modules/sales/ml-import";
import { listItems } from "@/server/modules/catalog/catalog";

export const metadata = { title: "Pedidos" };

type SP = { status?: string; tipo?: string; lote?: string; q?: string; pagos?: string; de?: string; ate?: string; por?: string;
  aba?: string; modalidade?: string; canal?: string; cliente?: string };
const CHANNEL_KEYS = CHANNEL_GROUPS.flatMap((g) => g.channels) as readonly string[];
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
  const aba = sp.aba === "varejo" || sp.aba === "atacado" ? (sp.aba as "varejo" | "atacado") : undefined;
  const modality = (ORDER_MODALITIES as readonly string[]).includes(sp.modalidade ?? "") ? sp.modalidade as OrderModality : undefined;
  const canal = CHANNEL_KEYS.includes(sp.canal ?? "") ? sp.canal as ChannelFilter : undefined;
  const cliente = /^[0-9a-f-]{36}$/.test(sp.cliente ?? "") ? sp.cliente : undefined;
  const filter = { kind, lotId: lote, q, from: de, to: ate, dateBy: por, view: aba, modality, channel: canal, customerId: cliente };
  const lotDemand = lote && lote !== "sem" ? lote : undefined;
  const [lots, rows, summary, demand, site, skus, sellable] = await Promise.all([   // tudo em paralelo: cada ida ao banco conta
    listLots(t), listOrders(t, { ...filter, status }), orderSummary(t, filter), productionDemand(t, { lotId: lotDemand }), getSiteSync(t),
    listChannelSkus(t), can(t, "catalog.read") ? listItems(t) : Promise.resolve([]),
  ]);
  const ids = rows.map((r) => r.order.id);
  const [late, checks, wctx, wlast] = await Promise.all([overdueConsignments(t), lastSiteChecks(t, 1), whatsContext(t, ids), lastWhatsapp(t, ids)]);
  await markListSeen(t, "pedidos").catch(() => undefined);
  const check = checks[0]?.data as SiteCheck | undefined;
  const count = (s: OrderStatus) => summary.find((x) => x.status === s)?.n ?? 0;
  const all = summary.reduce((a, x) => a + x.n, 0);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const qs = (p: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ aba, status, tipo: kind, lote, q, de, ate, por: de || ate ? por : undefined,
      modalidade: modality, canal, cliente, ...p })
      .filter(([, v]) => v) as [string, string][]);
    return `/app/pedidos${u.size ? `?${u}` : ""}`;
  };
  const filtered = !!(kind || lote || q || de || ate || modality || canal || cliente);
  const total = rows.reduce((a, r) => a + parseMoney(r.order.total), 0n);
  const br = (d: string) => d.split("-").reverse().join("/");
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Pedidos</h1>
          <p>Varejo (site, marketplaces e venda direta), revenda faturada, consignação e cortesia num lugar só.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {manage && <Link className="btn btn-accent" href="/app/pedidos/novo">Novo pedido</Link>}
          <Link className="btn btn-ghost" href="/app/clientes">Clientes</Link>
          <Modal trigger="Importar vendas" triggerClass="btn btn-ghost" title="Importar vendas" size="md">
            <div className="import-box">
              <SiteSync s={site} manage={manage} tz={t.timezone} />
              {manage && <MlImport action={importMlAction} mapAction={mapSkuAction}
                items={sellable.filter((r) => r.item.sellable).map((r) => ({ id: r.item.id, sku: r.item.sku, name: r.item.name }))}
                mapped={skus.filter((m) => m.m.channel === "mercado_livre").map((m) => ({ sku: m.m.externalSku, item: m.sku }))} />}
            </div>
          </Modal>
          <Link className="btn btn-ghost" href="/app/pedidos/lotes">Lotes</Link>
        </div>
      </div>

      {site.configured && <SiteStrip check={check ?? null} checkedAt={checks[0]?.checkedAt ?? null} lastRunAt={site.lastRunAt} manage={manage} tz={t.timezone} />}

      <nav className="tabs" aria-label="Visão dos pedidos" style={{ marginBottom: 12 }}>
        {([[undefined, "Todos"], ["varejo", "Varejo"], ["atacado", "Atacado e PDV"]] as const).map(([k, label]) => (
          <Link key={label} href={qs({ aba: k, status: undefined, modalidade: undefined, canal: undefined })} className={aba === k ? "on" : ""} aria-current={aba === k ? "page" : undefined}>{label}</Link>
        ))}
      </nav>

      {late.length > 0 && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          Acerto atrasado: {late.map((l, i) => <span key={l.id}>{i ? ", " : ""}<Link href={`/app/pedidos/${l.id}`}>{l.customer_name} ({formatOrderNumber(l.number)})</Link></span>)}.
        </div>
      )}

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Aguardando pagamento</div><div className="value">{count("aberto")}</div></div>
        <div className="stat"><div className="label">Pagos a produzir</div><div className="value">{count("pago") + count("em_producao")}</div></div>
        <div className="stat"><div className="label">Separados</div><div className="value">{count("pronto")}</div></div>
        <div className="stat"><div className="label">Enviados / entregues</div><div className="value">{count("enviado") + count("entregue")}</div></div>
      </div>

      {(lots.some((l) => !l.closedAt) || demand.rows.some((r) => Number(r.missing) > 0)) && (
        <div className="strip" style={{ marginBottom: 16 }}>
          {lots.filter((l) => !l.closedAt).map((l) => (
            <Link key={l.id} href="/app/pedidos/lotes" className="strip-item">
              <b>{l.name}</b><span>{l.paid} de {l.capacity} pagos{l.open ? ` · ${l.open} aguardando` : ""}</span>
              <progress value={l.paid} max={l.capacity} aria-label={`Ocupação do ${l.name}`} />
            </Link>
          ))}
          {demand.rows.some((r) => Number(r.missing) > 0) && (
            <Link href="/app/producao" className="strip-item warn">
              <b>Falta produzir</b><span>{demand.orders} pedido(s) pago(s) esperando · ver o plano na Produção</span>
            </Link>
          )}
        </div>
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
          {aba && <input type="hidden" name="aba" value={aba} />}
          {cliente && <input type="hidden" name="cliente" value={cliente} />}
          <div className="field" style={{ margin: 0 }}><label htmlFor="modalidade">Modalidade</label>
            <select id="modalidade" name="modalidade" defaultValue={modality ?? ""}><option value="">Todas</option>
              {ORDER_MODALITIES.map((m) => <option key={m} value={m}>{MODALITY_LABEL[m]}</option>)}</select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="canal">Canal</label>
            <select id="canal" name="canal" defaultValue={canal ?? ""}><option value="">Todos</option>
              {CHANNEL_GROUPS.map((g) => <optgroup key={g.label} label={g.label}>
                {g.channels.map((c) => <option key={c} value={c}>{CHANNEL_FILTER_LABEL[c]}</option>)}</optgroup>)}</select></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="tipo">Entrega</label>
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
            <Link key={s} className={`btn btn-sm ${status === s ? "btn-primary" : "btn-ghost"}`} href={qs({ status: s })}>{aba === "atacado" && s === "aberto" ? "Rascunhos" : STATUS_LABEL[s]} ({count(s)})</Link>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="empty"><h3>Nenhum pedido {status || filtered ? "com esse filtro" : "ainda"}</h3>
            {manage && !status && !filtered && <p><Link className="btn btn-accent" href="/app/pedidos/novo">Criar o primeiro pedido</Link></p>}</div>
        ) : (
          <div className="table-wrap scroll-x"><table className="orders-table">
            <thead><tr><th>Nº</th><th>Cliente</th><th>Canal e tipo</th><th>Total</th><th>Status</th><th>Data</th><th>WhatsApp</th></tr></thead>
            <tbody>{rows.map(({ order: o, lotName, itemsCount, tradeName }) => (
              <tr key={o.id}>
                <td><Link href={`/app/pedidos/${o.id}`}><b>{formatOrderNumber(o.number)}</b></Link>{o.externalRef && <div className="muted small">{o.externalRef}</div>}</td>
                <td>{o.customerId ? <Link href={`/app/clientes/${o.customerId}`}>{tradeName || o.customerName}</Link> : o.customerName}
                  {tradeName && tradeName !== o.customerName ? <div className="muted small">{o.customerName}</div>
                    : o.customerEmail && <div className="muted small">{o.customerEmail}</div>}</td>
                <td>{channelLabel(o)}<div className="muted small">{o.modality === "venda" ? KIND_LABEL[o.kind] : MODALITY_LABEL[o.modality]}</div>
                  {lotName && <div className="muted small">{lotName}</div>}{o.plateNo && <div className="muted small">plaquinha nº {o.plateNo}</div>}</td>
                <td className="money">{formatBRL(parseMoney(o.total))}<div className="muted small">{itemsCount} {itemsCount === 1 ? "item" : "itens"}</div></td>
                <td><StatusBadge status={o.status} modality={o.modality} invoicedOn={o.invoicedOn} priceDetail={o.priceDetail} /></td>
                <td>{fmt.format(o.createdAt)}{o.paidAt && <div className="muted small">pago {fmt.format(o.paidAt)}</div>}</td>
                <td>{(() => {
                  const c = wctx.get(o.id);
                  const p = whatsPlan({ status: o.status, channel: o.channel, modality: o.modality, refundedAt: o.refundedAt, customerName: o.customerName,
                    phone: c?.phone, reseller: c?.reseller });
                  if (!p.show) return null;
                  const l = wlast.get(o.id);
                  return <WhatsMenu orderId={o.id} options={p.options.map((k) => ({ key: k, label: TEMPLATES[k].label }))}
                    disabled={p.phone ? null : "sem WhatsApp"} last={l ? { at: l.at.toISOString(), note: l.note } : null} />;
                })()}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
