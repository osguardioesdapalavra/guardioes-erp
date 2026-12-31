/**
 * Mapa do sistema: um lugar só define o menu, as ações rápidas (busca e atalhos) e o que cada permissão libera.
 * O menu lateral, a barra do celular, a busca, os atalhos do Painel e a tela de papéis leem daqui —
 * assim um funcionário só vê o que o papel dele permite, em todo lugar ao mesmo tempo.
 */
import type { Permission } from "./permissions";

export type MenuItem = { key: string; label: string; href: string; match?: string[]; anyOf: Permission[]; exact?: boolean; icon?: string };
export type MenuGroup = { label: string | null; items: MenuItem[] };

/** Ordem pedida pelo Daniel em 07/12, agrupada em Gestão, Operação, Marketing e Cadastros. */
export const MENU: MenuGroup[] = [
  { label: null, items: [{ key: "painel", label: "Painel", href: "/app", exact: true, anyOf: [], icon: "painel" }] },
  { label: "Gestão", items: [
    { key: "financeiro", label: "Financeiro", href: "/app/financeiro/visao", match: ["/app/financeiro"], anyOf: ["finance.read"], icon: "financeiro" },
    { key: "comercial", label: "Comercial", href: "/app/comercial", match: ["/app/comercial"], anyOf: ["sales.read"] },
    { key: "crm", label: "CRM · Rota e lojistas", href: "/app/crm", match: ["/app/crm"], anyOf: ["crm.read"] },
  ] },
  { label: "Operação", items: [
    { key: "pedidos", label: "Pedidos", href: "/app/pedidos", match: ["/app/pedidos"], anyOf: ["sales.read"], icon: "pedidos" },
    { key: "consignados", label: "Consignados", href: "/app/consignados", match: ["/app/consignados"], anyOf: ["sales.read"] },
    { key: "recuperar", label: "Recuperar vendas", href: "/app/recuperar", match: ["/app/recuperar"], anyOf: ["sales.read"] },
    { key: "envios", label: "Envios", href: "/app/envios", match: ["/app/envios"], anyOf: ["sales.read", "shipping.manage"] },
    { key: "producao", label: "Produção", href: "/app/producao", match: ["/app/producao"], anyOf: ["production.read"], icon: "producao" },
    { key: "estoque", label: "Estoque", href: "/app/estoque", match: ["/app/estoque"], anyOf: ["inventory.read"] },
    { key: "compras", label: "Compras", href: "/app/compras", match: ["/app/compras"], anyOf: ["purchasing.read"] },
  ] },
  { label: "Marketing", items: [
    { key: "embaixadores", label: "Embaixadores", href: "/app/influenciadores", match: ["/app/influenciadores"], anyOf: ["sales.read"] },
    { key: "origem", label: "Coleção Origem", href: "/app/origem", match: ["/app/origem"], anyOf: ["sales.read"] },
  ] },
  { label: "Cadastros", items: [
    { key: "cadastros", label: "Cadastros", href: "/app/cadastros",
      match: ["/app/cadastros", "/app/catalogo", "/app/clientes", "/app/fornecedores", "/app/pedidos/lotes", "/app/configuracoes/precos", "/app/producao/fichas"],
      anyOf: ["catalog.read", "sales.read", "purchasing.read", "team.read", "engineering.read"] },
  ] },
];

/** O que é cadastro (mostrado na central Cadastros). */
export const CADASTROS: { key: string; title: string; text: string; href: string; anyOf: Permission[]; newHref?: string; newPerm?: Permission }[] = [
  { key: "produtos", title: "Produtos", text: "Catálogo: pacotes, kits, personagens, embalagens e insumos, com preço, custo e composição.", href: "/app/catalogo", anyOf: ["catalog.read"], newHref: "/app/catalogo/novo", newPerm: "catalog.manage" },
  { key: "fichas", title: "Fichas técnicas", text: "Como cada personagem é impresso: impressora, peças por bandeja, filamentos e tempo.", href: "/app/producao/fichas", anyOf: ["production.read", "engineering.read"] },
  { key: "clientes", title: "Clientes", text: "Pessoas e empresas que compram: site, marketplaces, revendedores e pontos de consignado.", href: "/app/clientes", anyOf: ["sales.read"], newHref: "/app/clientes/novo", newPerm: "sales.manage" },
  { key: "fornecedores", title: "Fornecedores", text: "De quem você compra filamento, embalagem e serviços.", href: "/app/fornecedores", anyOf: ["purchasing.read"] },
  { key: "funcionarios", title: "Funcionários", text: "Quem trabalha com você: cargo, setor, contato, acesso ao sistema e se também vende.", href: "/app/cadastros/funcionarios", anyOf: ["team.read"] },
  { key: "vendedores", title: "Vendedores", text: "Internos e externos, com comissão e carteira de clientes.", href: "/app/comercial/vendedores", anyOf: ["sales.read"] },
  { key: "precos", title: "Tabelas de preço", text: "Varejo (catálogo) e Revenda por faixas de quantidade.", href: "/app/configuracoes/precos", anyOf: ["sales.read"] },
  { key: "lotes", title: "Lotes de pré-venda", text: "Lotes com quantidade e prazo de entrega para a pré-venda.", href: "/app/pedidos/lotes", anyOf: ["sales.read"] },
];

