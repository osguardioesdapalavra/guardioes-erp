-- 0025 · Etiquetas de envio pelo Melhor Envio.
--   shipping_settings: remetente (dados que vão na etiqueta) e embalagens de envio por quantidade de pacotes.
--   shipments: uma etiqueta comprada por pedido (canceladas ficam no histórico).
-- Volta: drop table erp.shipments; alter table erp.shipping_settings drop column sender, drop column boxes.

alter table erp.shipping_settings add column sender jsonb not null default '{}';
alter table erp.shipping_settings add column boxes jsonb not null default '[]';

create table erp.shipments (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references erp.organizations(id),
  order_id       uuid not null,
  provider       text not null default 'melhorenvio' check (provider in ('melhorenvio')),
  external_id    text not null check (length(external_id) between 1 and 80),
  protocol       text check (protocol is null or length(protocol) <= 80),
  service_id     integer not null,
  carrier        text not null check (length(carrier) between 1 and 60),
  service        text not null check (length(service) between 1 and 60),
  price          numeric(12,2) not null check (price >= 0),
  delivery_days  smallint,
  package        jsonb not null,
  status         text not null default 'gerada' check (status in ('gerada', 'cancelada')),
  tracking       text check (tracking is null or length(tracking) <= 60),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  canceled_at    timestamptz,
  cancel_reason  text check (cancel_reason is null or length(cancel_reason) <= 200),
  unique (org_id, external_id),
  foreign key (org_id, order_id) references erp.orders(org_id, id)
);
create index shipments_order_idx on erp.shipments(org_id, order_id);
create unique index shipments_one_active_uq on erp.shipments(org_id, order_id) where status = 'gerada';

alter table erp.shipments enable row level security;
alter table erp.shipments force row level security;
create policy tenant_all on erp.shipments for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.shipments to erp_app;
