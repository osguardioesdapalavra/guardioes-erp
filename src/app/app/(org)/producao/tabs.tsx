import Link from "next/link";

/** Abas da produção: a esteira é o dia a dia; ordens (plano e OPs), histórico, dashboard e cadastros ficam ao lado. */
export function ProdTabs({ on }: { on: "esteira" | "ordens" | "historico" | "painel" | "custos" | "preco" | "cadastros" }) {
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="Produção">
      {tab("esteira", "/app/producao", "Esteira")}
      {tab("ordens", "/app/producao/ordens", "Plano e OPs")}
      {tab("historico", "/app/producao/apontamentos", "Histórico")}
      {tab("painel", "/app/producao/painel", "Dashboard")}
      {tab("custos", "/app/producao/custos", "Custos")}
      {tab("preco", "/app/producao/preco", "Formação de preço")}
      {tab("cadastros", "/app/producao/fichas", "Cadastros")}
    </nav>
  );
}
