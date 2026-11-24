-- 0011 · Financeiro (contas, a receber, a pagar) e consignado (pontos de venda, remessa, acerto).
--
-- Regras (pedido do Daniel em 18/11; docs/DECISIONS/0007-financeiro.md):
--   * todo pedido gera um lançamento A RECEBER (pago ou não); compra lançada gera A PAGAR;
--   * "liquidar" = o dinheiro entrou/saiu numa conta, na data real; a diferença para o bruto é tarifa (fee);
--   * venda entregue sem pagamento ("a prazo") é permitida: precisa de data de vencimento (payment_due_on);
--   * consignado: o estoque fica numa unidade do tipo "consignacao" (uma por ponto) — continua sendo seu;
--     no acerto, o vendido = (o que estava lá − contado − devolvido) vira pedido e a receber com o prazo do ponto;
--   * preço por ponto é negociado (a tabela de atacado só sugere). Acerto e prazo também são por ponto.
-- Volta: dropar as tabelas novas, a coluna payment_due_on e restaurar orders_check2.

alter type erp.unit_kind add value if not exists 'consignacao';

-- ------------------------------------------------------------ pedido a prazo
alter table erp.orders add column payment_due_on date;
alter table erp.orders drop constraint orders_check2;
alter table erp.orders add constraint orders_paid_or_due check
  (status in ('aberto', 'cancelado') or paid_at is not null or payment_due_on is not null);
comment on column erp.orders.payment_due_on is 'venda entregue com pagamento depois: vencimento do a receber';

-- ------------------------------------------------------------ contas (onde o dinheiro está)
create table erp.fin_accounts (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references erp.organizations(id),
  name             text not null check (length(name) between 2 and 60),
  kind             text not null default 'banco' check (kind in ('banco', 'carteira', 'dinheiro', 'marketplace')),
  opening_balance  numeric(14,2) not null default 0,
  opening_on       date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  archived_at      timestamptz,
  unique (org_id, id)
);
create unique index fin_accounts_name_unique on erp.fin_accounts(org_id, lower(name)) where archived_at is null;
create trigger fin_accounts_touch before update on erp.fin_accounts for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ pontos de venda (consignado)
create table erp.consignment_points (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references erp.organizations(id),
  name           text not null check (length(name) between 2 and 120),
  contact_name   text,
  phone          text,
  email          citext,
  doc            text check (doc is null or doc ~ '^([0-9]{11}|[0-9A-Z]{14})$'),
  city           text,
  uf             char(2),
  address        text,
  unit_id        uuid not null,                     -- estoque que está no ponto (unidade tipo consignacao)
  unit_price     numeric(14,2) not null check (unit_price >= 0),   -- preço negociado por pacote
  suggested_price numeric(14,2) check (suggested_price is null or suggested_price >= 0),   -- preço sugerido ao consumidor
  settle_rule    text not null default 'mensal' check (settle_rule in ('mensal', 'visita', 'quinzenal', 'outro')),
  payment_days   integer not null default 0 check (payment_days between 0 and 180),
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  archived_at    timestamptz,
  unique (org_id, id),
  unique (org_id, unit_id),
  foreign key (org_id, unit_id) references erp.units(org_id, id)
);
create unique index consignment_points_name_unique on erp.consignment_points(org_id, lower(name)) where archived_at is null;
create trigger consignment_points_touch before update on erp.consignment_points for each row execute function erp.touch_updated_at();

create table erp.consignment_settlements (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references erp.organizations(id),
  point_id     uuid not null,
  settled_on   date not null,
  order_id     uuid,                                 -- a venda gerada (null se não vendeu nada)
  total        numeric(14,2) not null default 0 check (total >= 0),
  notes        text,
  created_by   uuid references erp.users(id),
  created_at   timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, point_id) references erp.consignment_points(org_id, id),
  foreign key (org_id, order_id) references erp.orders(org_id, id)
);
create index consignment_settlements_point_idx on erp.consignment_settlements(org_id, point_id, settled_on desc);
create index consignment_settlements_order_idx on erp.consignment_settlements(org_id, order_id);
create index consignment_settlements_created_by_idx on erp.consignment_settlements(created_by);

