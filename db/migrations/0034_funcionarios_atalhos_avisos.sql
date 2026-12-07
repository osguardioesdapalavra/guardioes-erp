-- 0034 · Reorganização (07/12): funcionários, atalhos por pessoa e avisos lidos.
--
-- Pedido do Daniel: sistema robusto mas simples; já pensando em funcionários com acessos diferentes.
--   * Funcionário é o cadastro da pessoa (cargo, setor, contato, admissão). Pode ou não ter acesso ao sistema:
--     quando tem, aponta para o usuário (o que ele vê é o PAPEL dele em Equipe). Pode também ser vendedor.
--   * Atalhos favoritos e avisos lidos são de cada pessoa (dois funcionários veem os próprios).
-- Volta: drop das três tabelas.

create table erp.employees (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  name        text not null check (length(name) between 2 and 120),
  job_title   text check (job_title is null or length(job_title) <= 80),
  department  text check (department is null or length(department) <= 60),
  doc         text check (doc is null or doc ~ '^[0-9]{11}$'),
  phone       text check (phone is null or phone ~ '^[0-9]{10,13}$'),
  email       citext,
  hired_on    date,
  left_on     date check (left_on is null or hired_on is null or left_on >= hired_on),
  status      text not null default 'ativo' check (status in ('ativo', 'afastado', 'desligado')),
  user_id     uuid references erp.users(id),
  seller_id   uuid,
  notes       text check (notes is null or length(notes) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, seller_id) references erp.sellers(org_id, id)
);
create unique index employees_user_unique on erp.employees(org_id, user_id) where user_id is not null;
create unique index employees_seller_unique on erp.employees(org_id, seller_id) where seller_id is not null;
create unique index employees_doc_unique on erp.employees(org_id, doc) where doc is not null;
create trigger employees_touch before update on erp.employees for each row execute function erp.touch_updated_at();

create table erp.user_prefs (
  org_id     uuid not null references erp.organizations(id),
  user_id    uuid not null references erp.users(id),
  shortcuts  text[] not null default '{}' check (cardinality(shortcuts) <= 12),
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table erp.notice_reads (
  org_id     uuid not null references erp.organizations(id),
  user_id    uuid not null references erp.users(id),
  notice_key text not null check (length(notice_key) <= 160),
  read_at    timestamptz not null default now(),
  primary key (org_id, user_id, notice_key)
);

alter table erp.employees    enable row level security; alter table erp.employees    force row level security;
alter table erp.user_prefs   enable row level security; alter table erp.user_prefs   force row level security;
alter table erp.notice_reads enable row level security; alter table erp.notice_reads force row level security;
create policy tenant_all on erp.employees    for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.user_prefs   for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.notice_reads for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.employees, erp.user_prefs, erp.notice_reads to erp_app;
grant delete on erp.notice_reads to erp_app;

-- quem já é membro da organização vira funcionário (com acesso), para a lista não nascer vazia
do $$
declare org record;
begin
  for org in select id from erp.organizations loop
    perform set_config('app.org_id', org.id::text, true);
    insert into erp.employees (org_id, name, email, user_id, job_title, department)
    select m.org_id, u.name, u.email, u.id, r.name, null
      from erp.memberships m join erp.users u on u.id = m.user_id left join erp.roles r on r.id = m.role_id
     where m.org_id = org.id and m.status = 'active'
       and not exists (select 1 from erp.employees e where e.org_id = m.org_id and e.user_id = u.id);
  end loop;
  perform set_config('app.org_id', '', true);
end $$;
