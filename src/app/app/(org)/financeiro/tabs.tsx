import Link from "next/link";

/** Abas do financeiro: a visão (gráficos para decidir) e o dia a dia (lançamentos). */
export function FinTabs({ on }: { on: "visao" | "resultado" | "cupons" | "lancamentos" | "pagar" | "receber" | "contas" | "ml" | "asaas" | "preco" }) {
  return (
    <nav className="tabs" aria-label="Financeiro">
      <Link href="/app/financeiro/visao" className={on === "visao" ? "on" : ""} aria-current={on === "visao" ? "page" : undefined}>Visão geral</Link>
      <Link href="/app/financeiro/resultado" className={on === "resultado" ? "on" : ""} aria-current={on === "resultado" ? "page" : undefined}>Resultado do mês</Link>
      <Link href="/app/financeiro/cupons" className={on === "cupons" ? "on" : ""} aria-current={on === "cupons" ? "page" : undefined}>Cupons</Link>
      <Link href="/app/financeiro" className={on === "lancamentos" ? "on" : ""} aria-current={on === "lancamentos" ? "page" : undefined}>Lançamentos</Link>
      <Link href="/app/financeiro/pagar" className={on === "pagar" ? "on" : ""} aria-current={on === "pagar" ? "page" : undefined}>A pagar</Link>
      <Link href="/app/financeiro/receber" className={on === "receber" ? "on" : ""} aria-current={on === "receber" ? "page" : undefined}>A receber</Link>
      <Link href="/app/financeiro/contas" className={on === "contas" ? "on" : ""} aria-current={on === "contas" ? "page" : undefined}>Contas e extratos</Link>
      <Link href="/app/financeiro/mercado-livre" className={on === "ml" ? "on" : ""} aria-current={on === "ml" ? "page" : undefined}>Mercado Livre</Link>
      <Link href="/app/financeiro/asaas" className={on === "asaas" ? "on" : ""} aria-current={on === "asaas" ? "page" : undefined}>Asaas</Link>
      <Link href="/app/financeiro/preco" className={on === "preco" ? "on" : ""} aria-current={on === "preco" ? "page" : undefined}>Formação de preço</Link>
    </nav>
  );
}