/** Ações rápidas: aparecem na busca ("novo pedido") e podem virar atalho no Painel. */
export const ACTIONS: { key: string; label: string; href: string; anyOf: Permission[]; words: string }[] = [
  { key: "crm_hoje", label: "CRM · Hoje", href: "/app/crm", anyOf: ["crm.read"], words: "crm rota visita lojista hoje repor reposicao" },
  { key: "novo_prospect", label: "Novo prospect", href: "/app/crm/prospeccao?novo=1", anyOf: ["crm.manage"], words: "prospect prospeccao lead loja nova crm" },
  { key: "novo_pedido", label: "Novo pedido", href: "/app/pedidos/novo", anyOf: ["sales.manage"], words: "venda vender pedido criar" },
  { key: "consignados", label: "Consignados: onde estão e quanto vale", href: "/app/consignados", anyOf: ["sales.read"], words: "consignado consignacao pontos lojas visita ligar acerto" },
  { key: "novo_consignado", label: "Novo consignado", href: "/app/pedidos/novo?modalidade=consignacao", anyOf: ["sales.manage"], words: "consignacao consignar remessa ponto" },
  { key: "cortesia", label: "Registrar cortesia", href: "/app/pedidos/novo?modalidade=cortesia", anyOf: ["sales.manage"], words: "brinde doacao gratis" },
  { key: "envios", label: "Separar e enviar pedidos", href: "/app/envios", anyOf: ["sales.read", "shipping.manage"], words: "etiqueta correios postar envio separar" },
  { key: "esteira", label: "Produção: o que imprimir agora", href: "/app/producao", anyOf: ["production.read"], words: "imprimir bandeja impressora esteira" },
  { key: "apontar", label: "Registrar impressão", href: "/app/producao#imprimir", anyOf: ["production.execute"], words: "apontar impressao bandeja pecas" },
  { key: "lancar_conta", label: "Lançar conta a pagar ou receber", href: "/app/financeiro", anyOf: ["finance.manage"], words: "despesa pagar receber lancamento" },
  { key: "contas_pagar", label: "Contas a pagar", href: "/app/financeiro/pagar", anyOf: ["finance.read"], words: "pagar vencimento boleto fatura despesas periodo" },
  { key: "contas_receber", label: "Contas a receber", href: "/app/financeiro/receber", anyOf: ["finance.read"], words: "receber vencimento boleto cliente periodo" },
  { key: "financeiro", label: "Ver o financeiro", href: "/app/financeiro/visao", anyOf: ["finance.read"], words: "caixa saldo dinheiro" },
  { key: "nova_compra", label: "Nova compra", href: "/app/compras/nova", anyOf: ["purchasing.manage"], words: "nota fornecedor comprar filamento" },
  { key: "contagem", label: "Contar estoque", href: "/app/estoque/contagem", anyOf: ["inventory.adjust"], words: "inventario contagem estoque" },
  { key: "novo_cliente", label: "Novo cliente", href: "/app/clientes/novo", anyOf: ["sales.manage"], words: "cadastro cliente loja igreja" },
  { key: "novo_produto", label: "Novo produto", href: "/app/catalogo/novo", anyOf: ["catalog.manage"], words: "cadastro produto item sku" },
  { key: "metas", label: "Metas do mês", href: "/app/comercial/metas", anyOf: ["sales.read"], words: "meta objetivo" },
  { key: "comercial", label: "Comercial do mês", href: "/app/comercial", anyOf: ["sales.read"], words: "vendas vendedores ranking" },
  { key: "embaixadores", label: "Embaixadores", href: "/app/influenciadores", anyOf: ["sales.read"], words: "influenciador cupom repasse" },
  { key: "origem", label: "Coleção Origem", href: "/app/origem", anyOf: ["sales.read"], words: "album ficha qr missao quiz familias experiencia" },
  { key: "funcionarios", label: "Funcionários", href: "/app/cadastros/funcionarios", anyOf: ["team.read"], words: "equipe pessoa acesso colaborador" },
  { key: "recuperar", label: "Recuperar vendas do site", href: "/app/recuperar", anyOf: ["sales.read"], words: "abandonado carrinho nao pago recusado whatsapp recuperar" },
  { key: "avisos", label: "Avisos", href: "/app/avisos", anyOf: [], words: "alerta notificacao pendencia" },
];
export const DEFAULT_SHORTCUTS = ["novo_pedido", "envios", "apontar", "lancar_conta", "nova_compra"];

type Can = (p: Permission) => boolean;
export const allowed = (anyOf: Permission[], can: Can) => anyOf.length === 0 || anyOf.some(can);

/** Menu já filtrado pelo que a pessoa pode ver. */
export function menuFor(can: Can) {
  return MENU.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.anyOf, can)) })).filter((g) => g.items.length);
}
export const actionsFor = (can: Can) => ACTIONS.filter((a) => allowed(a.anyOf, can));
