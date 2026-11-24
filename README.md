# ERP 3D Intelligence

Plataforma de gestão integrada para fábricas de impressão 3D (ERP + CRM + MES + BI), preparada para várias empresas desde o primeiro dia. Primeira operação: **Guardiões da Palavra** (projeto próprio, separado da Tutty & Jope). O nome é provisório.

**Estado atual: fundação, catálogo, estoque e pedidos entregues (0.3).** Contas, login, sessões, recuperação de senha, organizações (tenants), empresas (CNPJ, inclusive alfanumérico), unidades, 13 papéis com permissões granulares, convites, trilha de auditoria imutável, idempotência e isolamento multiempresa com Row Level Security no Postgres. Catálogo (a Coleção Origem entra na instalação, ver docs/OPERATIONS.md), estoque (saldos protegidos pelo banco, reservas, transferências, inventário) e pedidos (pré-venda por lote com limite, pronta entrega com reserva, pagamento, separação, envio, demanda de produção) já funcionam. Os demais módulos (CRM, compras, produção…) ainda não existem e aparecem na interface como "em construção", sem telas falsas.

## Rodar localmente

Pré-requisitos: Node 22+, PostgreSQL 16+.

```bash
# 1. papéis e bancos (uma vez) — ajuste senhas se quiser
sudo -u postgres psql <<'SQL'
create role erp_owner login password 'erp_owner_dev';
create role erp_app   login password 'erp_app_dev' nobypassrls;
create database erp      owner erp_owner;
create database erp_test owner erp_owner;
SQL

# 2. configuração e dependências
cp .env.example .env.local
npm install

# 3. migrações e servidor
npm run db:migrate
npm run dev            # http://localhost:3000 → "Criar conta da empresa"
```

Com `MAIL_PROVIDER=console`, links de convite e de recuperação de senha aparecem no log do servidor.

## Testes

```bash
npm test               # 95 testes unitários e de integração (Postgres real, papel restrito da aplicação)
npm run test:e2e       # navegador real: build de produção, fluxo completo, reinício do servidor e persistência
npm run check          # tipos + lint + testes
```

Os testes de integração exigem `TEST_DATABASE_ADMIN_URL` (superusuário local, só para inspeção). O e2e usa Chromium do Playwright (`npx playwright install chromium`).

## Estrutura

```
db/migrations/          SQL versionado (fonte oficial do esquema, RLS e permissões)
scripts/migrate.ts      aplica migrações com checksum (migração editada = erro)
src/server/db/          conexão, contexto do tenant (inScope) e espelho tipado do esquema
src/server/lib/         dinheiro em centavos, CPF/CNPJ, criptografia, erros
src/server/modules/     domínios: identity, organizations, access (papéis/equipe), audit, platform
src/server/web/         sessão por cookie, formulários, helpers da API
src/app/                telas (Next.js App Router), Server Actions e API REST v1
tests/                  unitários e integração (Vitest)
e2e/                    ponta a ponta (Playwright)
docs/                   visão, arquitetura, regras, decisões, operação
```

Documentação: comece por [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) e [`docs/ROADMAP.md`](docs/ROADMAP.md).

