-- 0052 · Asaas, só leitura (pedido do Daniel em 30/12): as cobranças e boletos (criados à mão no Asaas) entram no ERP,
-- ligam-se à conta a receber do pedido e dão baixa quando o Asaas recebe. O ERP nunca cria nem move nada no Asaas:
-- a chave tem só permissão de leitura e o ERP recusa qualquer saque pedido pela API (webhook de validação de saque).
create table erp.asaas_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  asaas_id text not null check (length(asaas_id) between 3 and 60),
  asaas_customer text,
  customer_name text,
  customer_doc text,
  value numeric(14,2) not null,
  net_value numeric(14,2),
  status text not null,
  billing_type text,
  due_date date,
  payment_date date,
  description text,
  external_reference text,
  invoice_url text,
  deleted boolean not null default false,
  fin_entry_id uuid references erp.fin_entries(id),
  link_kind text check (link_kind in ('auto', 'manual')),
  settled_by_erp boolean not null default false,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (org_id, asaas_id)
);
create unique index asaas_payments_entry on erp.asaas_payments (fin_entry_id) where fin_entry_id is not null;
alter table erp.asaas_payments enable row level security;
alter table erp.asaas_payments force row level security;
create policy tenant_all on erp.asaas_payments for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.asaas_payments to erp_app;

-- Última conferência por empresa (saldo que o Asaas informou e erro, se houve).
create table erp.asaas_sync (
  org_id uuid primary key references erp.organizations(id),
  synced_at timestamptz,
  balance numeric(14,2),
  error text check (error is null or length(error) <= 300)
);
alter table erp.asaas_sync enable row level security;
alter table erp.asaas_sync force row level security;
create policy tenant_all on erp.asaas_sync for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.asaas_sync to erp_app;
