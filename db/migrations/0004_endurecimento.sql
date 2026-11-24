-- 0004 · Endurecimento apontado pelos avisos do Supabase (segurança e desempenho).
--   * funções auxiliares com search_path fixo (não dependem do papel de quem chama);
--   * índices nas chaves estrangeiras usadas em consultas e exclusões.
-- Sem mudança de comportamento. Volta: dropar os índices e `reset search_path` nas funções.

alter function erp.current_org_id()   set search_path = pg_catalog;
alter function erp.current_user_id()  set search_path = pg_catalog;
alter function erp.touch_updated_at() set search_path = pg_catalog;
alter function erp.audit_immutable()  set search_path = pg_catalog;

create index memberships_role_idx      on erp.memberships(org_id, role_id);
create index invitations_role_idx      on erp.invitations(org_id, role_id);
create index password_resets_user_idx  on erp.password_resets(user_id);
create index item_components_comp_idx  on erp.item_components(org_id, component_id);
create index stock_balances_unit_idx   on erp.stock_balances(org_id, unit_id);
create index stock_movements_unit_idx  on erp.stock_movements(org_id, unit_id);
create index stock_reservations_unit_idx on erp.stock_reservations(org_id, unit_id);

