-- ERP como painel único dos pedidos do site (09/12/2026).
-- 1) Fila ERP → site: o que mudou aqui (enviado, desfazer envio, nota, arquivar) e precisa ir para o /pedidos do site.
--    Gravada na mesma transação da mudança; enviada logo depois e, se falhar, de novo a cada 5 minutos.
create table erp.site_outbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  external_ref text not null check (external_ref ~ '^[A-Za-z0-9-]{3,40}$'),
  order_id uuid references erp.orders(id),
  action text not null check (action in ('enviado', 'reabrir', 'nota', 'arquivar', 'desarquivar')),
  payload jsonb not null default '{}',
  status text not null default 'pendente' check (status in ('pendente', 'enviado', 'substituido')),
  attempts int not null default 0,
  last_error text,
  next_try_at timestamptz not null default now(),
  created_by uuid references erp.users(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index site_outbox_pending on erp.site_outbox(org_id, next_try_at) where status = 'pendente';
create index site_outbox_ref on erp.site_outbox(org_id, external_ref, created_at desc);

-- 2) Número da plaquinha do Lote Fundador (plaquinhaDe do site).
alter table erp.orders add column plate_no int check (plate_no is null or plate_no between 1 and 100000);

-- 3) Recuperar vendas: arquivar (teste, abandonado que não interessa).
alter table erp.site_checkouts add column archived_at timestamptz;

-- 4) Bolinha de novidades por lista (Pedidos…), por pessoa, igual em todos os aparelhos.
create table erp.list_seen (
  org_id uuid not null references erp.organizations(id),
  user_id uuid not null references erp.users(id),
  list text not null check (list ~ '^[a-z_]{3,30}$'),
  seen_at timestamptz not null default now(),
  primary key (org_id, user_id, list)
);

-- 5) Conferência diária site × ERP (histórico).
create table erp.site_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  checked_at timestamptz not null default now(),
  ok boolean not null,
  data jsonb not null
);
create index site_checks_recent on erp.site_checks(org_id, checked_at desc);

do $$
declare t text;
begin
  foreach t in array array['site_outbox', 'list_seen', 'site_checks'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy tenant_all on erp.%I for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id())', t);
    execute format('grant select, insert, update on erp.%I to erp_app', t);
  end loop;
end $$;
