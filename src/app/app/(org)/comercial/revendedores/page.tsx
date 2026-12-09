import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { listApplications } from "@/server/modules/portal/portal";
import { listCustomers } from "@/server/modules/customers/customers";
import { formatBRL, parseMoney } from "@/server/lib/money";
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
  // padrão: todos os lojistas (do site ou do ERP). "novo" = cadastros do site esperando análise.
  const status = sp.status === "novo" || (sp.status && APP_STATUS[sp.status]) ? sp.status! : null;
  const [{ rows, pending }, lojistas] = await Promise.all([
    listApplications(t, status === "novo" ? null : status ?? "aprovado"), listCustomers(t, { reseller: true }).catch(() => [])]);
  const tab = (key: string | null, label: string) => (
    <Link href={key ? `/app/comercial/revendedores?status=${key}` : "/app/comercial/revendedores"} className={status === key ? "on" : ""}>{label}</Link>
  );
  const MOD: Record<string, string> = { venda: "Pix/à vista", faturada: "Faturado", consignacao: "Consignado" };
  const day = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });
  return (
    <>
      <div className="page-head">
        <div><h1>Revendedores</h1><p>Todos os lojistas, tenham se cadastrado pelo site ou sido cadastrados aqui. Cadastro novo do site entra em "Cadastros para analisar"; aprovando, a loja vira lojista e recebe o link para criar a senha.</p></div>
        {can(t, "sales.manage") && <Link className="btn btn-accent" href="/app/clientes/novo">Novo lojista</Link>}
      </div>
      <ComTabs on="revendedores" />
      <nav className="tabs tabs-sub" aria-label="Situação" style={{ marginBottom: 12 }}>
        {tab(null, `Lojistas (${lojistas.length})`)}{tab("novo", `Cadastros para analisar${pending ? ` (${pending})` : ""}`)}{tab("aprovado", "Cadastros aprovados")}{tab("recusado", "Recusados")}
      </nav>
      {status === null ? (
      <section className="card">
        {lojistas.length === 0 ? <div className="empty"><h3>Nenhum lojista ainda</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Loja</th><th>Cidade</th><th>Contato</th><th>Compra</th><th>Portal</th><th>Pedidos</th><th>Total comprado</th><th>Último pedido</th></tr></thead>
            <tbody>{lojistas.map(({ c, orders, spent, lastAt }) => (
              <tr key={c.id}>
                <td><Link href={`/app/clientes/${c.id}`}><b>{c.tradeName || c.name}</b></Link>
                  <div className="muted small">{c.doc && c.doc.length === 14 ? fmtCnpj(c.doc) : c.doc ?? ""}{c.segment ? ` · ${c.segment}` : ""}</div></td>
                <td>{c.city ? `${c.city}${c.uf ? `/${c.uf}` : ""}` : "—"}</td>
                <td>{c.contactName ?? "—"}<div className="muted small">{c.email ?? c.whatsapp ?? ""}</div></td>
                <td>{MOD[c.defaultModality]}{c.consignApproved && c.defaultModality !== "consignacao" && <div className="muted small">consignado liberado</div>}</td>
                <td>{c.portalEnabled ? <span className="badge ok">Ligado</span> : <span className="badge">Desligado</span>}</td>
                <td>{orders}</td>
                <td className="money">{formatBRL(parseMoney(spent))}</td>
                <td>{lastAt ? day.format(new Date(lastAt)) : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <p className="muted small" style={{ marginTop: 8 }}>Pedidos e total comprado não contam consignado (que é acertado depois). Para marcar ou desmarcar um lojista, abra o cadastro do cliente: Tipo de cliente.</p>
      </section>
      ) : (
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
      )}
    </>
  );
}
