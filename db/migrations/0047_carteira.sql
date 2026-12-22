-- Plano Comercial 2027 (22/12/2026): metas por tipo de cliente e a meta de carteira ativa.
-- - Escopo "tipo": scope_ref 'lojista' (revende) ou 'consumidor' (site, Mercado Livre, redes, Embaixadores).
-- - Métrica "carteira_ativa": lojistas que compraram nos últimos 60 dias (contados até o fim do mês, ou até hoje no mês atual).
-- Só amplia o que a meta aceita; nenhuma meta existente muda.
alter table erp.goals drop constraint if exists goals_metric_check;
alter table erp.goals add constraint goals_metric_check
  check (metric in ('pacotes', 'faturamento', 'pedidos', 'clientes_ativos', 'clientes_novos', 'ticket_medio', 'carteira_ativa'));
alter table erp.goals drop constraint if exists goals_scope_check;
alter table erp.goals add constraint goals_scope_check
  check (scope in ('empresa', 'vendedor', 'canal', 'cliente', 'segmento', 'tipo'));
alter table erp.goals add constraint goals_tipo_ref check (scope <> 'tipo' or scope_ref in ('lojista', 'consumidor'));
