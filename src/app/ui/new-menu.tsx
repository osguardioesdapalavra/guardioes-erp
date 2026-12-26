"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

const I = {
  down: <path d="M3 7l6 6 4-4 8 8M21 11v6h-6" />,
  up: <path d="M3 17l6-6 4 4 8-8M21 13V7h-6" />,
  card: <><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19M7 15h3" /></>,
  swap: <path d="M4 8h14l-4-4M20 16H6l4 4" />,
  xml: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M12 18v-6M9 15l3 3 3-3" /></>,
};
const Ico = ({ d, bg, fg }: { d: React.ReactNode; bg: string; fg: string }) => (
  <span className="ico" style={{ background: bg, color: fg }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
  </span>
);

/** Botão "+ Novo" do menu lateral (estilo Mobills): um lugar só para lançar qualquer coisa. */
export function NewMenu({ purchases }: { purchases: boolean }) {
  const router = useRouter();
  // um número novo a cada clique: abre a janela de novo mesmo já estando no financeiro
  const go = (k: string) => (e: React.MouseEvent) => { e.preventDefault(); router.push(`/app/financeiro?novo=${k}&n=${Date.now()}`); };
  return (
    <details className="new-menu">
      <summary><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>Novo</summary>
      <div className="menu-pop">
        <Link href="/app/financeiro?novo=despesa" onClick={go("despesa")}><Ico d={I.down} bg="var(--danger-bg)" fg="var(--danger)" /><span><b>Despesa</b><small>paguei ou vou pagar (sem cartão)</small></span></Link>
        <Link href="/app/financeiro?novo=cartao" onClick={go("cartao")}><Ico d={I.card} bg="var(--card-green-bg)" fg="var(--card-green)" /><span><b>Despesa no cartão</b><small>cai na fatura certa, parcelada ou não</small></span></Link>
        <Link href="/app/financeiro?novo=receita" onClick={go("receita")}><Ico d={I.up} bg="var(--ok-bg)" fg="var(--ok)" /><span><b>Receita</b><small>entrada que não veio de pedido</small></span></Link>
        <Link href="/app/financeiro?novo=transferencia" onClick={go("transferencia")}><Ico d={I.swap} bg="var(--sky)" fg="var(--navy-2)" /><span><b>Transferência</b><small>entre contas, ex.: Mercado Pago → banco</small></span></Link>
        {purchases && <><hr /><Link href="/app/compras/importar"><Ico d={I.xml} bg="var(--surface-2)" fg="var(--text-2)" /><span><b>Nota fiscal (XML)</b><small>compra que entra no estoque</small></span></Link></>}
      </div>
    </details>
  );
}
