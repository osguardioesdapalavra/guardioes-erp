import Link from "next/link";

/** Abas da produção, como numa fábrica: PCP planeja e emite OP, o chão de fábrica aponta, cadastros alimentam tudo. */
export function ProdTabs({ on }: { on: "pcp" | "ordens" | "apontamentos" | "painel" | "cadastros" }) {
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="Produção">
      {tab("pcp", "/app/producao", "PCP")}
      {tab("ordens", "/app/producao/ordens", "Ordens (OP)")}
      {tab("apontamentos", "/app/producao/apontamentos", "Apontamentos")}
      {tab("painel", "/app/producao/painel", "Dashboard")}
      {tab("cadastros", "/app/producao/fichas", "Cadastros")}
    </nav>
  );
}
