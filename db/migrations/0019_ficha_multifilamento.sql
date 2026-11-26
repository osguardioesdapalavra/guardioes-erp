-- 0019 · Ficha técnica com vários filamentos (pedido do Daniel em 25/11: "a ficha técnica precisa salvar todos;
-- na hora de mandar produzir eu preciso saber qual filamento usar").
--
-- Cada cor da bandeja (AMS) é uma linha: o filamento, as gramas da bandeja inteira e, opcional, a cor/parte ("marrom · cabelo e base").
-- Em print_profiles continuam: filament_item_id = o que mais pesa (principal) e tray_grams = soma (compatível com o que já existe).
-- Volta: drop table erp.print_profile_filaments (as fichas continuam com o filamento principal).

create table erp.print_profile_filaments (
  org_id            uuid not null,
  item_id           uuid not null,
  filament_item_id  uuid not null,
  slot              smallint not null check (slot between 1 and 16),
  grams             numeric(14,3) not null check (grams > 0),
  color             text check (color is null or length(color) between 1 and 60),
  -- opção B: o filamento que pode substituir esta cor se faltar o principal (pedido do Daniel em 25/11)
  alt_filament_item_id uuid check (alt_filament_item_id is null or alt_filament_item_id <> filament_item_id),
  primary key (org_id, item_id, filament_item_id),
  unique (org_id, item_id, slot),
  foreign key (org_id, item_id) references erp.print_profiles(org_id, item_id) on delete cascade,
  foreign key (org_id, filament_item_id) references erp.items(org_id, id),
  foreign key (org_id, alt_filament_item_id) references erp.items(org_id, id)
);
create index print_profile_filaments_fil_idx on erp.print_profile_filaments(org_id, filament_item_id);

alter table erp.print_profile_filaments enable row level security;
alter table erp.print_profile_filaments force row level security;
create policy tenant_all on erp.print_profile_filaments for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update, delete on erp.print_profile_filaments to erp_app;

-- fichas que já existem: uma linha com o filamento padrão e as gramas da bandeja
insert into erp.print_profile_filaments (org_id, item_id, filament_item_id, slot, grams)
select org_id, item_id, filament_item_id, 1, tray_grams from erp.print_profiles where filament_item_id is not null and tray_grams > 0;

-- ---------------------------------------------------------------- Ordem de produção (OP)
-- O PCP emite a OP (peça, bandejas, impressora); o operador recebe a folha com o que carregar na máquina
-- e aponta cada bandeja dentro da OP. A OP guarda a ficha do momento da emissão (snapshot): mudar a ficha depois não muda a ordem já emitida.
create table erp.production_orders (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references erp.organizations(id),
  number          integer not null check (number > 0),
  item_id         uuid not null,
  printer_id      uuid references erp.printers(id),
  trays           integer not null check (trays between 1 and 500),
  units_per_tray  integer not null check (units_per_tray > 0),
  qty_planned     integer not null check (qty_planned > 0),
  due_on          date,
  status          text not null default 'aberta' check (status in ('aberta', 'em_producao', 'concluida', 'cancelada')),
  snapshot        jsonb not null default '{}'::jsonb,
  notes           text check (notes is null or length(notes) <= 500),
  created_by      uuid references erp.users(id),
  created_at      timestamptz not null default now(),
  closed_at       timestamptz,
  unique (org_id, number),
  unique (org_id, id),
  foreign key (org_id, item_id) references erp.items(org_id, id)
);
create index production_orders_open_idx on erp.production_orders(org_id, status) where status in ('aberta', 'em_producao');
alter table erp.production_orders enable row level security;
alter table erp.production_orders force row level security;
create policy tenant_all on erp.production_orders for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.production_orders to erp_app;

alter table erp.print_jobs add column production_order_id uuid;
alter table erp.print_jobs add constraint print_jobs_production_order_fk foreign key (org_id, production_order_id) references erp.production_orders(org_id, id);
create index print_jobs_production_order_idx on erp.print_jobs(org_id, production_order_id) where production_order_id is not null;
