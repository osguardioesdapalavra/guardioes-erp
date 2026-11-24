-- 0007 · Produção: impressoras com custo por hora, ficha técnica de bandeja, apontamento de impressão e de embalagem.
--
-- Regras (pedidas pelo Daniel em 17/11; docs/DECISIONS/0006-custo-de-producao.md):
--   * a falha entra de um jeito só: o custo da bandeja é dividido pelas peças BOAS; não existe linha de falha em reais;
--   * a amortização da impressora entra só no custo por hora (preço ÷ vida útil em horas), nunca de novo como despesa fixa;
--   * custo por hora = amortização + energia (watts ÷ 1000 × preço do kWh) + manutenção por hora;
--   * filamento sai do estoque pelo custo médio do momento; as peças boas entram no estoque com o custo da bandeja;
--   * embalagem consome o que a composição do pacote pede (sachê, ficha) e os Guardiões escolhidos, pelo custo médio,
--     mais a mão de obra opcional (minutos × custo da hora); o pacote entra com esse custo.
--   * apontamento lançado é imutável; cancelar devolve o estoque (se o produzido ainda estiver lá) e refaz o médio.
-- Volta: dropar as tabelas novas.

-- ------------------------------------------------------------ parâmetros da fábrica (1 linha por organização)
create table erp.production_params (
  org_id            uuid primary key references erp.organizations(id),
  energy_kwh_price  numeric(18,6) not null default 0 check (energy_kwh_price >= 0),   -- R$ por kWh
  labor_hour_cost   numeric(14,2) not null default 0 check (labor_hour_cost >= 0),    -- R$ por hora de mão de obra (0 = não conta)
  updated_at        timestamptz not null default now()
);

-- ------------------------------------------------------------ impressoras
create table erp.printers (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references erp.organizations(id),
  unit_id               uuid not null,
  name                  text not null check (length(name) between 1 and 60),
  model                 text check (model is null or length(model) <= 60),
  purchase_price        numeric(14,2) not null default 0 check (purchase_price >= 0),
  life_hours            integer not null check (life_hours > 0),
  power_watts           integer not null default 0 check (power_watts >= 0),
  maintenance_per_hour  numeric(18,6) not null default 0 check (maintenance_per_hour >= 0),
  notes                 text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  archived_at           timestamptz,
  unique (org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id)
);
create unique index printers_name_unique on erp.printers(org_id, lower(name)) where archived_at is null;
create index printers_unit_idx on erp.printers(org_id, unit_id);
create trigger printers_touch before update on erp.printers for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ ficha técnica (bandeja padrão de um item impresso)
create table erp.print_profiles (
  org_id            uuid not null,
  item_id           uuid not null,                 -- o que sai da impressora (ex.: ORI-11-ESTER)
  filament_item_id  uuid,                          -- filamento padrão (item em gramas)
  printer_id        uuid,                          -- impressora padrão
  units_per_tray    integer not null check (units_per_tray > 0),
  tray_grams        numeric(14,3) not null check (tray_grams > 0),
  tray_hours        numeric(10,3) not null check (tray_hours > 0),
  usual_good        integer check (usual_good is null or usual_good > 0),   -- quantas costumam sair boas (estimativa)
  notes             text,
  updated_at        timestamptz not null default now(),
  primary key (org_id, item_id),
  foreign key (org_id, item_id) references erp.items(org_id, id),
  foreign key (org_id, filament_item_id) references erp.items(org_id, id),
  foreign key (org_id, printer_id) references erp.printers(org_id, id),
  check (usual_good is null or usual_good <= units_per_tray)
);
create index print_profiles_filament_idx on erp.print_profiles(org_id, filament_item_id);
create index print_profiles_printer_idx on erp.print_profiles(org_id, printer_id);

-- ------------------------------------------------------------ apontamento de impressão (uma bandeja)
create type erp.production_status as enum ('lancado', 'cancelado');

