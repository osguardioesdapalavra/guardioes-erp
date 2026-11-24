# 0002 — Isolamento multiempresa com RLS FORCE e papel restrito

**Status:** aceita (20/10/2026)

## Decisão
Banco compartilhado com `org_id` em todas as tabelas de negócio, protegido em duas camadas: (1) a aplicação define `app.org_id`/`app.user_id` por transação e confere vínculo e permissão em `runAs`; (2) Row Level Security com `FORCE` em todas as tabelas de tenant. A aplicação usa o papel `erp_app`, sem `BYPASSRLS` e sem ser dono das tabelas.

## Alternativas
- **Só filtro na aplicação**: uma consulta esquecida vaza dados de outra empresa. Rejeitado.
- **Um esquema ou banco por cliente**: isolamento forte, mas migrações e operação multiplicadas por cliente. Fica como opção futura para clientes grandes.

## Consequências
- Até o dono das tabelas é barrado pela RLS: inspeção e suporte precisam de papel administrativo próprio e auditado.
- Funções que precisam ler fora do tenant (ex.: convite por token) usam política específica e restauram o contexto (migração 0002), em vez de `SECURITY DEFINER` amplo.
- Testes de isolamento rodam em SQL puro com o papel da aplicação.

