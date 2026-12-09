import Link from "next/link";
import { StatusBadge } from "@/app/ui/status-badge";
import { notFound } from "next/navigation";
import { updateCustomerAction } from "@/app/actions/customers";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { isDomainError } from "@/server/lib/errors";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { customerSegments, getCustomer } from "@/server/modules/customers/customers";
import { channelLabel, formatOrderNumber, MODALITY_LABEL, } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { CustomerForm } from "../customer-form";
import { PortalCard } from "./portal-card";
import { listSellers } from "@/server/modules/commercial/commercial";

export const metadata = { title: "Cliente" };
const dec = (v: string | null) => (v ? v.replace(".", ",") : "");

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aprovado?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await getCustomer(t, id).catch((e) => { if (isDomainError(e) && e.code === "not_found") notFound(); throw e; });
  const segments = await customerSegments(t);
  const c = d.c;
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const sales = d.orders.filter((o) => o.status !== "cancelado" && (o.modality === "venda" || o.modality === "faturada"));
  const openConsign = d.orders.find((o) => o.modality === "consignacao" && o.status === "enviado");
  const manage = can(t, "sales.manage");
  return (
    <>
      <div className="crumbs"><Link href="/app/clientes">Clientes</Link> / {c.tradeName || c.name}</div>
      <div className="page-head">
        <div><h1>{c.tradeName || c.name}</h1><p>{[c.tradeName ? c.name : null, c.segment, c.city && `${c.city}${c.uf ? `/${c.uf}` : ""}`].filter(Boolean).join(" · ")}</p></div>
        {manage && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn btn-accent" href={`/app/pedidos/novo?cliente=${c.id}&modalidade=${c.defaultModality}`}>Novo pedido</Link>
            {openConsign ? <Link className="btn btn-ghost" href={`/app/pedidos/${openConsign.id}`}>Consignado aberto · acertar</Link>
              : <Link className="btn btn-ghost" href={`/app/pedidos/novo?cliente=${c.id}&modalidade=consignacao`}>Consignar</Link>}
          </div>
        )}
      </div>
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="label">Pedidos</div><div className="value">{sales.length}</div></div>
        <div className="stat"><div className="label">Total comprado</div><div className="value">{formatBRL(sales.reduce((a, o) => a + parseMoney(o.total), 0n))}</div></div>
        <div className="stat"><div className="label">A receber</div><div className="value">{formatBRL(d.receivable)}</div>
          {d.late > 0n && <div className="hint" style={{ color: "var(--danger)" }}>{formatBRL(d.late)} vencido</div>}</div>
        <div className="stat"><div className="label">Em consignação</div><div className="value">{d.inConsignment}</div><div className="hint">pacotinhos com o cliente</div></div>
      </div>

      {can(t, "crm.read") && (c.person === "pj" || c.portalEnabled) && <PortalCard actor={t} c={c} manage={can(t, "crm.manage")} approved={(await searchParams).aprovado === "1"} />}

      <section className="card">
        <div className="card-head"><h2>Pedidos</h2><Link className="small" href={`/app/pedidos?cliente=${c.id}`}>ver na lista de pedidos</Link></div>
        {d.orders.length === 0 ? <p className="muted">Nenhum pedido ainda.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nº</th><th>Tipo</th><th>Canal</th><th>Total</th><th>Status</th><th>Data</th></tr></thead>
            <tbody>{d.orders.map((o) => (
              <tr key={o.id}>
                <td><Link href={`/app/pedidos/${o.id}`}><b>{formatOrderNumber(o.number)}</b></Link></td>
                <td>{MODALITY_LABEL[o.modality]}</td><td>{channelLabel(o)}</td>
                <td className="money">{formatBRL(parseMoney(o.total))}</td>
                <td><StatusBadge status={o.status} modality={o.modality} invoicedOn={o.invoicedOn} priceDetail={o.priceDetail} /></td>
                <td>{fmt.format(o.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {manage && (
        <details className="card" open={!c.doc && c.defaultModality !== "venda"}>
          <summary><b>Cadastro e condições</b> <span className="muted small">(dados, endereço, tabela de preço, prazo)</span></summary>
          <div style={{ marginTop: 12 }}>
            <CustomerForm sellers={(await listSellers(t)).map((x) => ({ id: x.s.id, name: x.s.name }))} action={updateCustomerAction} tables={d.tables} segments={segments}
              initial={{ id: c.id, reseller: c.reseller, person: c.person, name: c.name, tradeName: c.tradeName ?? "", doc: c.doc ?? "", ie: c.ie ?? "", ieStatus: c.ieStatus,
                segment: c.segment ?? "", contactName: c.contactName ?? "", phone: c.phone ?? "", whatsapp: c.whatsapp ?? "", email: c.email ?? "",
                cep: c.cep ?? "", street: c.street ?? "", number: c.number ?? "", complement: c.complement ?? "", district: c.district ?? "", city: c.city ?? "",
                uf: c.uf ?? "", ibge: c.ibge ?? "", priceTableId: c.priceTableId ?? "", sellerId: c.sellerId ?? "", defaultModality: c.defaultModality, paymentDays: String(c.paymentDays),
                settleRule: c.settleRule, consignPrice: dec(c.consignPrice), suggestedPrice: dec(c.suggestedPrice), notes: c.notes ?? "" }} />
          </div>
        </details>
      )}
    </>
  );
}
