-- 0033 · Comercial: vendedores (internos e externos), metas configuráveis e comissão de vendedor.
--
-- Pedido do Daniel em 06/12:
--   * Vendedor é funcionário (interno ou externo). Embaixador é outro modelo e continua à parte.
--   * Metas com "olhar" configurável: o QUE mede (pacotes, faturamento, pedidos, clientes que compraram, clientes novos,
--     ticket médio) × ONDE (empresa, vendedor, canal, ponto de venda/cliente, segmento). Mensais.
--   * Venda conta na meta quando é confirmada: venda paga (data do pagamento), faturada (data da venda, mesmo a prazo),
--     consignado (no acerto, o que vendeu). Cortesia e remessa de consignação nunca contam. Cancelado sai.
--   * Mudar o valor de uma meta vale "a partir deste mês": os meses passados guardam a meta que tinham.
--   * Comissão: % no cadastro do vendedor sobre as vendas confirmadas do mês (sem frete). No dia 1 a rotina fecha o mês
--     anterior e lança no Financeiro (a pagar, vence dia 10, categoria "Comissões de vendedores").
-- Volta: drop das tabelas novas e das colunas seller_id.

create table erp.sellers (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references erp.organizations(id),
  name           text not null check (length(name) between 2 and 120),
  kind           text not null default 'interno' check (kind in ('interno', 'externo')),
  user_id        uuid references erp.users(id),            -- se ele também entra no ERP
  email          citext,
  phone          text check (phone is null or phone ~ '^[0-9]{10,13}$'),
  doc            text check (doc is null or doc ~ '^([0-9]{11}|[0-9A-Z]{14})$'),
  region         text check (region is null or length(region) <= 80),
  commission_pct numeric(5,2) not null default 0 check (commission_pct between 0 and 50),
  pix_key        text check (pix_key is null or length(pix_key) <= 120),
  notes          text check (notes is null or length(notes) <= 1000),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, id)
);
create unique index sellers_name_unique on erp.sellers(org_id, lower(name));
create trigger sellers_touch before update on erp.sellers for each row execute function erp.touch_updated_at();

alter table erp.customers add column seller_id uuid;
alter table erp.customers add constraint customers_seller_fk foreign key (org_id, seller_id) references erp.sellers(org_id, id);
alter table erp.orders add column seller_id uuid;
alter table erp.orders add constraint orders_seller_fk foreign key (org_id, seller_id) references erp.sellers(org_id, id);
create index orders_seller_idx on erp.orders(org_id, seller_id, created_at desc) where seller_id is not null;
create index customers_seller_idx on erp.customers(org_id, seller_id) where seller_id is not null;

create table erp.goals (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references erp.organizations(id),
  metric       text not null check (metric in ('pacotes', 'faturamento', 'pedidos', 'clientes_ativos', 'clientes_novos', 'ticket_medio')),
  scope        text not null default 'empresa' check (scope in ('empresa', 'vendedor', 'canal', 'cliente', 'segmento')),
  scope_ref    text check (scope_ref is null or length(scope_ref) <= 80),   -- id do vendedor/cliente, canal ou segmento
  target       numeric(14,2) not null check (target > 0),                   -- faturamento/ticket em reais; o resto em unidades
  from_month   date not null check (extract(day from from_month) = 1),
  to_month     date check (to_month is null or (extract(day from to_month) = 1 and to_month >= from_month)),
  on_dashboard boolean not null default false,
  notes        text check (notes is null or length(notes) <= 300),
  created_by   uuid references erp.users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check ((scope = 'empresa') = (scope_ref is null))
);
create index goals_month_idx on erp.goals(org_id, from_month, to_month);
create trigger goals_touch before update on erp.goals for each row execute function erp.touch_updated_at();

create table erp.seller_commissions (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  seller_id   uuid not null,
  ref_month   date not null check (extract(day from ref_month) = 1),
  orders      integer not null default 0,
  base        numeric(14,2) not null,
  pct         numeric(5,2) not null,
  amount      numeric(14,2) not null,
  status      text not null default 'fechada' check (status in ('fechada', 'cancelada')),
  created_by  uuid references erp.users(id),
  created_at  timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, seller_id) references erp.sellers(org_id, id)
);
create unique index seller_commissions_one on erp.seller_commissions(org_id, seller_id, ref_month) where status <> 'cancelada';

alter table erp.fin_entries add column seller_commission_id uuid;
alter table erp.fin_entries add constraint fin_entries_seller_commission_fk foreign key (org_id, seller_commission_id) references erp.seller_commissions(org_id, id);
create unique index fin_entries_seller_commission on erp.fin_entries(seller_commission_id) where seller_commission_id is not null and status <> 'cancelado';

alter table erp.sellers            enable row level security; alter table erp.sellers            force row level security;
alter table erp.goals              enable row level security; alter table erp.goals              force row level security;
alter table erp.seller_commissions enable row level security; alter table erp.seller_commissions force row level security;
create policy tenant_all on erp.sellers            for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.goals              for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.seller_commissions for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.sellers, erp.goals, erp.seller_commissions to erp_app;
grant delete on erp.goals to erp_app;

-- vendedor do pedido: quando não vem, herda o vendedor responsável pelo cliente (carteira)
create or replace function erp.order_seller() returns trigger language plpgsql as $$
begin
  if new.seller_id is null and new.customer_id is not null then
    select c.seller_id into new.seller_id from erp.customers c where c.id = new.customer_id;
  end if;
  return new;
end $$;
-- roda depois do gatilho que liga o cliente (ordem alfabética: orders_customer < orders_seller)
create trigger orders_seller before insert on erp.orders for each row execute function erp.order_seller();

-- índices que o Supabase apontou (chaves estrangeiras sem índice nas tabelas que crescem)
create index if not exists production_orders_item_idx on erp.production_orders(org_id, item_id);
create index if not exists production_orders_printer_idx on erp.production_orders(printer_id);
create index if not exists print_profile_filaments_profile_idx on erp.print_profile_filaments(org_id, profile_id);
create index if not exists partner_commissions_payout_idx on erp.partner_commissions(org_id, payout_id);
create index if not exists partner_adjustments_payout_idx on erp.partner_adjustments(org_id, payout_id);
create index if not exists partner_contents_payout_idx on erp.partner_contents(org_id, payout_id);
create index if not exists stock_movements_actor_idx on erp.stock_movements(actor_user_id);
create index if not exists audit_log_actor_idx on erp.audit_log(actor_user_id);
