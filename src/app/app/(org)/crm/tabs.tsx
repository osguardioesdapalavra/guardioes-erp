import Link from "next/link";

/**
 * CRM. Equipe (crm.team): Hoje, Prospecção e a Carteira do Comercial.
 * Vendedor: Hoje, Prospecção, os pedidos dele e as vendas dele (nada da equipe).
 */
export function CrmTabs({ on, team }: { on: "hoje" | "prospeccao" | "ponto" | "pedidos" | "vendas"; team: boolean }) {
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="CRM">
      {tab("hoje", "/app/crm", "Hoje")}
      {tab("prospeccao", "/app/crm/prospeccao", "Prospecção")}
      {team ? <Link href="/app/comercial/carteira">Carteira</Link> : <>
        {tab("pedidos", "/app/crm/pedidos", "Meus pedidos")}
        {tab("vendas", "/app/crm/vendas", "Minhas vendas")}
      </>}
    </nav>
  );
}
