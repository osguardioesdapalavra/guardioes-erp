-- 0001 · Fundação: identidade, organizações (tenants), empresas, unidades,
-- papéis, vínculos, convites, auditoria e idempotência.
--
-- Isolamento multiempresa em duas camadas:
--   1. A aplicação abre cada operação de tenant numa transação e define
--      app.org_id / app.user_id com set_config(..., true).
--   2. Row Level Security (FORCE) em todas as tabelas de tenant: mesmo uma
--      consulta errada não enxerga linhas de outra organização.
-- A aplicação conecta como o papel "erp_app" (sem BYPASSRLS). As tabelas
-- pertencem ao papel que roda as migrações.

create schema if not exists erp;
create extension if not exists citext;

-- ---------------------------------------------------------------- contexto
create or replace function erp.current_org_id() returns uuid
  language sql stable as
$$ select nullif(current_setting('app.org_id', true), '')::uuid $$;

create or replace function erp.current_user_id() returns uuid
  language sql stable as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function erp.touch_updated_at() returns trigger
  language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;

-- ------------------------------------------------------- identidade (global)
create table erp.users (
  id               uuid primary key default gen_random_uuid(),
  email            citext not null unique,
  name             text not null check (length(name) between 2 and 120),
  password_hash    text not null,
  email_verified_at timestamptz,
  mfa_secret_enc   text,                       -- reservado para TOTP (Etapa 1, próxima entrega)
  disabled_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger users_touch before update on erp.users
  for each row execute function erp.touch_updated_at();

create table erp.sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references erp.users(id) on delete cascade,
  token_hash    text not null unique,          -- sha256 do token do cookie; o token em si nunca é gravado
  active_org_id uuid,
  ip            inet,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);
create index sessions_user_idx on erp.sessions(user_id);

create table erp.password_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references erp.users(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

create table erp.auth_attempts (
  id       bigint generated always as identity primary key,
  email    citext,
  ip       inet,
  success  boolean not null,
  at       timestamptz not null default now()
);
create index auth_attempts_email_idx on erp.auth_attempts(email, at desc);
create index auth_attempts_ip_idx on erp.auth_attempts(ip, at desc);

-- --------------------------------------------------------- organizações
create table erp.organizations (
  id          uuid primary key,
  name        text not null check (length(name) between 2 and 120),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  timezone    text not null default 'America/Sao_Paulo',
  currency    char(3) not null default 'BRL',
  locale      text not null default 'pt-BR',
  created_by  uuid references erp.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz
);
create trigger organizations_touch before update on erp.organizations
  for each row execute function erp.touch_updated_at();

create type erp.tax_regime as enum
  ('nao_definido', 'mei', 'simples_nacional', 'lucro_presumido', 'lucro_real');

create table erp.companies (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references erp.organizations(id),
  legal_name    text not null check (length(legal_name) between 2 and 160),
  trade_name    text,
  cnpj          char(14),                       -- só dígitos/letras, validado na aplicação (aceita CNPJ alfanumérico)
  tax_regime    erp.tax_regime not null default 'nao_definido',
  state_reg     text,                           -- inscrição estadual
  city          text,
  uf            char(2),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  archived_at   timestamptz,
  unique (org_id, id),
  unique (org_id, cnpj)
);
create trigger companies_touch before update on erp.companies
  for each row execute function erp.touch_updated_at();

create type erp.unit_kind as enum ('fabrica', 'deposito', 'loja', 'escritorio', 'outro');

create table erp.units (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null,
  company_id  uuid not null,
  name        text not null check (length(name) between 2 and 120),
  kind        erp.unit_kind not null default 'fabrica',
  city        text,
  uf          char(2),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz,
  -- FK composta: uma unidade nunca aponta para empresa de outra organização
  foreign key (org_id, company_id) references erp.companies(org_id, id),
  unique (org_id, company_id, name)
);
create trigger units_touch before update on erp.units
  for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------ acesso e papéis
create table erp.roles (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  key         text not null check (key ~ '^[a-z_]+$'),
  name        text not null,
  description text,
  permissions text[] not null default '{}',
  is_system   boolean not null default false,  -- papéis padrão: podem ter permissões ajustadas, não excluídos
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, key),
  unique (org_id, id)
);
create trigger roles_touch before update on erp.roles
  for each row execute function erp.touch_updated_at();

create type erp.membership_status as enum ('active', 'suspended');

create table erp.memberships (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  user_id     uuid not null references erp.users(id),
  role_id     uuid not null,
  status      erp.membership_status not null default 'active',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (org_id, role_id) references erp.roles(org_id, id),
  unique (org_id, user_id)
);
create index memberships_user_idx on erp.memberships(user_id);
create trigger memberships_touch before update on erp.memberships
  for each row execute function erp.touch_updated_at();

create table erp.invitations (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  email       citext not null,
  role_id     uuid not null,
  token_hash  text not null unique,
  invited_by  uuid not null references erp.users(id),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references erp.users(id),
  revoked_at  timestamptz,
  created_at  timestamptz not null default now(),
  foreign key (org_id, role_id) references erp.roles(org_id, id)
);
create unique index invitations_open_email on erp.invitations(org_id, email)
  where accepted_at is null and revoked_at is null;

