# Roteiro

Cada entrega é uma fatia completa (banco → regra → API → tela → permissões → auditoria → testes → documentação).

## Etapa 1 — Fundação, CRM, comércio e ERP operacional
| # | Entrega | Situação |
|---|---|---|
| 1.0 | **Fundação**: contas, sessões, recuperação de senha, organizações, empresas, unidades, papéis, convites, auditoria, idempotência, RLS | ✅ entregue (20/10/2026) |
| 1.1 | E-mail transacional real (Resend) | ✅ código pronto (20/10); liga quando o domínio verificar |
| 1.1b | 2FA (TOTP) | próxima |
| 1.2 | Catálogo: itens, kits e composição; Coleção Origem instalada por script (preços por canal ficam para a integração) | ✅ entregue (20/10) |
| 1.3 | Estoque: saldos por unidade, entradas/saídas/ajustes, inventário, transferências, reservas seguras sob concorrência (lotes de filamento: próxima) | ✅ entregue (20/10) |
| 1.4 | CRM: contatos (LGPD, consentimento), funil, tarefas, orçamentos → pedido | |
| 1.5 | Pedidos: estados controlados, lotes de pré-venda com limite, pagamento idempotente, cancelamento, reserva/baixa de estoque, demanda de produção | ✅ entregue (21/10). Faltam: pagamentos parciais, devolução, importação dos GP-XXXXX (depois de 30/11), API |
| 1.6 | Compras e fornecedores; contas a pagar originadas da compra | |
| 1.7 | Motor de custos e margem de contribuição por produto e canal | |

## Etapa 2 — Fábrica 3D
Arquivos STL/3MF versionados, fichas técnicas, impressoras (A1 + AMS, Snapmaker U1), ordens de produção, PCP com capacidade, MRP de filamento/embalagem, chão de fábrica no celular, qualidade, manutenção.

## Etapa 3 — Integrações
Hub de conectores (filas, retentativas, reprocessamento). Ordem sugerida pelo negócio real:
1. **Checkout próprio dos Guardiões** (importar pedidos dos Netlify Blobs / receber evento) — já em produção.
2. **Mercado Pago** (pagamentos, tarifas, estornos, liquidação).
3. **Melhor Envio** (o painel atual já gera CSV para ele).
4. E-mail (Resend), WhatsApp Cloud API oficial, Meta Pixel + API de Conversões e públicos, Google Ads, Mercado Livre, Shopee.

## Etapa 4 — Financeiro, fiscal e BI
Plano de contas, contas a pagar/receber, fluxo de caixa realizado × projetado, conciliação, DRE gerencial, rentabilidade por canal, arquitetura fiscal versionada (validada por contador), painéis.

## Etapa 5 — IA, automação e SaaS
Assistente com ferramentas restritas, previsão de demanda, planejamento sugerido, motor de automações, planos e assinaturas.

## Decisões
| Tema | Decisão (20/10/2026) |
|---|---|
| Escopo | Sistema dos Guardiões da Palavra. Tutty & Jope é outro projeto e fica fora |
| Banco | **Supabase próprio dos Guardiões** (organização separada), plano Pro, região São Paulo |
| Aplicação | Netlify (Daniel aceita subir de plano se necessário), site separado do site de vendas |
| E-mail | **Resend** (transacional + marketing), domínios separados por tipo de envio. Ver `docs/DECISIONS/0004` |
| Ainda em aberto | Nome do produto; data da migração dos pedidos da pré-venda (sugestão: depois de 30/11) |

