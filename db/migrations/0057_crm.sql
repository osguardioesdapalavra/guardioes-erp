-- 0057 · CRM dentro do ERP (31/12/2026). Um banco só: o ERP é dono do que é fato (cliente, pedido, preço, estoque,
-- nota, boleto, comissão); o CRM guarda o que acontece antes e entre os pedidos: etapa do prospect, visitas
-- (com a contagem de pacotinhos no balcão, que dá o giro real) e tarefas (próxima ação).
-- O prospect é um cliente como outro qualquer, só com etapa: quando compra, deixa de ser prospect sem conversão nem cópia.
alter table erp.customers
  add column crm_stage text check (crm_stage in ('lista', 'contato', 'amostra', 'negociando', 'perdido')),
  add column crm_lost_reason text check (length(crm_lost_reason) <= 300);

-- foto da caixa no balcão vai para os anexos (mesma RLS, mesmo backup)
alter table erp.attachments drop constraint attachments_entity_type_check,
  add constraint attachments_entity_type_check check (entity_type in ('partner_payout', 'fin_entry', 'purchase', 'crm_visit'));
alter table erp.attachments drop constraint attachments_kind_check,
  add constraint attachments_kind_check check (kind in ('nf', 'rpa', 'comprovante', 'foto', 'outro'));

create table erp.crm_visits (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  customer_id uuid not null references erp.customers(id),
  user_id uuid references erp.users(id),
  seller_id uuid references erp.sellers(id),
  happened_at timestamptz not null default now(),
  channel text not null default 'visita' check (channel in ('visita', 'whatsapp', 'ligacao')),
  result text not null check (result in ('pediu', 'vai_pedir', 'sem_interesse', 'ausente', 'relacionamento')),
  packs_left integer check (packs_left between 0 and 9999),
  note text check (length(note) <= 2000),
  photo_id uuid references erp.attachments(id),
  created_at timestamptz not null default now()
);
create index crm_visits_customer_idx on erp.crm_visits (org_id, customer_id, happened_at desc);
alter table erp.crm_visits enable row level security;
alter table erp.crm_visits force row level security;
create policy tenant_all on erp.crm_visits for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert on erp.crm_visits to erp_app;

create table erp.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  customer_id uuid not null references erp.customers(id),
  title text not null check (length(title) between 2 and 200),
  due_on date not null,
  status text not null default 'aberta' check (status in ('aberta', 'feita', 'cancelada')),
  visit_id uuid references erp.crm_visits(id),
  created_by uuid references erp.users(id),
  done_by uuid references erp.users(id),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index crm_tasks_open_idx on erp.crm_tasks (org_id, status, due_on);
alter table erp.crm_tasks enable row level security;
alter table erp.crm_tasks force row level security;
create policy tenant_all on erp.crm_tasks for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.crm_tasks to erp_app;
