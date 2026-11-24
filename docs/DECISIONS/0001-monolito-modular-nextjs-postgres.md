# 0001 — Monólito modular: Next.js 16 + PostgreSQL + Drizzle

**Status:** aceita (20/10/2026)

## Contexto
Projeto novo, uma pessoa decidindo, operação pequena começando, mas com ambição de SaaS. O Daniel já usa Netlify e Supabase.

## Decisão
Uma aplicação Next.js (App Router) com Server Actions e API REST `/api/v1`, domínios isolados em `src/server/modules`, PostgreSQL como único armazenamento transacional, Drizzle como construtor de consultas tipado e migrações em SQL puro.

## Alternativas consideradas
- **Next.js + NestJS separado**: dois deploys, duas bases de código para manter, sem ganho real nesta fase. A separação lógica em módulos permite extrair a API depois.
- **Prisma**: menos controle sobre SQL avançado (RLS, gatilhos, `set_config`, travas consultivas), que é central aqui.
- **Supabase Auth + PostgREST direto do navegador**: acoplaria regras de negócio ao banco exposto publicamente e ao provedor; preferimos o banco atrás da aplicação.
- **Redis/BullMQ desde já**: desnecessário antes das integrações; a Etapa 3 começa com fila em tabela (outbox) no próprio Postgres.

## Consequências
Deploy simples e barato; um único lugar para regras; dependência do Postgres (aceita). Migrações SQL exigem o espelho `schema.ts`, protegido por teste de divergência.

