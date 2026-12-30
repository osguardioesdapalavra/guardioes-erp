-- 0051 · Montar caixas (Regra da caixa de 15, pedido do Daniel em 30/12).
-- Cada montagem guarda o intervalo de caixas (contagem global e contínua), para qual pedido foi e o que foi em cada caixa.
create table erp.box_assemblies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  first_no int not null check (first_no >= 1),
  box_count int not null check (box_count between 1 and 1000),
  order_id uuid references erp.orders(id),
  customer_name text,
  plan jsonb not null,
  notes text check (notes is null or length(notes) <= 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  canceled_at timestamptz
);
create unique index box_assemblies_first on erp.box_assemblies (org_id, first_no) where canceled_at is null;
alter table erp.box_assemblies enable row level security;
alter table erp.box_assemblies force row level security;
create policy tenant_all on erp.box_assemblies for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.box_assemblies to erp_app;
