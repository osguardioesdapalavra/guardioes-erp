-- 0016 · Vários filamentos na mesma bandeja (pedido do Daniel em 18/11: "numa impressão posso usar mais de um filamento").
--
-- Cada filamento usado vira uma linha com as suas gramas e o seu custo médio no momento; cada um sai do seu estoque.
-- Em print_jobs continuam: filament_item_id = o filamento que mais pesou (principal), grams = total,
-- filament_cost = soma, filament_unit_cost = custo médio ponderado por grama (para relatórios antigos).
-- Volta: drop table erp.print_job_filaments (as bandejas com 1 filamento continuam completas em print_jobs).

alter table erp.print_jobs add constraint print_jobs_org_id_id_key unique (org_id, id);

create table erp.print_job_filaments (
  org_id            uuid not null,
  job_id            uuid not null,
  filament_item_id  uuid not null,
  grams             numeric(14,3) not null check (grams > 0),
  unit_cost         numeric(14,6) not null check (unit_cost >= 0),
  cost              numeric(14,2) not null check (cost >= 0),
  primary key (org_id, job_id, filament_item_id),
  foreign key (org_id, job_id) references erp.print_jobs(org_id, id),
  foreign key (org_id, filament_item_id) references erp.items(org_id, id)
);
create index print_job_filaments_item_idx on erp.print_job_filaments(org_id, filament_item_id);

alter table erp.print_job_filaments enable row level security;
alter table erp.print_job_filaments force row level security;
create policy tenant_all on erp.print_job_filaments for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert on erp.print_job_filaments to erp_app;

-- bandejas já lançadas: uma linha com o filamento único
insert into erp.print_job_filaments (org_id, job_id, filament_item_id, grams, unit_cost, cost)
select org_id, id, filament_item_id, grams, filament_unit_cost, filament_cost from erp.print_jobs where grams > 0;

