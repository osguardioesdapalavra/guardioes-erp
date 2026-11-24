# Arquitetura

## Visão geral
**Monólito modular** em TypeScript: uma aplicação Next.js 16 (App Router) que serve telas, Server Actions e a API REST `/api/v1`, sobre **PostgreSQL**. Os domínios vivem em `src/server/modules/*` como serviços puros (sem dependência de React/Next), o que permite extrair uma API ou workers separados no futuro sem reescrever regras.

```
navegador ──► Next.js (telas + Server Actions + /api/v1)
                 │  só chama serviços de domínio
                 ▼
        src/server/modules/<domínio>   ← regras de negócio, validação (zod), auditoria
                 │  runAs(actor, permissão, fn) / inScope(ctx, fn)
                 ▼
        PostgreSQL (papel erp_app)  ← RLS FORCE por organização
```

## Camadas
| Camada | Onde | Responsabilidade |
|---|---|---|
| Telas | `src/app/**/page.tsx` | Renderização no servidor; esconde o que o papel não permite |
| Server Actions / API | `src/app/actions`, `src/app/api/v1` | Ler a requisição, chamar **um** serviço, traduzir erro. Sem regra de negócio |
| Serviços de domínio | `src/server/modules` | Regras, validação, permissão, auditoria, transação |
| Dados | `db/migrations` (SQL) + `src/server/db/schema.ts` (espelho tipado, Drizzle) | Esquema, RLS, gatilhos, grants |

## Domínios
Implementados: `identity` (contas, sessões, senha), `organizations` (organizações, empresas, unidades), `access` (permissões, papéis, equipe, convites, `runAs`), `audit`, `platform` (idempotência).
Previstos (pastas criadas quando o módulo começar): crm, catalog, sales, integrations, inventory, purchasing, planning, manufacturing, quality, costing, finance, fiscal, logistics, marketing, analytics.

## Multiempresa (o ponto mais crítico)
- **Organização** = tenant. Contém empresas (CNPJs), unidades, equipe e todos os dados de negócio.
- Toda tabela de negócio tem `org_id`. FKs compostas `(org_id, x_id)` impedem ligar registros de organizações diferentes.
- Cada operação roda em transação com `app.org_id` e `app.user_id` definidos (`inScope`). **RLS com FORCE** em todas as tabelas de tenant: sem contexto, o papel da aplicação não vê nada; com contexto, vê só a sua organização — mesmo que uma consulta esqueça o filtro.
- A aplicação conecta como `erp_app` (sem `BYPASSRLS`, não é dono das tabelas). Migrações rodam como `erp_owner`.
- `runAs()` confere vínculo ativo e permissão **na mesma transação** da operação (sem janela entre checar e agir).
- Tabelas de identidade (`users`, `sessions`…) são globais, acessadas só pelo módulo `identity`; dados de membros chegam às telas pela visão `org_members` (respeita RLS).

## Autenticação e sessão
Senhas com scrypt (`node:crypto`), sessões opacas em cookie `httpOnly`/`SameSite=Lax`/`Secure` (produção), token guardado só como SHA-256, validade de 30 dias renovada com o uso, revogação individual, limite de tentativas. Ver `docs/SECURITY.md`.

## API
REST versionada em `/api/v1`, JSON, erros `{ error: { code, message, fields } }`, `Idempotency-Key` em criações. Hoje autentica pelo cookie (mesmo site) e exige `Origin` em métodos de escrita. Tokens de API para integrações entram na Etapa 3. Especificação: `docs/openapi.yaml`.

## Requisitos transversais já atendidos
IDs UUID; datas `timestamptz` em UTC exibidas no fuso da organização; dinheiro em centavos `bigint` na aplicação e `numeric(14,2)` no banco (helpers em `src/server/lib/money.ts`); idempotência; auditoria imutável; arquivamento lógico (`archived_at`); paginação por cursor na auditoria; migrações com checksum.

## Ainda não implementado (planejado)
Filas (Etapa 3: tabela `outbox` no Postgres + worker, antes de introduzir Redis), armazenamento de arquivos S3 (Etapa 2), observabilidade estruturada (logs JSON + Sentry), CI. Ver `docs/OPERATIONS.md`.

