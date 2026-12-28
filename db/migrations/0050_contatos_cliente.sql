-- 0050 · Contatos com o cliente (pedido do Daniel em 28/12): ligação, WhatsApp ou visita, com anotação e
-- data do próximo contato. Nasce para acompanhar os pontos de consignado (saber como está, quando visitar),
-- mas vale para qualquer cliente.
create table erp.customer_contacts (
  id bigint generated always as identity primary key,
  org_id uuid not null references erp.organizations(id),
  customer_id uuid not null references erp.customers(id),
  kind text not null check (kind in ('ligacao', 'whatsapp', 'visita', 'outro')),
  contacted_on date not null,
  note text check (note is null or length(note) <= 1000),
  next_on date,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create index customer_contacts_customer on erp.customer_contacts (org_id, customer_id, contacted_on desc);
alter table erp.customer_contacts enable row level security;
alter table erp.customer_contacts force row level security;
create policy tenant_all on erp.customer_contacts for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert on erp.customer_contacts to erp_app;
