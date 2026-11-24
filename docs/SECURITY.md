# Segurança, LGPD e permissões

## Implementado
- **Isolamento de organizações**: RLS FORCE no Postgres + checagem de vínculo/permissão por transação (`runAs`). Testado em SQL puro com o papel da aplicação (leitura, inserção e atualização cruzadas bloqueadas).
- **Papel da aplicação** `erp_app`: sem superusuário, sem `BYPASSRLS`, não é dono das tabelas; sem permissão de UPDATE/DELETE na auditoria.
- **Senhas**: scrypt (N=2^15, r=8, p=1), comparação em tempo constante, verificação falsa quando o e-mail não existe.
- **Tokens** (sessão, convite, redefinição): 256 bits aleatórios, armazenados só como SHA-256.
- **Sessões**: cookie `httpOnly`, `SameSite=Lax`, `Secure` em produção; expiração e revogação; lista de sessões abertas na conta.
- **CSRF**: Server Actions verificam origem (Next.js); a API exige `Origin` igual ao `APP_URL` em métodos de escrita.
- **Limite de tentativas** de login por e-mail e IP.
- **Redirecionamento aberto** bloqueado (`next` só aceita caminhos internos conhecidos).
- **Cabeçalhos**: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS; `poweredByHeader` desligado; páginas com `noindex`.
- **Validação** de toda entrada no servidor (zod); SQL sempre parametrizado (Drizzle / postgres.js).
- **Auditoria imutável** por gatilho (nem o superusuário altera ou apaga linhas).
- **Segredos** só em variáveis de ambiente; `.env*` fora do Git (exceto `.env.example` sem segredos reais).
- **Minimização de dados (LGPD)**: nesta fase só nome, e-mail e IP/user-agent de sessão.

## Permissões
Catálogo em `src/server/modules/access/permissions.ts` (39 permissões, já incluindo módulos futuros). Papéis padrão: Administrador, Proprietário/Diretor, Gerente comercial, Vendedor, Gerente industrial, Operador de produção, Almoxarife, Comprador, Financeiro, Contador, Expedição, Atendimento, Auditor (somente leitura). Cada organização pode ajustar as permissões dos seus papéis.

## Pendências conhecidas
- 2FA (TOTP) — campo reservado, implementação na entrega 1.1.
- Content-Security-Policy com nonce.
- Limite de requisições na API (além do login).
- Política de retenção de `auth_attempts`, sessões expiradas e convites vencidos (rotina de limpeza).
- Acesso de suporte da plataforma (SaaS) com consentimento e auditoria — Etapa 5.
- Procedimento de incidentes e registro de tratamento LGPD — antes de clientes externos.

