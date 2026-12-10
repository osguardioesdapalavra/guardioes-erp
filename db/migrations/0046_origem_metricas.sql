-- Painel Coleção Origem (10/12/2026): cache dos números que o site entrega prontos (só totais, nenhum dado pessoal).
-- Uma linha por período (7, 30, 90 dias); vale 10 minutos; se o site falhar, a tela mostra o último guardado.
create table erp.site_metrics_cache (
  org_id uuid not null references erp.organizations(id),
  key text not null check (key ~ '^[a-z0-9_.:-]{3,60}$'),
  data jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (org_id, key)
);
alter table erp.site_metrics_cache enable row level security;
alter table erp.site_metrics_cache force row level security;
create policy tenant_all on erp.site_metrics_cache for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.site_metrics_cache to erp_app;
