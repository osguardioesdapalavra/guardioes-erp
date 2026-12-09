-- Recuperar vendas (09/12/2026): pedidos do site iniciados e não pagos, numa lista separada dos pedidos.
-- Nada aqui entra em faturamento, DRE, metas, estoque, contas, comissões ou clientes: os pedidos pagos continuam
-- sendo importados para erp.orders exatamente como antes. Uma linha por GP-XXXXX (pago ou não), atualizada a cada importação.
create table erp.site_checkouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  external_ref text not null check (external_ref ~ '^[A-Za-z0-9-]{3,40}$'),
  kit text not null,
  kit_name text,
  amount numeric(14,2) not null default 0,
  coupon_code text,
  customer_name text,
  email citext,
  phone text,
  doc text,
  address jsonb,
  group_key text,
  mp_status text,
  site_status text,
  pay_state text not null check (pay_state in ('aguardando', 'abandonado', 'recusado', 'pago', 'recuperado', 'cancelado', 'substituido')),
  replaced_by text,
  created_on_site timestamptz not null,
  paid_at timestamptz,
  order_id uuid references erp.orders(id),
  contacted_at timestamptz,
  contacted_by uuid references erp.users(id),
  contact_result text check (contact_result is null or contact_result in ('vai_pagar', 'desistiu', 'sem_resposta')),
  contact_note text check (contact_note is null or length(contact_note) <= 500),
  whats_at timestamptz,
  anonymized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, external_ref)
);
create index site_checkouts_list on erp.site_checkouts(org_id, pay_state, created_on_site desc);
create index site_checkouts_group on erp.site_checkouts(org_id, group_key);
create trigger site_checkouts_touch before update on erp.site_checkouts for each row execute function erp.touch_updated_at();

-- Textos editáveis (base para as "Mensagens ao cliente"): uma linha por modelo.
create table erp.message_templates (
  org_id uuid not null references erp.organizations(id),
  key text not null check (key ~ '^[a-z0-9_.]{3,60}$'),
  body text not null check (length(body) between 1 and 2000),
  updated_by uuid references erp.users(id),
  updated_at timestamptz not null default now(),
  primary key (org_id, key)
);

-- Quando cada pessoa abriu "Recuperar vendas" pela última vez (bolinha de novidades no menu).
create table erp.recovery_seen (
  org_id uuid not null references erp.organizations(id),
  user_id uuid not null references erp.users(id),
  seen_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

do $$
declare t text;
begin
  foreach t in array array['site_checkouts', 'message_templates', 'recovery_seen'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy tenant_all on erp.%I for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id())', t);
    execute format('grant select, insert, update on erp.%I to erp_app', t);
  end loop;
end $$;