create table erp.print_jobs (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references erp.organizations(id),
  number              bigint not null check (number > 0),
  status              erp.production_status not null default 'lancado',
  printer_id          uuid not null,
  item_id             uuid not null,
  filament_item_id    uuid not null,
  unit_id             uuid not null,
  printed_on          date not null,
  hours               numeric(10,3) not null check (hours > 0),
  grams               numeric(14,3) not null check (grams > 0),
  planned             integer not null check (planned > 0),          -- peças na bandeja
  good                integer not null check (good >= 0),            -- peças boas (entram no estoque)
  hourly_cost         numeric(18,6) not null check (hourly_cost >= 0),      -- custo/hora da impressora no dia
  filament_unit_cost  numeric(18,6) not null check (filament_unit_cost >= 0), -- custo médio do grama no dia
  filament_cost       numeric(14,2) not null check (filament_cost >= 0),
  machine_cost        numeric(14,2) not null check (machine_cost >= 0),
  total_cost          numeric(14,2) not null check (total_cost >= 0),
  unit_cost           numeric(18,6),                                  -- total ÷ boas (null se nenhuma boa)
  notes               text,
  created_by          uuid references erp.users(id),
  created_at          timestamptz not null default now(),
  canceled_at         timestamptz,
  canceled_by         uuid references erp.users(id),
  cancel_reason       text,
  unique (org_id, number),
  foreign key (org_id, printer_id) references erp.printers(org_id, id),
  foreign key (org_id, item_id) references erp.items(org_id, id),
  foreign key (org_id, filament_item_id) references erp.items(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id),
  check (good <= planned),
  check (total_cost = filament_cost + machine_cost),
  check ((good = 0) = (unit_cost is null)),
  check (status = 'lancado' or canceled_at is not null)
);
create index print_jobs_org_date on erp.print_jobs(org_id, printed_on desc);
create index print_jobs_item_idx on erp.print_jobs(org_id, item_id);
create index print_jobs_printer_idx on erp.print_jobs(org_id, printer_id);
create index print_jobs_filament_idx on erp.print_jobs(org_id, filament_item_id);
create index print_jobs_unit_idx on erp.print_jobs(org_id, unit_id);
create index print_jobs_created_by_idx on erp.print_jobs(created_by);
create index print_jobs_canceled_by_idx on erp.print_jobs(canceled_by);

-- ------------------------------------------------------------ apontamento de embalagem (montagem de pacotes)
create table erp.pack_jobs (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references erp.organizations(id),
  number          bigint not null check (number > 0),
  status          erp.production_status not null default 'lancado',
  output_item_id  uuid not null,                    -- ex.: PACOTE-ORIGEM
  unit_id         uuid not null,
  packed_on       date not null,
  qty             integer not null check (qty > 0),
  minutes         numeric(10,2) check (minutes is null or minutes >= 0),
  labor_cost      numeric(14,2) not null default 0 check (labor_cost >= 0),
  materials_cost  numeric(14,2) not null check (materials_cost >= 0),
  total_cost      numeric(14,2) not null check (total_cost >= 0),
  unit_cost       numeric(18,6) not null check (unit_cost >= 0),
  notes           text,
  created_by      uuid references erp.users(id),
  created_at      timestamptz not null default now(),
  canceled_at     timestamptz,
  canceled_by     uuid references erp.users(id),
  cancel_reason   text,
  unique (org_id, number),
  unique (org_id, id),
  foreign key (org_id, output_item_id) references erp.items(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id),
  check (total_cost = materials_cost + labor_cost),
  check (status = 'lancado' or canceled_at is not null)
);
create index pack_jobs_org_date on erp.pack_jobs(org_id, packed_on desc);
create index pack_jobs_output_idx on erp.pack_jobs(org_id, output_item_id);
create index pack_jobs_unit_idx on erp.pack_jobs(org_id, unit_id);
create index pack_jobs_created_by_idx on erp.pack_jobs(created_by);
create index pack_jobs_canceled_by_idx on erp.pack_jobs(canceled_by);

create table erp.pack_job_inputs (
  org_id       uuid not null,
  pack_job_id  uuid not null,
  item_id      uuid not null,
  qty          numeric(14,3) not null check (qty > 0),
  unit_cost    numeric(18,6) not null check (unit_cost >= 0),   -- custo médio no momento da embalagem
  total        numeric(14,2) not null check (total >= 0),
  primary key (org_id, pack_job_id, item_id),
  foreign key (org_id, pack_job_id) references erp.pack_jobs(org_id, id) on delete cascade,
  foreign key (org_id, item_id) references erp.items(org_id, id)
);
create index pack_job_inputs_item_idx on erp.pack_job_inputs(org_id, item_id);

-- ------------------------------------------------------------ RLS
alter table erp.production_params enable row level security;  alter table erp.production_params force row level security;
alter table erp.printers          enable row level security;  alter table erp.printers          force row level security;
alter table erp.print_profiles    enable row level security;  alter table erp.print_profiles    force row level security;
alter table erp.print_jobs        enable row level security;  alter table erp.print_jobs        force row level security;
alter table erp.pack_jobs         enable row level security;  alter table erp.pack_jobs         force row level security;
alter table erp.pack_job_inputs   enable row level security;  alter table erp.pack_job_inputs   force row level security;

create policy tenant_all on erp.production_params for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.printers          for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.print_profiles    for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.print_jobs        for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.pack_jobs         for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.pack_job_inputs   for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());

grant select, insert, update on erp.production_params, erp.printers, erp.print_jobs, erp.pack_jobs to erp_app;
grant select, insert, update, delete on erp.print_profiles to erp_app;
grant select, insert on erp.pack_job_inputs to erp_app;

