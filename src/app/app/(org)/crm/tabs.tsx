import Link from "next/link";

/** CRM: o dia do vendedor (Hoje), a prospecção e a carteira (que já mora no Comercial). */
export function CrmTabs({ on }: { on: "hoje" | "prospeccao" | "ponto" }) {
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="CRM">
      {tab("hoje", "/app/crm", "Hoje")}
      {tab("prospeccao", "/app/crm/prospeccao", "Prospecção")}
      <Link href="/app/comercial/carteira">Carteira</Link>
    </nav>
  );
}
