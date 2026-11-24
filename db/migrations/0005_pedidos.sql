-- 0005 · Pedidos de venda e lotes de pré-venda.
--
-- Regras garantidas pelo banco:
--   * total = subtotal − desconto + frete, nada negativo; total do item = qtd × preço;
--   * pedido de pré-venda sempre ligado a um lote; pedido pago sempre com data de pagamento;
--   * a mesma referência externa (ex.: GP-12345 do checkout) não entra duas vezes por canal;
--   * histórico de status é só inclusão;
--   * numeração sequencial por organização sem buracos por corrida (contador com trava de linha).
-- Valores em numeric(14,2) calculados em centavos inteiros na aplicação. Nunca float.
-- Regra de estoque (na aplicação, mesma transação): pronta entrega reserva ao criar;
-- pré-venda não reserva até a separação ("pronto"); envio baixa as reservas; cancelamento libera.

create type erp.order_status as enum ('aberto', 'pago', 'em_producao', 'pronto', 'enviado', 'entregue', 'cancelado');
create type erp.order_kind as enum ('pre_venda', 'pronta_entrega');
create type erp.order_channel as enum ('site', 'manual', 'instagram', 'whatsapp', 'evento', 'outro');

create table erp.org_counters (
  org_id  uuid not null references erp.organizations(id),
  key     text not null check (key ~ '^[a-z_]+$'),
  value   bigint not null default 0 check (value >= 0),
  primary key (org_id, key)
);

create table erp.presale_lots (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  name        text not null check (length(name) between 2 and 80),
  capacity    integer not null check (capacity between 1 and 100000),   -- pedidos pagos que cabem no lote
  opens_on    date,
  closes_on   date,
  closed_at   timestamptz,                                              -- encerrado manualmente
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, name),
  check (closes_on is null or opens_on is null or closes_on >= opens_on)
);
create trigger presale_lots_touch before update on erp.presale_lots for each row execute function erp.touch_updated_at();

create table erp.orders (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references erp.organizations(id),
  number           bigint not null check (number > 0),
  kind             erp.order_kind not null,
  channel          erp.order_channel not null default 'manual',
  status           erp.order_status not null default 'aberto',
  lot_id           uuid,
  unit_id          uuid not null,                     -- de onde sai (reserva e baixa de estoque)
  customer_name    text not null check (length(customer_name) between 2 and 160),
  customer_email   citext,
  customer_phone   text,
  customer_doc     text check (customer_doc is null or customer_doc ~ '^([0-9]{11}|[0-9A-Z]{14})$'),
  shipping_address jsonb not null default '{}',
  subtotal         numeric(14,2) not null check (subtotal >= 0),
  discount         numeric(14,2) not null default 0 check (discount >= 0),
  shipping         numeric(14,2) not null default 0 check (shipping >= 0),
  total            numeric(14,2) not null check (total >= 0),
  payment_method   text,
  payment_ref      text,
  paid_at          timestamptz,
  external_ref     text,
  tracking_code    text,
  shipped_at       timestamptz,
  delivered_at     timestamptz,
  canceled_at      timestamptz,
  cancel_reason    text,
  notes            text,
  created_by       uuid references erp.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, number),
  unique (org_id, channel, external_ref),
  foreign key (org_id, lot_id) references erp.presale_lots(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id),
  check (total = subtotal - discount + shipping),
  check (kind <> 'pre_venda' or lot_id is not null),
  check (status in ('aberto', 'cancelado') or paid_at is not null),
  check (status <> 'cancelado' or canceled_at is not null)
);
create index orders_org_status on erp.orders(org_id, status, created_at desc);
create index orders_lot on erp.orders(org_id, lot_id) where lot_id is not null;
create index orders_unit_idx on erp.orders(org_id, unit_id);
create index orders_created_by_idx on erp.orders(created_by);
create trigger orders_touch before update on erp.orders for each row execute function erp.touch_updated_at();

create table erp.order_items (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  order_id    uuid not null,
  item_id     uuid not null,
  description text not null,                          -- nome no momento da venda
  qty         integer not null check (qty between 1 and 10000),
  unit_price  numeric(14,2) not null check (unit_price >= 0),
  total       numeric(14,2) not null,
  foreign key (org_id, order_id) references erp.orders(org_id, id) on delete cascade,
  foreign key (org_id, item_id) references erp.items(org_id, id),
  unique (org_id, order_id, item_id),
  check (total = qty * unit_price)
);
create index order_items_item_idx on erp.order_items(org_id, item_id);

create table erp.order_events (
  id            bigint generated always as identity primary key,
  org_id        uuid not null,
  order_id      uuid not null,
  from_status   erp.order_status,
  to_status     erp.order_status not null,
  note          text,
  actor_user_id uuid references erp.users(id),
  at            timestamptz not null default now(),
  foreign key (org_id, order_id) references erp.orders(org_id, id)
);
create index order_events_order on erp.order_events(org_id, order_id, id);
create index order_events_actor_idx on erp.order_events(actor_user_id);
create trigger order_events_immutable before update or delete on erp.order_events
  for each row execute function erp.audit_immutable();

-- -------------------------------------------------------------- RLS
alter table erp.org_counters  enable row level security;
alter table erp.org_counters  force  row level security;
alter table erp.presale_lots  enable row level security;
alter table erp.presale_lots  force  row level security;
alter table erp.orders        enable row level security;
alter table erp.orders        force  row level security;
alter table erp.order_items   enable row level security;
alter table erp.order_items   force  row level security;
alter table erp.order_events  enable row level security;
alter table erp.order_events  force  row level security;

create policy tenant_all on erp.org_counters for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.presale_lots for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.orders for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.order_items for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.order_events for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());

grant select, insert, update on erp.org_counters, erp.presale_lots, erp.orders to erp_app;
grant select, insert, update, delete on erp.order_items to erp_app;
grant select, insert on erp.order_events to erp_app;
grant usage on all sequences in schema erp to erp_app;