create table erp.consignment_settlement_lines (
  org_id         uuid not null,
  settlement_id  uuid not null,
  item_id        uuid not null,
  before_qty     numeric(14,3) not null check (before_qty >= 0),    -- estava no ponto
  counted_qty    numeric(14,3) not null check (counted_qty >= 0),   -- contado na visita (antes de devolver/repor)
  returned_qty   numeric(14,3) not null default 0 check (returned_qty >= 0),
  sold_qty       numeric(14,3) not null check (sold_qty >= 0),
  restock_qty    numeric(14,3) not null default 0 check (restock_qty >= 0),
  unit_price     numeric(14,2) not null check (unit_price >= 0),
  total          numeric(14,2) not null check (total >= 0),
  primary key (org_id, settlement_id, item_id),
  foreign key (org_id, settlement_id) references erp.consignment_settlements(org_id, id) on delete cascade,
  foreign key (org_id, item_id) references erp.items(org_id, id),
  check (sold_qty = before_qty - counted_qty),
  check (returned_qty <= counted_qty)
);
create index consignment_settlement_lines_item_idx on erp.consignment_settlement_lines(org_id, item_id);

-- ------------------------------------------------------------ lançamentos (a receber / a pagar)
create type erp.fin_direction as enum ('receber', 'pagar');
create type erp.fin_status as enum ('aberto', 'liquidado', 'cancelado');

create table erp.fin_entries (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references erp.organizations(id),
  direction       erp.fin_direction not null,
  status          erp.fin_status not null default 'aberto',
  description     text not null check (length(description) between 2 and 200),
  category        text not null check (length(category) between 2 and 60),
  counterparty    text check (counterparty is null or length(counterparty) <= 160),
  amount          numeric(14,2) not null check (amount > 0),                 -- valor bruto
  fee             numeric(14,2) not null default 0 check (fee >= 0),       -- tarifa descontada na liquidação
  due_on          date not null,
  settled_on      date,
  account_id      uuid,
  order_id        uuid,
  purchase_id     uuid,
  notes           text,
  created_by      uuid references erp.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  canceled_at     timestamptz,
  unique (org_id, id),
  foreign key (org_id, account_id) references erp.fin_accounts(org_id, id),
  foreign key (org_id, order_id) references erp.orders(org_id, id),
  foreign key (org_id, purchase_id) references erp.purchases(org_id, id),
  check (fee <= amount),
  check (status <> 'liquidado' or (settled_on is not null and account_id is not null)),
  check (status <> 'cancelado' or canceled_at is not null)
);
-- um a receber por pedido e um a pagar por compra (fora os cancelados)
create unique index fin_entries_order_unique on erp.fin_entries(org_id, order_id) where order_id is not null and status <> 'cancelado';
create unique index fin_entries_purchase_unique on erp.fin_entries(org_id, purchase_id) where purchase_id is not null and status <> 'cancelado';
create index fin_entries_open_idx on erp.fin_entries(org_id, direction, status, due_on);
create index fin_entries_account_idx on erp.fin_entries(org_id, account_id, settled_on);
create index fin_entries_created_by_idx on erp.fin_entries(created_by);
create trigger fin_entries_touch before update on erp.fin_entries for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ RLS
alter table erp.fin_accounts                  enable row level security; alter table erp.fin_accounts                  force row level security;
alter table erp.fin_entries                   enable row level security; alter table erp.fin_entries                   force row level security;
alter table erp.consignment_points            enable row level security; alter table erp.consignment_points            force row level security;
alter table erp.consignment_settlements       enable row level security; alter table erp.consignment_settlements       force row level security;
alter table erp.consignment_settlement_lines  enable row level security; alter table erp.consignment_settlement_lines  force row level security;
create policy tenant_all on erp.fin_accounts                 for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.fin_entries                  for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.consignment_points           for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.consignment_settlements      for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.consignment_settlement_lines for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.fin_accounts, erp.fin_entries, erp.consignment_points, erp.consignment_settlements to erp_app;
grant select, insert on erp.consignment_settlement_lines to erp_app;

