/**
 * Catálogo oficial de permissões e papéis padrão.
 * Cada organização recebe cópias editáveis destes papéis ao ser criada.
 * Permissões de módulos ainda não construídos já existem para que os papéis
 * fiquem estáveis quando esses módulos chegarem.
 */

export const PERMISSIONS = {
  // Fundação (disponível agora)
  "org.read": "Ver dados da organização",
  "org.manage": "Alterar configurações da organização",
  "company.read": "Ver empresas e unidades",
  "company.manage": "Cadastrar e alterar empresas e unidades",
  "team.read": "Ver equipe",
  "team.manage": "Convidar, suspender e alterar papel de membros",
  "roles.manage": "Alterar permissões dos papéis",
  "audit.read": "Ver trilha de auditoria",
  // Etapa 1
  "crm.read": "Ver contatos e funil", "crm.manage": "Gerenciar contatos, funil e orçamentos",
  // sem esta, o CRM mostra só a carteira do próprio vendedor (clientes ligados ao cadastro de vendedor do usuário)
  "crm.team": "Ver a carteira de toda a equipe (sem isto: só os próprios clientes)",
  "catalog.read": "Ver produtos", "catalog.manage": "Cadastrar e alterar produtos",
  "sales.read": "Ver pedidos", "sales.manage": "Criar e alterar pedidos",
  "sales.discount": "Conceder descontos acima do limite", "sales.cancel": "Cancelar pedidos",
  "inventory.read": "Ver estoque", "inventory.move": "Movimentar estoque", "inventory.adjust": "Ajustar e inventariar estoque",
  "purchasing.read": "Ver compras", "purchasing.manage": "Criar compras", "purchasing.approve": "Aprovar compras",
  "costs.read": "Ver custos e margens", "costs.manage": "Alterar parâmetros de custo",
  "finance.read": "Ver financeiro", "finance.manage": "Lançar no financeiro", "finance.approve": "Aprovar pagamentos",
  // Etapa 2
  "engineering.read": "Ver arquivos 3D e fichas técnicas", "engineering.manage": "Versionar arquivos e fichas técnicas",
  "production.read": "Ver produção", "production.plan": "Planejar produção", "production.execute": "Apontar produção (chão de fábrica)",
  "quality.manage": "Registrar inspeções e perdas", "maintenance.manage": "Registrar manutenção",
  // Etapas 3 e 4
  "shipping.manage": "Expedir pedidos", "integrations.manage": "Configurar integrações",
  "fiscal.read": "Ver fiscal", "fiscal.manage": "Alterar regras e documentos fiscais",
  "reports.read": "Ver painéis e relatórios",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(p: string): p is Permission {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, p);
}

const reads = ALL_PERMISSIONS.filter((p) => p.endsWith(".read"));

type RoleDef = { key: string; name: string; description: string; permissions: Permission[] };

export const DEFAULT_ROLES: RoleDef[] = [
  { key: "admin", name: "Administrador", description: "Acesso total, inclusive equipe e permissões.", permissions: ALL_PERMISSIONS },
  { key: "diretor", name: "Proprietário / Diretor", description: "Visão e decisão em todas as áreas, sem alterar permissões.",
    permissions: ALL_PERMISSIONS.filter((p) => p !== "roles.manage") },
  { key: "gerente_comercial", name: "Gerente comercial", description: "CRM, vendas, preços e descontos.",
    permissions: ["org.read", "company.read", "team.read", "crm.read", "crm.manage", "crm.team", "catalog.read", "catalog.manage",
      "sales.read", "sales.manage", "sales.discount", "sales.cancel", "inventory.read", "costs.read", "reports.read"] },
  // vendedor vê só o CRM e a própria carteira: clientes, visitas, pedidos que ele tira (vão como rascunho para o escritório) e as vendas dele
  { key: "vendedor", name: "Vendedor", description: "Só o CRM: a própria carteira, visitas, pedidos para o escritório confirmar e as próprias vendas.",
    permissions: ["org.read", "crm.read", "crm.manage"] },
  { key: "gerente_industrial", name: "Gerente industrial", description: "Engenharia, planejamento, produção, qualidade e manutenção.",
    permissions: ["org.read", "company.read", "team.read", "catalog.read", "inventory.read", "inventory.move", "purchasing.read",
      "costs.read", "engineering.read", "engineering.manage", "production.read", "production.plan", "production.execute",
      "quality.manage", "maintenance.manage", "sales.read", "reports.read"] },
  { key: "operador_producao", name: "Operador de produção", description: "Aponta impressões, perdas e inspeções.",
    permissions: ["org.read", "catalog.read", "engineering.read", "production.read", "production.execute", "quality.manage", "inventory.read"] },
  { key: "almoxarife", name: "Almoxarife", description: "Recebe, guarda e movimenta materiais.",
    permissions: ["org.read", "company.read", "catalog.read", "inventory.read", "inventory.move", "inventory.adjust", "purchasing.read"] },
  { key: "comprador", name: "Comprador", description: "Cotações, pedidos de compra e fornecedores.",
    permissions: ["org.read", "company.read", "catalog.read", "inventory.read", "purchasing.read", "purchasing.manage", "costs.read"] },
  { key: "financeiro", name: "Financeiro", description: "Contas, caixa, conciliação e aprovação de pagamentos.",
    permissions: ["org.read", "company.read", "sales.read", "purchasing.read", "costs.read", "finance.read", "finance.manage",
      "finance.approve", "fiscal.read", "reports.read"] },
  { key: "contador", name: "Contador / consultor contábil", description: "Leitura financeira e fiscal, exportações.",
    permissions: ["org.read", "company.read", "sales.read", "purchasing.read", "costs.read", "finance.read", "fiscal.read",
      "fiscal.manage", "reports.read", "audit.read"] },
  { key: "expedicao", name: "Expedição", description: "Separa, embala e despacha pedidos.",
    permissions: ["org.read", "sales.read", "inventory.read", "inventory.move", "shipping.manage"] },
  { key: "atendimento", name: "Atendimento", description: "Responde clientes e acompanha pedidos.",
    permissions: ["org.read", "crm.read", "crm.manage", "crm.team", "sales.read", "catalog.read"] },
  { key: "auditor", name: "Auditor (somente leitura)", description: "Lê tudo, inclusive a auditoria, sem alterar nada.",
    permissions: [...reads, "crm.team", "audit.read"] },
];

export const PROTECTED_ROLE = "admin";
