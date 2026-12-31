#!/usr/bin/env bash
# Teste de ponta a ponta: build de produção → limpa o banco de testes → sobe o servidor →
# fluxo completo → DERRUBA e sobe o servidor de novo → confere que os dados persistiram.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env.local ] && . ./.env.local; set +a

PORT=${E2E_PORT:-3100}
export DATABASE_URL="$TEST_DATABASE_URL" APP_URL="http://localhost:$PORT" MAIL_PROVIDER=file
export MAIL_FILE=${MAIL_FILE:-/tmp/erp-e2e-mail.jsonl} E2E_BASE_URL="http://localhost:$PORT"
# site falso (pedidos, influenciadores e cupons) para a importação do e2e
export SITE_PEDIDOS_SENHA="e2e-senha-123" SITE_PEDIDOS_URL="http://localhost:3199/.netlify/functions/pedidos"
export PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}
rm -f "$MAIL_FILE"

npx tsx scripts/migrate.ts --test
psql "$TEST_DATABASE_OWNER_URL" -q -c "truncate erp.audit_log, erp.idempotency_keys, erp.invitations, erp.memberships,
  erp.roles, erp.units, erp.companies, erp.organizations, erp.password_resets, erp.sessions, erp.auth_attempts, erp.users
  restart identity cascade"
[ "${SKIP_BUILD:-}" = "1" ] || npx next build >/dev/null

start() { setsid npx next start -p "$PORT" > /tmp/erp-e2e-server.log 2>&1 & echo $! > /tmp/erp-e2e.pid
  for i in $(seq 1 60); do curl -sf "http://localhost:$PORT/api/health" >/dev/null && return 0; sleep 0.5; done
  echo "servidor não subiu"; cat /tmp/erp-e2e-server.log; exit 1; }
# mata o grupo de processos inteiro (npx + servidor do Next), não só o npx
stop() { [ -f /tmp/erp-e2e.pid ] && kill -- -"$(cat /tmp/erp-e2e.pid)" 2>/dev/null || true; sleep 1; }
export MELHORENVIO_CLIENT_SECRET="${MELHORENVIO_CLIENT_SECRET:-segredo-e2e}"   # chave que cifra o token do painel
node scripts/fake-site.mjs 3199 > /tmp/erp-e2e-site.log 2>&1 & FAKE=$!
trap 'stop; kill $FAKE 2>/dev/null || true' EXIT

if curl -sf "http://localhost:$PORT/api/health" >/dev/null; then echo "porta $PORT ocupada"; exit 1; fi
start
npx playwright test e2e/fluxo.spec.ts
npx playwright test e2e/compras.spec.ts
npx playwright test e2e/producao.spec.ts
npx playwright test e2e/ml.spec.ts
npx playwright test e2e/financeiro.spec.ts
npx playwright test e2e/cartoes.spec.ts
npx playwright test e2e/influenciadores.spec.ts
npx playwright test e2e/preco.spec.ts
npx playwright test e2e/crm.spec.ts
npx playwright test e2e/vendedor.spec.ts
echo "↻ reiniciando o servidor para testar persistência…"
stop; start
npx playwright test e2e/persistencia.spec.ts
