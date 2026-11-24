# Diagnóstico inicial (20/10/2026)

## O que existia antes desta fundação

| Item | Estado | Decisão |
|---|---|---|
| Repositório do ERP | Não existia | Criado do zero (Next.js 16 + Postgres) |
| Checkout dos Guardiões (`osguardioesdapalavra.com.br`) | **Em produção** desde 20/10/2026: funções Netlify (`checkout`, `mp-webhook`, `estoque`, `pedidos`), pedidos guardados em Netlify Blobs, Mercado Pago Checkout Pro na conta do CNPJ, webhook com verificação HMAC e reconsulta do pagamento, painel `/pedidos` com senha | **Não mexer durante a pré-venda (25/10 a 30/11).** Vira a primeira fonte de pedidos do ERP na Etapa 3 (importação idempotente pelo `external_reference` GP-XXXXX) |
| Supabase "Tutti e Jope" (sa-east-1) | Sistema de outro negócio (Tutty & Jope) | **Fora do escopo.** O ERP dos Guardiões terá banco próprio, numa organização Supabase separada |
| Supabase "CRM Polos" | Inativo, outro assunto (UniFECAF) | Ignorado |
| Supabase "Finanças Pessoais" | Ativo, assunto pessoal | Ignorado; nunca misturar |
| Modelo financeiro (`claude/investidor/modelo.js`) | Premissas de custo: filamento R$ 120/kg, ~20 g/pacote, sachê R$ 4,00, panfleto ~R$ 0,50, caixa ~R$ 2,50/pedido | Insumo direto do motor de custos (Etapa 1) |
| Equipamento | Bambu Lab A1 + AMS (4 cores no máximo); Snapmaker U1 planejada | Cadastro de impressoras (Etapa 2) |

## Ferramentas disponíveis neste ambiente
Node 22, PostgreSQL 16 local, Playwright/Chromium, acesso às APIs do Supabase e da Netlify pelas integrações do Claude. Sem Docker.

## Riscos identificados
1. **Duas fontes de verdade de pedidos** durante a pré-venda (Netlify Blobs × ERP). Mitigação: o ERP só lê/importa; o checkout continua dono até a migração planejada.
2. **E-mail transacional não configurado.** Convites e recuperação de senha dependem disso em produção.
3. **Custo de hospedagem do banco**: o plano gratuito do Supabase limita projetos ativos; um terceiro projeto pode exigir plano pago.
4. **Fiscal**: regime, NCM, CFOP e enquadramento (colecionável × brinquedo, Inmetro) ainda dependem do contador. Nada fiscal será inventado.
5. **Escopo**: a especificação cobre o equivalente a vários produtos comerciais. Entregar em fatias completas e usáveis, não telas soltas.

## Dúvidas que bloqueiam decisões (precisam do Daniel)
Ver seção "Decisões pendentes" em `docs/ROADMAP.md`.