-- ----------------------------------------------------------- auditoria
create table erp.audit_log (
  id            bigint generated always as identity primary key,
  org_id        uuid references erp.organizations(id),   -- null = evento de identidade (login etc.)
  actor_user_id uuid references erp.users(id),
  action        text not null,
  entity_type   text,
  entity_id     text,
  data          jsonb not null default '{}',
  ip            inet,
  at            timestamptz not null default now()
);
create index audit_org_idx on erp.audit_log(org_id, at desc);

-- Registro só de inclusão: ninguém (nem o dono) altera ou apaga.
create or replace function erp.audit_immutable() returns trigger
  language plpgsql as
$$ begin raise exception 'audit_log é somente inclusão'; end $$;
create trigger audit_no_update before update or delete on erp.audit_log
  for each row execute function erp.audit_immutable();

-- -------------------------------------------------------- idempotência
create table erp.idempotency_keys (
  org_id       uuid not null references erp.organizations(id),
  key          text not null check (length(key) between 8 and 120),
  scope        text not null,
  request_hash text not null,
  response     jsonb,
  created_at   timestamptz not null default now(),
  primary key (org_id, scope, key)
);

-- ------------------------------------------------- membros (visão segura)
-- security_invoker: a visão respeita a RLS de memberships de quem consulta.
create view erp.org_members with (security_invoker = true) as
  select m.id as membership_id, m.org_id, m.user_id, m.status, m.created_at,
         r.id as role_id, r.key as role_key, r.name as role_name,
         u.name, u.email
    from erp.memberships m
    join erp.roles r on r.id = m.role_id and r.org_id = m.org_id
    join erp.users u on u.id = m.user_id;

-- ---------------------------------------------- convite: busca pelo token
-- Quem aceita um convite ainda não pertence à organização, então não
-- enxerga a linha pela RLS. Esta função devolve só o necessário.
create or replace function erp.invitation_by_token(p_token_hash text)
  returns table (id uuid, org_id uuid, org_name text, email citext, role_id uuid,
                 role_name text, expires_at timestamptz, accepted_at timestamptz, revoked_at timestamptz)
  language sql stable security definer set search_path = erp, pg_temp as
$$
  select i.id, i.org_id, o.name, i.email, i.role_id, r.name, i.expires_at, i.accepted_at, i.revoked_at
    from erp.invitations i
    join erp.organizations o on o.id = i.org_id
    join erp.roles r on r.id = i.role_id
   where i.token_hash = p_token_hash
$$;

-- -------------------------------------------------------------- RLS
alter table erp.organizations    enable row level security;
alter table erp.organizations    force  row level security;
alter table erp.companies        enable row level security;
alter table erp.companies        force  row level security;
alter table erp.units            enable row level security;
alter table erp.units            force  row level security;
alter table erp.roles            enable row level security;
alter table erp.roles            force  row level security;
alter table erp.memberships      enable row level security;
alter table erp.memberships      force  row level security;
alter table erp.invitations      enable row level security;
alter table erp.invitations      force  row level security;
alter table erp.audit_log        enable row level security;
alter table erp.audit_log        force  row level security;
alter table erp.idempotency_keys enable row level security;
alter table erp.idempotency_keys force  row level security;

-- memberships: vê os vínculos da organização ativa e os próprios (para trocar de organização)
create policy memberships_select on erp.memberships for select
  using (org_id = erp.current_org_id() or user_id = erp.current_user_id());
create policy memberships_write on erp.memberships for insert
  with check (org_id = erp.current_org_id());
create policy memberships_update on erp.memberships for update
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy memberships_delete on erp.memberships for delete
  using (org_id = erp.current_org_id());

create policy organizations_select on erp.organizations for select
  using (id = erp.current_org_id()
         or id in (select org_id from erp.memberships
                    where user_id = erp.current_user_id() and status = 'active'));
create policy organizations_insert on erp.organizations for insert
  with check (id = erp.current_org_id() and created_by = erp.current_user_id());
create policy organizations_update on erp.organizations for update
  using (id = erp.current_org_id()) with check (id = erp.current_org_id());

create policy tenant_all on erp.companies for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.units for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.invitations for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.idempotency_keys for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
-- papéis: também visíveis para os próprios vínculos (lista de organizações do usuário)
create policy roles_select on erp.roles for select
  using (org_id = erp.current_org_id()
         or id in (select role_id from erp.memberships where user_id = erp.current_user_id()));
create policy roles_write on erp.roles for insert with check (org_id = erp.current_org_id());
create policy roles_update on erp.roles for update
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());

create policy audit_select on erp.audit_log for select
  using (org_id = erp.current_org_id());
create policy audit_insert on erp.audit_log for insert
  with check ((org_id is null and actor_user_id is not distinct from erp.current_user_id())
              or org_id = erp.current_org_id());

-- ------------------------------------------------------------ grants
grant usage on schema erp to erp_app;
grant select, insert, update on all tables in schema erp to erp_app;
grant delete on erp.memberships, erp.sessions, erp.idempotency_keys to erp_app;
revoke update, delete on erp.audit_log from erp_app;
grant usage on all sequences in schema erp to erp_app;
grant execute on all functions in schema erp to erp_app;

