import Link from "next/link";
import { can } from "@/server/modules/access/context";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Configurações" };

/** Tudo o que se ajusta de vez em quando fica aqui; a barra lateral é só para o dia a dia. */
export default async function Page() {
  const t = await requireTenant();
  const cards = [
    { href: "/app/empresas", title: "Empresas e unidades", text: "CNPJ, regime e as unidades de onde sai o estoque (ateliê, depósito).", ok: can(t, "company.read") },
    { href: "/app/equipe", title: "Equipe e papéis", text: "Convidar pessoas, suspender acessos e ajustar o que cada papel pode fazer.", ok: can(t, "team.read") },
    { href: "/app/configuracoes/precos", title: "Tabelas de preço", text: "Varejo (catálogo) e Revenda por faixas de quantidade. Edite quando negociar.", ok: can(t, "sales.read") },
    { href: "/app/clientes", title: "Clientes", text: "Cadastro único: pessoa física, revendedores e pontos de consignado.", ok: can(t, "sales.read") },
    { href: "/app/pedidos/lotes", title: "Lotes de pré-venda", text: "Capacidade, datas e encerramento de cada lote.", ok: can(t, "sales.read") },
    { href: "/app/fornecedores", title: "Fornecedores", text: "Quem vende para você: gráfica, filamento, embalagens.", ok: can(t, "purchasing.read") },
    { href: "/app/expedicao", title: "Expedição", text: "Envelope ou caixa por pedido, e até quantos itens cabem no envelope.", ok: can(t, "sales.read") },
    { href: "/app/integracoes", title: "Integrações", text: "Melhor Envio (frete e etiquetas) e outras contas que o ERP usa.", ok: can(t, "sales.read") },
    { href: "/app/organizacao", title: "Organização", text: "Nome, fuso horário e moeda.", ok: can(t, "org.manage") },
    { href: "/app/auditoria", title: "Auditoria", text: "Quem fez o quê e quando. Registro que não pode ser apagado.", ok: can(t, "audit.read") },
    { href: "/app/conta", title: "Minha conta", text: "Seu nome, senha e aparelhos conectados.", ok: true },
  ].filter((c) => c.ok);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Configurações</h1>
          <p>Cadastros e ajustes que você mexe de vez em quando.</p>
        </div>
      </div>
      <div className="settings-grid">
        {cards.map((c) => (
          <Link key={c.href} href={c.href}>
            <section className="card"><h2>{c.title}</h2><p className="muted small">{c.text}</p></section>
          </Link>
        ))}
        {can(t, "org.manage") && (
          <a href="/api/v1/backup" download>
            <section className="card"><h2>Baixar backup</h2><p className="muted small">
              Um arquivo com todos os dados (pedidos, estoque, produção, financeiro). Guarde uma cópia toda semana: o plano gratuito do banco não faz backup diário.</p></section>
          </a>
        )}
      </div>
    </>
  );
}
