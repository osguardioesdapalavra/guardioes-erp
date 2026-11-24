# Modelo de dados (esquema `erp`)

Fonte oficial: `db/migrations/*.sql`. Espelho tipado: `src/server/db/schema.ts` (o teste `schema-drift` falha se divergirem).

## Identidade (global, sem tenant)
| Tabela | Conteúdo |
|---|---|
| `users` | e-mail (`citext`, único), nome, `password_hash` (scrypt), `mfa_secret_enc` (reservado), `disabled_at` |
| `sessions` | `token_hash` (SHA-256), `active_org_id`, ip, user-agent, `expires_at`, `revoked_at` |
| `password_resets` | `token_hash`, validade 1 h, `used_at` (uso único) |
| `auth_attempts` | tentativas de login (limite por e-mail e IP) |

## Tenant (RLS FORCE por `org_id`)
| Tabela | Conteúdo | Chaves |
|---|---|---|
| `organizations` | nome, slug, fuso, moeda, idioma | PK `id` |
| `companies` | razão social, fantasia, CNPJ (14 chars, alfanumérico), regime, IE, cidade/UF | `unique(org_id, cnpj)`, `unique(org_id, id)` |
| `units` | nome, tipo (fábrica, depósito, loja, escritório), cidade/UF | FK `(org_id, company_id)` → companies |
| `roles` | chave, nome, `permissions text[]`, `is_system` | `unique(org_id, key)` |
| `memberships` | usuário × organização, papel, status (ativo/suspenso) | FK `(org_id, role_id)` → roles; `unique(org_id, user_id)` |
| `invitations` | e-mail, papel, `token_hash`, validade, aceite/revogação | índice único de convite aberto por e-mail |
| `audit_log` | ator, ação, entidade, `data` (antes/depois), ip, data | gatilho bloqueia UPDATE/DELETE |
| `idempotency_keys` | escopo + chave, hash do pedido, resposta | PK `(org_id, scope, key)` |

Visão `org_members` (security_invoker): membros com nome, e-mail e papel.

## Catálogo e estoque (migração 0003)
| Tabela | Conteúdo | Garantias |
|---|---|---|
| `items` | SKU, nome, tipo (produto, kit, matéria-prima, embalagem, componente), unidade (un, g, kg, m, ml), preço, custo de referência (4 casas, ex. R$/g), estoque mínimo, NCM, GTIN, atributos JSON | SKU único por organização; kit sem estoque próprio |
| `item_components` | composição (kit → pacotes + caixa; pacote → sachê + ficha) | FKs compostas; sem ciclo (validado no serviço) |
| `stock_balances` | físico e reservado por item × unidade | **CHECK no banco**: físico ≥ 0 e 0 ≤ reservado ≤ físico |
| `stock_movements` | entrada, saída, ajuste, transferência, inventário, baixa de reserva; quantidade com sinal, saldo depois, custo unitário, motivo, origem, ator | só inclusão (gatilho) |
| `stock_reservations` | reserva por origem (ex.: pedido GP-XXXXX) | uma reserva ativa por item/unidade/origem |

## Pedidos (migração 0005)
- `org_counters` (numeração por organização), `presale_lots` (capacidade, datas, encerramento manual).
- `orders`: tipo (pre_venda | pronta_entrega), canal, status, lote, unidade de saída, cliente (nome, e-mail, telefone, CPF/CNPJ, endereço em JSON), subtotal/desconto/frete/total em numeric(14,2) com CHECK do total, pagamento, rastreio, cancelamento, `external_ref` único por canal.
- `order_items`: item, descrição copiada, quantidade inteira, preço e total (CHECK total = qtd × preço).
- `order_events`: histórico imutável (gatilho). Reservas usam `stock_reservations` com origem `pedido` + id do pedido.

## Convenções para os próximos módulos
- Toda tabela de negócio: `id uuid`, `org_id uuid not null`, `created_at`, `updated_at` (gatilho), `archived_at` quando couber; RLS `tenant_all`.
- Dinheiro: `numeric(14,2)`; quantidades com unidade explícita (`qty numeric(14,3)` + `unit text`, filamento em gramas).
- Estoque e financeiro: tabelas de **movimento** imutáveis (o saldo é derivado ou materializado com trava), nunca "editar saldo".
- Identificadores externos (Mercado Pago, Nuvemshop…) em tabela de mapeamento própria (`external_refs`), nunca no lugar do ID interno.

