# Operação: implantação, monitoramento e recuperação

## Ambientes
| Ambiente | Banco | Aplicação |
|---|---|---|
| Desenvolvimento | Postgres local `erp` | `npm run dev` |
| Testes | Postgres local `erp_test` | Vitest / Playwright |
| Teste (no ar) | Supabase `guardioes-erp` (ref `srsvvawnwewcbjqlttxh`, São Paulo, plano gratuito) | Netlify `guardioes-erp` → https://guardioes-erp.netlify.app (conta vandooo) |
| Produção | o mesmo projeto, ao passar para o plano Pro antes de dados reais | o mesmo site |

## Implantação (quando o destino for escolhido)
1. Criar os papéis no Postgres de produção: `erp_app` (login, senha forte, **sem** BYPASSRLS). As migrações rodam com o papel dono (no Supabase, `postgres`).
2. Rodar `DATABASE_OWNER_URL=... npm run db:migrate`. Migrações são transacionais e com checksum.
3. Variáveis na hospedagem (inseridas pelo Daniel, nunca no chat): `DATABASE_URL` (papel `erp_app`), `APP_URL`, `APP_NAME`, `MAIL_PROVIDER` + credenciais do provedor. Com Supabase pelo pooler em modo transação: `DATABASE_PREPARE=false`.
4. `npm run build` e publicar.
5. Conferir `GET /api/health` → `{"status":"ok","db":"ok"}`.
6. Daniel cria a conta e a organização "Guardiões da Palavra" pela tela **Criar conta** (com o CNPJ).
7. Instalar a Coleção Origem nessa organização:
   `DATABASE_URL=<erp_app de produção> npm run instalar:origem -- --email <e-mail do Daniel> --org guardioes-da-palavra`
   (só cria o que falta; pode rodar de novo sem duplicar).

## Ambiente de teste (montado em 20/10/2026)
- Migrações 0001–0004 aplicadas no Supabase pelo conector, com o registro em `erp_meta.schema_migrations` (mesmos checksums do repositório). Esquema conferido com o banco local por impressão digital (colunas, restrições, índices, políticas, gatilhos, permissões e funções idênticos).
- Papel `erp_app` criado sem login; o Daniel ativa com `alter role erp_app with login password '…';` no SQL Editor do Supabase (senha só com ele).
- Variáveis no Netlify já definidas: `APP_URL`, `APP_NAME`, `MAIL_PROVIDER=console`, `DATABASE_PREPARE=false`, `DATABASE_POOL_MAX=3`, `SIGNUP_ALLOWLIST` (só os e-mails do Daniel criam organização). `DATABASE_URL` (pooler em modo transação, `aws-1-sa-east-1.pooler.supabase.com:6543`, usuário `erp_app.srsvvawnwewcbjqlttxh`) colocada pelo Daniel como segredo em 22/10.
- Publicação pelo comando deploy-site do MCP do Netlify, a partir de uma cópia limpa (`git archive HEAD`), nunca da pasta de trabalho (evita subir `.env.local`). Arrastar zip não publica as funções. Cada publicação de produção custa 15 créditos: no máximo uma por dia.
- O `netlify.toml` declara `@netlify/plugin-nextjs` (também em devDependencies). Sem isso, num projeto criado por API, o Netlify publica só arquivos estáticos e toda página dá 404 (aconteceu na primeira publicação, 22/10).
- No ar desde 22/10/2026: `/api/health` → `{"status":"ok","db":"ok"}`. Variáveis secretas do Netlify só valem no contexto de produção.
- **Pendência antes de dado real:** trocar a senha do `erp_app` (`alter role erp_app with login password '…'` no SQL Editor) e atualizar `DATABASE_URL` no Netlify; depois republicar.
- `SIGNUP_ALLOWLIST` vazio = cadastro aberto. Convidados entram pelo convite, sem passar pela lista.

## E-mail transacional (obrigatório em produção)
`MAIL_PROVIDER=console` só imprime no log; `file` grava em arquivo (testes); **`resend`** envia de verdade. Para produção:
- `MAIL_PROVIDER=resend`
- `RESEND_API_KEY` = chave com permissão **só de envio**, criada no painel do Resend e colada direto nas variáveis da hospedagem (nunca no chat ou no código)
- `MAIL_FROM="Guardiões da Palavra <nao-responda@mail.osguardioesdapalavra.com.br>"`
- `MAIL_REPLY_TO` (opcional) = caixa que o Daniel lê
O domínio `mail.osguardioesdapalavra.com.br` foi adicionado no Resend (região São Paulo) e os registros DKIM, SPF (CNAME send/rsend) e DMARC foram criados no Registro.br em 20/10/2026; aguardando a verificação.

## Monitoramento
- `GET /api/health` para verificação externa (UptimeRobot ou o monitor da própria hospedagem).
- Erros inesperados vão para o log do servidor com o prefixo `[erro inesperado]` / `[api]`. Próximo passo: Sentry e logs estruturados em JSON.

## Backups e recuperação
- Supabase faz backup diário (planos pagos incluem recuperação ponto a ponto). Testar a restauração em ramo de homologação **antes** de colocar dados reais.
- Migração com problema: nunca editar uma migração aplicada; escrever uma nova que corrija. Toda migração destrutiva precisa de plano de volta escrito no próprio arquivo.
- Exportação de dados da organização: prevista (requisito transversal), ainda não implementada.

