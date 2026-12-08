import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listApplications } from "@/server/modules/portal/portal";
import { requireTenant } from "@/server/web/session";
import { ComTabs } from "../tabs";

export const metadata = { title: "Revendedores" };

const APP_STATUS: Record<string, [string, string]> = {
  novo: ["Novo", "warn"], em_analise: ["Em análise", "info"], aprovado: ["Aprovado", "ok"], recusado: ["Recusado", "danger"],
};
const WANTS: Record<string, string> = { pix: "Pix", faturado: "Faturado", consignado: "Consignado", pdv: "Expositor" };
const fmtCnpj = (d: string) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const fmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  const sp = await searchParams;
  const status = sp.status && APP_STATUS[sp.status] ? sp.status : null;
  const { rows, pending } = await listApplications(t, status);
  const tab = (key: string | null, label: string) => (
    <Link href={key ? `/app/comercial/revendedores?status=${key}` : "/app/comercial/revendedores"} className={status === key ? "on" : ""}>{label}</Link>
  );
  return (
    <>
      <div className="page-head">
        <div><h1>Revendedores</h1><p>Lojas que se cadastraram pelo site (Portal do Lojista). Aprovando, a loja vira cliente e recebe o link para criar a senha.</p></div>
      </div>
      <ComTabs on="revendedores" />
      <nav className="tabs tabs-sub" aria-label="Situação" style={{ marginBottom: 12 }}>
        {tab(null, `Para analisar${pending ? ` (${pending})` : ""}`)}{tab("aprovado", "Aprovados")}{tab("recusado", "Recusados")}
      </nav>
      <section className="card">
        {rows.length === 0 ? (
          <div className="empty"><h3>{status ? "Nada por aqui" : "Nenhum cadastro esperando"}</h3>
            <p>Quando uma loja preencher o cadastro em osguardioesdapalavra.com.br/lojista, ela aparece aqui e você recebe um e-mail.</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Loja</th><th>Tipo</th><th>Cidade</th><th>Contato</th><th>Quer</th><th>Recebido</th><th>Situação</th></tr></thead>
            <tbody>{rows.map((a) => {
              const ad = a.address as Record<string, string>;
              return (
                <tr key={a.id}>
                  <td><Link href={`/app/comercial/revendedores/${a.id}`}><b>{a.tradeName || a.legalName}</b></Link>
                    <div className="muted small">{fmtCnpj(a.cnpj)}{a.cnpjStatus && !/ativa/i.test(a.cnpjStatus) ? ` · ${a.cnpjStatus}` : ""}</div></td>
                  <td>{a.segment}<div className="muted small">{a.stores === "1" ? "1 loja" : `${a.stores} lojas`}</div></td>
                  <td>{[ad.cidade, ad.uf].filter(Boolean).join("/") || "—"}</td>
                  <td>{a.contactName}<div className="muted small">{a.email}</div></td>
                  <td>{a.wants.map((w) => WANTS[w] ?? w).join(", ") || "—"}</td>
                  <td>{fmt.format(new Date(a.createdAt))}</td>
                  <td><span className={`badge ${APP_STATUS[a.status][1]}`}>{APP_STATUS[a.status][0]}</span></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
