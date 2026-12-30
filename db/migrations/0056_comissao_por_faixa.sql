-- 0056 · Comissão por faixa, pedido do Daniel em 30/12: além do % padrão do vendedor, faixas opcionais pelo tamanho do
-- pedido (a partir de N pacotes → %). Calculado pedido a pedido. A ideia é poder premiar o pedido grande (ex.: 7 caixas),
-- nunca reduzir: o padrão continua sendo o % do cadastro.
-- Formato: [{"fromPacks": 105, "pct": "12.00"}, ...] ordenado por fromPacks.
alter table erp.sellers add column commission_tiers jsonb not null default '[]'::jsonb
  check (jsonb_typeof(commission_tiers) = 'array' and jsonb_array_length(commission_tiers) <= 5);
