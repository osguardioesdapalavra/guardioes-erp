import Link from "next/link";

/** Central comercial: visão do mês, metas, vendedores, clientes e comissões. */
export function ComTabs({ on, month }: { on: "visao" | "carteira" | "metas" | "vendedores" | "clientes" | "revendedores" | "comissoes"; month?: string }) {
  const q = month ? `?mes=${month}` : "";
  const tab = (key: typeof on, href: string, label: string) => (
    <Link href={href} className={on === key ? "on" : ""} aria-current={on === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <nav className="tabs" aria-label="Comercial" style={{ marginBottom: 16 }}>
      {tab("visao", `/app/comercial${q}`, "Visão do mês")}
      {tab("carteira", "/app/comercial/carteira", "Carteira de lojistas")}
      {tab("metas", "/app/comercial/metas", "Metas")}
      {tab("vendedores", "/app/comercial/vendedores", "Vendedores")}
      {tab("clientes", "/app/clientes", "Clientes")}
      {tab("comissoes", `/app/comercial/comissoes${q}`, "Comissões")}
    </nav>
  );
}

const MON = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const monthLabel = (m: string) => `${MON[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const shift = (m: string, d: number) => { const [y, mo] = m.split("-").map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return t.toISOString().slice(0, 7); };

/** Troca de mês: anterior · mês · próximo (não passa do mês atual). */
export function MonthNav({ month, current, base }: { month: string; current: string; base: string }) {
  return (
    <div className="row" style={{ gap: 8, alignItems: "center" }}>
      <Link className="btn btn-ghost btn-sm" href={`${base}?mes=${shift(month, -1)}`} aria-label="Mês anterior">←</Link>
      <b style={{ minWidth: 150, textAlign: "center" }}>{monthLabel(month).replace(/^./, (c) => c.toUpperCase())}</b>
      {month < current ? <Link className="btn btn-ghost btn-sm" href={`${base}?mes=${shift(month, 1)}`} aria-label="Próximo mês">→</Link>
        : <span className="btn btn-ghost btn-sm" aria-disabled="true" style={{ opacity: 0.4 }}>→</span>}
      {month !== current && <Link className="btn btn-ghost btn-sm" href={base}>Mês atual</Link>}
    </div>
  );
}
