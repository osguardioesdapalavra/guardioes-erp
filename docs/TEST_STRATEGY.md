# Estratégia de testes

| Nível | Ferramenta | Onde | O que cobre hoje |
|---|---|---|---|
| Unitário | Vitest | `tests/unit` | dinheiro (centavos, arredondamento bancário, parcelas), CPF/CNPJ (inclusive alfanumérico), senhas e tokens, catálogo de permissões e papéis |
| Integração | Vitest + Postgres real | `tests/integration` | identidade, sessões, senha; organizações; equipe/convites/papéis; **isolamento multiempresa (serviço e RLS em SQL puro)**; auditoria imutável; idempotência (inclusive concorrente); esquema × migrações |
| Ponta a ponta | Playwright + build de produção | `e2e` | cadastro → empresa (com erro de validação) → unidade → convite → aceite → permissões → API (403, CSRF, idempotência) → isolamento entre organizações → auditoria → celular; **reinicia o servidor e confere a persistência** |

## Regras
- Integração roda com o **mesmo papel restrito da produção** (`erp_app`), nunca como superusuário. O superusuário só inspeciona.
- Banco de testes separado (`erp_test`), limpo antes de cada teste.
- Toda nova regra de negócio entra com teste; todo bug corrigido ganha teste de regressão.
- Cálculos financeiros: cenários com resultado conhecido, em centavos.

## Últimos resultados (20/10/2026)
- `npm test`: **81/81** passando (7 arquivos), incluindo 10 saídas simultâneas com 5 em estoque (passam exatamente 5).
- `npm run test:e2e`: **4/4** passando (fundação; catálogo e estoque; persistência após reinício; senha errada).
- `tsc --noEmit`, `eslint` e `next build`: sem erros.

## Falhas a simular nas próximas etapas
Evento duplicado de webhook, pagamento repetido, cancelamento durante produção, falta de material, falha de impressora, token expirado de integração, reembolso parcial, divergência de estoque, pedidos concorrentes pelo último item, falha no fechamento mensal.

