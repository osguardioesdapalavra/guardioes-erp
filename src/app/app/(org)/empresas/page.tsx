import Link from "next/link";
import { listCompanies } from "@/server/modules/organizations/organizations";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";
import { NoAccess } from "@/app/ui/no-access";
import { REGIMES } from "./company-form";

export const metadata = { title: "Empresas" };

export default async function Page({ searchParams }: { searchParams: Promise<{ arquivadas?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "company.read")) return <NoAccess />;
  const { arquivadas } = await searchParams;
  const list = await listCompanies(t, { includeArchived: arquivadas === "1" });
  const regime = (v: string) => REGIMES.find((r) => r.value === v)?.label ?? v;
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Empresas e unidades</div>
      <div className="page-head">
        <div>
          <h1>Empresas e unidades</h1>
          <p>Cada CNPJ da organização, com suas fábricas, depósitos e lojas. Estoque, finanças e notas ficarão separados por empresa.</p>
        </div>
        <div className="row">
          <Link className="btn btn-ghost btn-sm" href={arquivadas === "1" ? "/app/empresas" : "/app/empresas?arquivadas=1"}>
            {arquivadas === "1" ? "Ocultar arquivadas" : "Mostrar arquivadas"}
          </Link>
          {can(t, "company.manage") && <Link className="btn btn-accent" href="/app/empresas/nova">Nova empresa</Link>}
        </div>
      </div>
      {list.length === 0 ? (
        <div className="empty">
          <h3>Nenhuma empresa cadastrada</h3>
          <p>Cadastre o CNPJ que vende e fabrica. Se ainda opera como pessoa física, use seu nome como razão social e deixe o CNPJ em branco.</p>
          {can(t, "company.manage") && <Link className="btn btn-accent" href="/app/empresas/nova">Cadastrar empresa</Link>}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Empresa</th><th>CNPJ</th><th>Regime</th><th>Local</th><th>Unidades</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className={c.archivedAt ? "archived" : undefined}>
                  <td><Link href={`/app/empresas/${c.id}`}><b>{c.legalName}</b></Link>
                    {c.tradeName && <span className="sub">{c.tradeName}</span>}
                    {c.archivedAt && <span className="badge warn">Arquivada</span>}</td>
                  <td className="mono">{c.cnpjFormatado ?? <span className="muted">—</span>}</td>
                  <td>{regime(c.taxRegime)}</td>
                  <td>{[c.city, c.uf].filter(Boolean).join("/") || <span className="muted">—</span>}</td>
                  <td>{c.unitCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

