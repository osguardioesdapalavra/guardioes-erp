-- 0003 · Catálogo (itens e composição) e estoque (saldos, movimentos, reservas).
--
-- Regras garantidas pelo banco, não só pela aplicação:
--   * saldo físico e reservado nunca negativos, e reservado nunca maior que o físico
--     (CHECK em stock_balances): duas vendas simultâneas não consomem a mesma unidade;
--   * movimentos de estoque são só inclusão (gatilho), toda correção é um novo movimento;
--   * itens, unidades e composições sempre da mesma organização (FKs compostas + RLS).
-- Quantidades em numeric(14,3) com unidade explícita no item (g, un…). Nunca float.

-- unidades precisam da chave composta para as FKs de estoque (isolamento por organização)
alter table erp.units add constraint units_org_id_key unique (org_id, id);

create type erp.item_kind as enum ('produto', 'kit', 'materia_prima', 'embalagem', 'componente');
create type erp.stock_unit as enum ('un', 'g', 'kg', 'm', 'ml');

create table erp.items (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references erp.organizations(id),
  sku          text not null check (sku ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),
  name         text not null check (length(name) between 2 and 160),
  description  text,
  kind         erp.item_kind not null,
  unit         erp.stock_unit not null default 'un',
  category     text,
  brand        text,
  attributes   jsonb not null default '{}',          -- cor, material, raridade, coleção, número…
  sellable     boolean not null default false,
  stock_tracked boolean not null default true,       -- kit não tem saldo próprio
  price        numeric(14,2) check (price is null or price >= 0),
  cost_ref     numeric(14,4) check (cost_ref is null or cost_ref >= 0),  -- custo de referência por unidade (ex.: R$/g)
  min_stock    numeric(14,3) check (min_stock is null or min_stock >= 0),
  ncm          char(8) check (ncm is null or ncm ~ '^[0-9]{8}$'),
  gtin         text check (gtin is null or gtin ~ '^[0-9]{8,14}$'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  archived_at  timestamptz,
  unique (org_id, sku),
  unique (org_id, id),
  check (kind <> 'kit' or stock_tracked = false)
);
create index items_org_kind on erp.items(org_id, kind) where archived_at is null;
create trigger items_touch before update on erp.items for each row execute function erp.touch_updated_at();

-- Composição: o que um kit contém (ou o que vai dentro de um pacote).
create table erp.item_components (
  org_id        uuid not null,
  parent_id     uuid not null,
  component_id  uuid not null,
  qty           numeric(14,3) not null check (qty > 0),
  primary key (org_id, parent_id, component_id),
  foreign key (org_id, parent_id) references erp.items(org_id, id),
  foreign key (org_id, component_id) references erp.items(org_id, id),
  check (parent_id <> component_id)
);

-- Saldo por item e unidade (depósito, fábrica…). Só muda junto com um movimento.
create table erp.stock_balances (
  org_id      uuid not null,
  item_id     uuid not null,
  unit_id     uuid not null,
  on_hand     numeric(14,3) not null default 0,
  reserved    numeric(14,3) not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (org_id, item_id, unit_id),
  foreign key (org_id, item_id) references erp.items(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id),
  constraint saldo_nao_negativo check (on_hand >= 0),
  constraint reserva_valida check (reserved >= 0 and reserved <= on_hand)
);

create type erp.movement_kind as enum
  ('entrada', 'saida', 'ajuste', 'transferencia', 'inventario', 'consumo_reserva');

create table erp.stock_movements (
  id           bigint generated always as identity primary key,
  org_id       uuid not null,
  item_id      uuid not null,
  unit_id      uuid not null,
  kind         erp.movement_kind not null,
  qty          numeric(14,3) not null check (qty <> 0),      -- positivo entra, negativo sai
  balance_after numeric(14,3) not null,                      -- saldo físico logo depois (rastreabilidade)
  unit_cost    numeric(14,4) check (unit_cost is null or unit_cost >= 0),
  reason       text not null check (length(reason) between 3 and 300),
  ref_type     text,                                        -- origem: compra, pedido, ordem de produção…
  ref_id       text,
  transfer_id  uuid,                                        -- liga a saída e a entrada de uma transferência
  actor_user_id uuid references erp.users(id),
  at           timestamptz not null default now(),
  foreign key (org_id, item_id) references erp.items(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id)
);
create index stock_mov_item on erp.stock_movements(org_id, item_id, at desc);
create trigger stock_mov_immutable before update or delete on erp.stock_movements
  for each row execute function erp.audit_immutable();

create type erp.reservation_status as enum ('ativa', 'consumida', 'liberada');

create table erp.stock_reservations (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  item_id     uuid not null,
  unit_id     uuid not null,
  qty         numeric(14,3) not null check (qty > 0),
  status      erp.reservation_status not null default 'ativa',
  ref_type    text not null,
  ref_id      text not null,
  created_by  uuid references erp.users(id),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  foreign key (org_id, item_id) references erp.items(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id)
);
create index stock_res_ref on erp.stock_reservations(org_id, ref_type, ref_id);
-- uma reserva ativa por item/unidade/origem: repetir a mesma reserva não duplica
create unique index stock_res_unica on erp.stock_reservations(org_id, item_id, unit_id, ref_type, ref_id)
  where status = 'ativa';

-- -------------------------------------------------------------- RLS
alter table erp.items              enable row level security;
alter table erp.items              force  row level security;
alter table erp.item_components    enable row level security;
alter table erp.item_components    force  row level security;
alter table erp.stock_balances     enable row level security;
alter table erp.stock_balances     force  row level security;
alter table erp.stock_movements    enable row level security;
alter table erp.stock_movements    force  row level security;
alter table erp.stock_reservations enable row level security;
alter table erp.stock_reservations force  row level security;

create policy tenant_all on erp.items for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.item_components for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.stock_balances for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.stock_movements for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.stock_reservations for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());

grant select, insert, update on erp.items, erp.stock_balances, erp.stock_reservations to erp_app;
grant select, insert, delete on erp.item_components to erp_app;
grant select, insert on erp.stock_movements to erp_app;
grant usage on all sequences in schema erp to erp_app;

