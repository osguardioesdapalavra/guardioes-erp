# Critérios de aceite

## Entrega 1.0 — Fundação ✅
| Critério | Como é verificado |
|---|---|
| Criar organização, empresa (CNPJ) e unidade | e2e `fluxo.spec.ts`; integração `tenancy.test.ts` |
| Usuários com permissões diferentes | convite de Operador de produção no e2e; `team.test.ts` (operador, auditor, vendedor) |
| Uma organização não acessa dados de outra | e2e (URL e API → 404); integração em serviço e em SQL puro com RLS |
| Recuperação de senha e gestão de sessões | `identity.test.ts` |
| Auditoria de operações, imutável | `tenancy.test.ts` (gatilho), tela Auditoria no e2e |
| Idempotência em criação | `team.test.ts` (inclusive concorrente) e e2e via API |
| Dados persistem após reiniciar | e2e `persistencia.spec.ts` (servidor derrubado e reerguido) |
| Testes automatizados executando | `npm run check` e `npm run test:e2e` |

## Etapa 1 completa (falta)
Ver lista 5.8 da especificação: clientes, produtos e fornecedores; orçamento → pedido; pagamento sem duplicar; reserva de estoque sem vender acima do disponível; compras movimentando estoque; histórico de pedidos e movimentos; custo estimado e margem de contribuição.

## Etapas 2 a 5
Conforme seções 6.11, 7.13, 8.10 e 9.6 da especificação (`docs/especificacao.md`).

