import { connection } from "next/server";
import { GuardianArt } from "./guardian-art";
import { pickGuardian } from "./guardians";

const FLOW = ["Cliente", "Orçamento", "Pedido", "Pagamento", "Produção", "Impressão 3D", "Qualidade", "Estoque",
  "Faturamento", "Expedição", "Conciliação", "Pós-venda"];

export default async function AccessLayout({ children }: { children: React.ReactNode }) {
  await connection();   // a cada acesso um Guardião diferente: não pode ficar congelado no build
  const g = pickGuardian();
  return (
    <div className="auth">
      <aside className="auth-art">
        <div className="brand" style={{ padding: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ícone de 36 px, sem ganho em otimizar */}
          <img className="brand-mark" src="/icon-192.png" alt="" width={36} height={36} />
          <span><b>{process.env.APP_NAME ?? "ERP 3D Intelligence"}</b><small>Gestão para fábricas 3D</small></span>
        </div>
        <GuardianArt key={g.file} g={g} />
        <div>
          <h1>Da <em>primeira mensagem</em> do cliente à <em>conciliação</em> do pagamento.</h1>
          <p>Vendas, produção, estoque e financeiro no mesmo lugar, com cada número rastreável até a origem.</p>
          <div className="flow" aria-label="Fluxo coberto pelo sistema">{FLOW.map((f) => <span key={f}>{f}</span>)}</div>
        </div>
        <span className="dots" aria-hidden />
      </aside>
      <main className="auth-form"><div className="auth-box">{children}</div></main>
    </div>
  );
}

