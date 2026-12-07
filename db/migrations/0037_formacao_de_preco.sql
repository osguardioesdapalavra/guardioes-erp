-- 0037 · Formação de preço (07/12): cenários de simulação.
--
-- Pedido do Daniel: uma "planilha" para simular preço por canal (custos digitados + % automáticos).
--   * Um cenário guarda os números da simulação (custos, %, taxas dos canais, preços por oferta) em jsonb.
--   * Simular NUNCA muda dados reais (estoque, preços do catálogo, financeiro).
--   * is_main marca o cenário que abre por padrão (no máximo um por organização). Excluir = arquivar.
-- Volta: drop table erp.pricing_scenarios.

create table erp.pricing_scenarios (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  name        text not null check (length(name) between 1 and 80),
  data        jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 200000),
  is_main     boolean not null default false,
  created_by  uuid references erp.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz
);
create unique index pricing_scenarios_main on erp.pricing_scenarios(org_id) where is_main and archived_at is null;
create unique index pricing_scenarios_name on erp.pricing_scenarios(org_id, lower(name)) where archived_at is null;
create trigger pricing_scenarios_touch before update on erp.pricing_scenarios for each row execute function erp.touch_updated_at();

alter table erp.pricing_scenarios enable row level security;
alter table erp.pricing_scenarios force row level security;
create policy tenant_all on erp.pricing_scenarios for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.pricing_scenarios to erp_app;
