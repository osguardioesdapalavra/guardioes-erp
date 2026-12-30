-- 0055 · Extrato do Asaas (só leitura), pedido do Daniel em 30/12: as tarifas que o Asaas cobra fora das cobranças
-- (emissão de nota no Base, notificações etc.) entram sozinhas como despesa na conta Asaas, conferidas linha a linha no
-- extrato, sem supor valor. A tarifa de uma cobrança já ligada não entra de novo (ela já sai no líquido da baixa).
create table erp.asaas_transactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  asaas_id text not null check (length(asaas_id) between 3 and 80),
  happened_on date not null,
  type text not null,
  value numeric(14,2) not null,
  description text,
  payment_ref text,
  handling text not null check (handling in ('tarifa', 'cobranca', 'conferir')),
  fin_entry_id uuid references erp.fin_entries(id),
  created_at timestamptz not null default now(),
  unique (org_id, asaas_id)
);
alter table erp.asaas_transactions enable row level security;
alter table erp.asaas_transactions force row level security;
create policy tenant_all on erp.asaas_transactions for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.asaas_transactions to erp_app;
