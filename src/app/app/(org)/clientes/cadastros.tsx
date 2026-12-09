import Link from "next/link";
import { formatBRL, parseMoney } from "@/server/lib/money";
import type { allApplications } from "@/server/modules/portal/portal";
import type { listCustomers } from "@/server/modules/customers/customers";

/**
 * Lojistas numa lista só: os já cadastrados (pelo site ou aqui no ERP) e os cadastros do site esperando aprovação.
 * Origem e situação são colunas, não telas separadas.
 */
type Apps = Awaited<ReturnType<typeof allApplications>>;
type Rows = Awaited<ReturnType<typeof listCustomers>>;
const WANTS: Record<string, string> = { pix: "Pix", faturado: "Faturado", consignado: "Consignado", pdv: "Expositor" };
const MOD: Record<string, string> = { venda: "Pix/à vista", faturada: "Faturado", consignacao: "Consignado" };
const fmtDoc = (d: string | null) => !d ? "" : d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");

type Line = {
  key: string; href: string; name: string; doc: string; city: string; contact: string; contactSub: string;
  origin: "Site" | "ERP"; status: [string, string]; order: number; buy: string; portal: boolean | null;
  orders: number | null; spent: string | null; lastAt: string | Date | null; at: Date;
};

export function LojistasTable({ rows, apps, q, tz }: { rows: Rows; apps: Apps; q?: string; tz: string }) {
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: tz });
  const fromSite = new Set(apps.filter((a) => a.customerId).map((a) => a.customerId!));
  const needle = q?.toLowerCase().replace(/[.\-/]/g, "");
  const pending: Line[] = apps.filter((a) => !a.customerId && a.status !== "aprovado")
    .filter((a) => !needle || `${a.tradeName} ${a.legalName} ${a.cnpj} ${a.email} ${a.contactName}`.toLowerCase().includes(needle))
    .map((a) => {
      const ad = a.address as Record<string, string>;
      const st: [string, string] = a.status === "novo" ? ["Aguardando aprovação", "warn"] : a.status === "em_analise" ? ["Em análise", "info"] : ["Recusado", "danger"];
      return { key: a.id, href: `/app/comercial/revendedores/${a.id}`, name: a.tradeName || a.legalName, doc: fmtDoc(a.cnpj),
        city: [ad.cidade, ad.uf].filter(Boolean).join("/"), contact: a.contactName, contactSub: a.email, origin: "Site", status: st,
        order: a.status === "recusado" ? 3 : 0, buy: a.wants.map((w) => WANTS[w] ?? w).join(", ") ? `quer ${a.wants.map((w) => WANTS[w] ?? w).join(", ")}` : "—",
        portal: null, orders: null, spent: null, lastAt: null, at: new Date(a.createdAt) };
    });
  const active: Line[] = rows.map(({ c, orders, spent, lastAt }) => ({
    key: c.id, href: `/app/clientes/${c.id}`, name: c.tradeName || c.name, doc: fmtDoc(c.doc), city: c.city ? `${c.city}${c.uf ? `/${c.uf}` : ""}` : "",
    contact: c.contactName ?? "", contactSub: c.email ?? c.whatsapp ?? "", origin: fromSite.has(c.id) ? "Site" : "ERP", status: ["Aprovado", "ok"],
    order: 1, buy: MOD[c.defaultModality] + (c.consignApproved && c.defaultModality !== "consignacao" ? " · consignado liberado" : ""),
    portal: c.portalEnabled, orders, spent, lastAt, at: new Date(c.createdAt),
  }));
  const lines = [...pending, ...active].sort((a, b) => a.order - b.order || b.at.getTime() - a.at.getTime());
  if (!lines.length) return <div className="empty"><h3>Nenhum lojista {q ? "com essa busca" : "ainda"}</h3></div>;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Loja</th><th>Cidade</th><th>Contato</th><th>Origem</th><th>Situação</th><th>Compra</th><th>Portal</th><th>Pedidos</th><th>Comprado</th><th>Último</th></tr></thead>
      <tbody>{lines.map((l) => (
        <tr key={l.key} style={l.status[0] === "Recusado" ? { opacity: 0.6 } : undefined}>
          <td><Link href={l.href}><b>{l.name}</b></Link><div className="muted small" style={{ whiteSpace: "nowrap" }}>{l.doc}</div></td>
          <td>{l.city || "—"}</td>
          <td>{l.contact || "—"}<div className="muted small">{l.contactSub}</div></td>
          <td>{l.origin}</td>
          <td><span className={`badge ${l.status[1]}`}>{l.status[0]}</span>{l.order === 0 && <div className="muted small">recebido {fmt.format(l.at)}</div>}</td>
          <td className="small">{l.buy}</td>
          <td>{l.portal === null ? "—" : l.portal ? <span className="badge ok">Ligado</span> : <span className="badge">Desligado</span>}</td>
          <td>{l.orders ?? "—"}</td>
          <td className="money">{l.spent === null ? "—" : formatBRL(parseMoney(l.spent))}</td>
          <td>{l.lastAt ? fmt.format(new Date(l.lastAt)) : "—"}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
