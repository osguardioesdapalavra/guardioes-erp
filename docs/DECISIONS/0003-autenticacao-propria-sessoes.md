# 0003 — Autenticação própria com sessões opacas; telas sempre dinâmicas

**Status:** aceita (20/10/2026)

## Decisão
Contas e sessões no próprio banco: senha com scrypt (`node:crypto`, sem dependência nativa), token opaco de sessão em cookie `httpOnly`, guardado só como hash, com revogação. `cacheComponents` do Next.js desligado: toda tela depende do usuário e da organização, nada é pré-renderizado ou compartilhado.

## Alternativas
- **Supabase Auth / Auth.js / Clerk**: menos código, mas prende o modelo de organizações e papéis ao provedor e, no caso do Supabase, empurra o acesso direto ao banco pelo navegador. Reavaliar se SSO corporativo virar requisito.
- **JWT sem estado**: revogação imediata (suspender membro, trocar senha) fica difícil. Rejeitado.

## Consequências
Somos responsáveis por 2FA, limite de tentativas e e-mail transacional (planejados). Cada requisição consulta a sessão no banco (custo aceitável nesta escala).

