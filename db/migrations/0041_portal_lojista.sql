-- 0041 · Portal do Lojista (07/12): pré-cadastro de revendedores, acesso do lojista e configuração comercial do cliente.
--   * reseller_applications: o pré-cadastro feito no site (/lojista). Daniel aprova ou recusa no ERP.
--   * business_segments: tipos de negócio (lista editável).
--   * customers: portal ligado, Faturado e Consignado liberados (crédito, só o Daniel libera), pedido mínimo em pacotinhos, limite.
--   * portal_users / portal_sessions / portal_tokens: login do lojista, separado dos usuários do ERP (senha scrypt, token só como hash).
--   * items: o que aparece no portal, texto curto e preço sugerido ao consumidor.
--   * order_channel 'portal': pedido feito pelo lojista.
-- Volta: drop das tabelas novas e das colunas; o valor 'portal' do enum fica (não há como remover sem recriar o tipo).

alter type erp.order_channel add value if not exists 'portal';

create table erp.business_segments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  name text not null check (length(name) between 2 and 60),
  icon text check (icon is null or length(icon) <= 8),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index business_segments_name on erp.business_segments(org_id, lower(name));

create table erp.reseller_applications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  cnpj char(14) not null,
  legal_name text not null check (length(legal_name) between 2 and 200),
  trade_name text check (trade_name is null or length(trade_name) <= 200),
  address jsonb not null default '{}',
  cnpj_status text,
  segment text not null check (length(segment) between 2 and 80),
  stores text not null check (stores in ('1', '2-5', '6-20', '20+')),
  cities text check (cities is null or length(cities) <= 500),
  contact_name text not null check (length(contact_name) between 2 and 120),
  contact_role text check (contact_role is null or length(contact_role) <= 80),
  whatsapp text not null check (whatsapp ~ '^[0-9]{10,13}$'),
  email citext not null,
  ie text check (ie is null or length(ie) <= 30),
  ie_status text not null check (ie_status in ('contribuinte', 'isento', 'nao_contribuinte')),
  wants text[] not null default '{}',
  volume text check (volume is null or length(volume) <= 40),
  heard_from text check (heard_from is null or length(heard_from) <= 80),
  privacy_at timestamptz not null,
  marketing_opt_in boolean not null default false,
  status text not null default 'novo' check (status in ('novo', 'em_analise', 'aprovado', 'recusado')),
  decided_by uuid references erp.users(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  customer_id uuid references erp.customers(id),
  ip text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reseller_applications_open on erp.reseller_applications(org_id, cnpj) where status in ('novo', 'em_analise');
create index reseller_applications_list on erp.reseller_applications(org_id, status, created_at desc);
create trigger reseller_applications_touch before update on erp.reseller_applications for each row execute function erp.touch_updated_at();

alter table erp.customers add column portal_enabled boolean not null default false,
                          add column credit_approved boolean not null default false,
                          add column consign_approved boolean not null default false,
                          add column min_order_packs int not null default 30 check (min_order_packs between 0 and 100000),
                          add column credit_limit numeric(14,2) check (credit_limit is null or credit_limit >= 0),
                          add column portal_pdv boolean not null default false;

alter table erp.items add column portal_visible boolean not null default false,
                      add column portal_blurb text check (portal_blurb is null or length(portal_blurb) <= 300),
                      add column suggested_retail numeric(14,2) check (suggested_retail is null or suggested_retail >= 0);

create table erp.portal_users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  customer_id uuid not null references erp.customers(id),
  email citext not null,
  name text not null check (length(name) between 2 and 120),
  password_hash text,
  status text not null default 'ativo' check (status in ('ativo', 'bloqueado')),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index portal_users_email on erp.portal_users(org_id, email);
create trigger portal_users_touch before update on erp.portal_users for each row execute function erp.touch_updated_at();

create table erp.portal_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  portal_user_id uuid not null references erp.portal_users(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);

create table erp.portal_tokens (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references erp.organizations(id),
  portal_user_id uuid not null references erp.portal_users(id),
  kind text not null check (kind in ('criar', 'redefinir')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['business_segments', 'reseller_applications', 'portal_users', 'portal_sessions', 'portal_tokens'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy tenant_all on erp.%I for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id())', t);
    execute format('grant select, insert, update on erp.%I to erp_app', t);
  end loop;
end $$;

-- O site (público) só conhece o slug da organização; esta função devolve o id para abrir o escopo.
create or replace function erp.org_id_by_slug(p_slug text) returns uuid
  language sql stable security definer set search_path = erp, pg_temp as
$$ select id from erp.organizations where slug = p_slug $$;
grant execute on function erp.org_id_by_slug(text) to erp_app;

-- Lista inicial de tipos de negócio em cada organização existente.
do $$
declare o record; i int;
  names text[] := array['Loja de brinquedos', 'Livraria / Livraria cristã', 'Papelaria / Presentes', 'Farmácia / Drogaria',
    'Supermercado / Mercado', 'Rede varejista', 'Posto / Conveniência', 'Banca de revista', 'Igreja / Ministério',
    'Escola / Cantina', 'Artigos religiosos', 'Loja online / Marketplace', 'Evento / Feira / Quiosque', 'Outro'];
  icons text[] := array['🧸', '📚', '🎁', '💊', '🛒', '🏬', '⛽', '📰', '⛪', '🎒', '✝️', '💻', '🎪', '✨'];
begin
  for o in select id from erp.organizations loop
    perform set_config('app.org_id', o.id::text, true);
    for i in 1..array_length(names, 1) loop
      insert into erp.business_segments (org_id, name, icon, sort) values (o.id, names[i], icons[i], i) on conflict do nothing;
    end loop;
  end loop;
end $$;

-- Chave Pix da empresa: vai no pedido de venda e no e-mail do lojista que escolheu Pix.
alter table erp.companies add column pix_key text check (pix_key is null or length(pix_key) between 3 and 120);

-- Pedido de consignado feito no portal é só um pedido aguardando confirmação: não conta como "consignado aberto"
-- (o cliente pode já ter um consignado e pedir reposição pelo portal).
drop index erp.orders_one_open_consignment;
create unique index orders_one_open_consignment on erp.orders(org_id, customer_id)
  where modality = 'consignacao' and status not in ('entregue', 'cancelado') and (price_detail->'portal'->>'status') is distinct from 'aguardando';
