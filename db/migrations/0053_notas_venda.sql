-- 0053 · Notas fiscais de venda importadas do Base (XML), pedido do Daniel em 30/12. O Base exporta um zip com os XML
-- autorizados; o ERP lê cada nota, liga ao pedido (mesmo CPF/CNPJ e mesmo valor) e anota número e data da nota no pedido.
-- O XML fica guardado (é o documento fiscal; útil para o contador). Nota nunca é apagada: cancelada fica marcada.
create table erp.sales_invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  access_key char(44) not null check (access_key ~ '^[0-9]{44}$'),
  number integer not null,
  series text,
  issued_on date not null,
  dest_doc text,
  dest_name text,
  total numeric(14,2) not null,
  canceled boolean not null default false,
  order_id uuid references erp.orders(id),
  link_kind text check (link_kind in ('auto', 'manual')),
  xml text not null check (length(xml) <= 300000),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (org_id, access_key)
);
create index sales_invoices_order on erp.sales_invoices (order_id) where order_id is not null;
alter table erp.sales_invoices enable row level security;
alter table erp.sales_invoices force row level security;
create policy tenant_all on erp.sales_invoices for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.sales_invoices to erp_app;
