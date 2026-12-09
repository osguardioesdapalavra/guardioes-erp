import Link from "next/link";
import { listApplications } from "@/server/modules/portal/portal";
import type { Actor } from "@/server/modules/access/context";

/** Cadastros que as lojas fazem pelo site (/lojista): fila de entrada. Aprovando, a loja vira cliente Lojista. */
const APP_STATUS: Record<string, [string, string]> = {
  novo: ["Novo", "warn"], em_analise: ["Em análise", "info"], aprovado: ["Aprovado", "ok"], recusado: ["Recusado", "danger"],
};
const WANTS: Record<string, string> = { pix: "Pix", faturado: "Faturado", consignado: "Consignado", pdv: "Expositor" };
const fmtCnpj = (d: string) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const fmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export async function Cadastros({ actor, situacao }: { actor: Actor; situacao?: string }) {
  const status = situacao === "aprovado" || situacao === "recusado" ? situacao : null;
  const { rows } = await listApplications(actor, status);
  const sub = (key: string | null, label: string) => (
    <Link href={`/app/clientes?tipo=cadastros${key ? `&situacao=${key}` : ""}`} className={`btn btn-sm ${status === key ? "btn-primary" : "btn-ghost"}`}>{label}</Link>
  );
  return (
    <section className="card">
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
        {sub(null, "Para analisar")}{sub("aprovado", "Aprovados")}{sub("recusado", "Recusados")}
        <span className="muted small">Lojas que se cadastraram em osguardioesdapalavra.com.br/lojista. Aprovando, a loja vira cliente Lojista e recebe o link para criar a senha.</span>
      </div>
      {rows.length === 0 ? (
        <div className="empty"><h3>{status ? "Nada por aqui" : "Nenhum cadastro esperando"}</h3>
          <p>Quando uma loja preencher o cadastro no site, ela aparece aqui e você recebe um e-mail.</p></div>
      ) : (
        <div className="table-wrap"><table>
          <thead><tr><th>Loja</th><th>Tipo</th><th>Cidade</th><th>Contato</th><th>Quer</th><th>Recebido</th><th>Situação</th></tr></thead>
          <tbody>{rows.map((a) => {
            const ad = a.address as Record<string, string>;
            return (
              <tr key={a.id}>
                <td><Link href={a.status === "aprovado" && a.customerId ? `/app/clientes/${a.customerId}` : `/app/comercial/revendedores/${a.id}`}><b>{a.tradeName || a.legalName}</b></Link>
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
  );
}
