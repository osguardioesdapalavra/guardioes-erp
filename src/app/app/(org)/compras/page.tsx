import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { listPurchases } from "@/server/modules/purchasing/purchasing";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Compras" };

const STATUS = { rascunho: ["Rascunho", "warn"], lancada: ["Lançada", "ok"], cancelada: ["Cancelada", "danger"] } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "purchasing.read")) return <NoAccess />;
  const sp = await searchParams;
  const status = sp.status === "rascunho" || sp.status === "lancada" || sp.status === "cancelada" ? sp.status : undefined;
  const rows = await listPurchases(t, { status });
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: t.timezone });
  const manage = can(t, "purchasing.manage");
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Compras</h1>
          <p>Notas de compra dão entrada no estoque e calculam o custo médio de cada item, com frete e impostos rateados.</p>
        </div>
        {manage && <div className="row">
          <Link className="btn btn-ghost" href="/app/compras/nova">Nota sem XML</Link>
          <Link className="btn btn-accent" href="/app/compras/importar">Importar XML</Link>
        </div>}
      </div>
      <section className="card">
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 10 }}>
          <Link className={`btn btn-sm ${!status ? "btn-primary" : "btn-ghost"}`} href="/app/compras">Todas</Link>
          {(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((s) => (
            <Link key={s} className={`btn btn-sm ${status === s ? "btn-primary" : "btn-ghost"}`} href={`/app/compras?status=${s}`}>{STATUS[s][0]}</Link>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="empty"><h3>Nenhuma nota {status ? "com esse filtro" : "ainda"}</h3>
            {manage && !status && <p>Importe o XML da NF-e (e o do CT-e, se o frete veio à parte) ou lance uma compra sem nota.</p>}</div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Nota</th><th>Fornecedor</th><th>Emissão</th><th>Itens</th><th>Total</th><th>Situação</th></tr></thead>
            <tbody>{rows.map(({ p, supplierName, lines, unmapped }) => (
              <tr key={p.id}>
                <td><Link href={`/app/compras/${p.id}`}><b>{p.number ? `NF ${p.number}` : "Sem nota"}</b></Link>
                  <span className="sub">{p.source === "xml" ? "XML" : "manual"}</span></td>
                <td>{supplierName}</td>
                <td>{p.issuedOn ? p.issuedOn.split("-").reverse().join("/") : fmt.format(p.createdAt)}</td>
                <td>{lines}{p.status === "rascunho" && unmapped > 0 && <span className="sub">{unmapped} a ligar</span>}</td>
                <td className="money">{formatBRL(parseMoney(p.total))}</td>
                <td><span className={`badge ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

