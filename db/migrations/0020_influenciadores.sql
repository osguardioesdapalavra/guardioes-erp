-- 0020 · Influenciadores (parceiros) e cupons: importados do site; comissão por pedido; fechamento do dia 10; anexos.
-- Pedido do Daniel em 28/11/2026 (claude/erp/influenciadores.md, fase 2).
--
-- Regras:
--   comissão = % sobre (preço do produto − desconto do cupom), sem frete; a % fica gravada na linha (cupom.comissaoPct do
--   pedido, se existir; senão a % do cadastro). "A liberar" por N dias (7) depois do pagamento; depois "liberada".
--   Pedido cancelado/estornado antes de entrar num fechamento: comissão cancelada (zero). Depois de entrar num fechamento:
--   "estornada" + ajuste negativo no próximo fechamento do influenciador.
--   Fechamento (repasse): no começo do mês, por influenciador, comissões liberadas até o fim do mês anterior + conteúdos
--   entregues até lá + ajustes. Abaixo do mínimo (R$ 20) ou negativo: nada é gerado e tudo passa para o mês seguinte.
--   Vencimento no dia 10. Despesa comercial (comissões e marketing), nunca custo do produto.
-- Volta: drop das tabelas novas e das colunas de orders/fin_entries.

create table erp.partners (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references erp.organizations(id),
  external_id    text check (external_id is null or length(external_id) between 1 and 60),   -- id no site
  name           text not null check (length(name) between 2 and 80),
  instagram      text check (instagram is null or length(instagram) <= 40),
  whatsapp       text check (whatsapp is null or length(whatsapp) <= 20),
  email          citext check (email is null or length(email) <= 120),
  pix_key        text check (pix_key is null or length(pix_key) <= 120),
  city           text check (city is null or length(city) <= 60),
  notes          text check (notes is null or length(notes) <= 300),
  model          text not null default 'comissao' check (model in ('comissao', 'evento', 'ambos')),
  discount_pct   numeric(5,2) not null default 10 check (discount_pct between 0 and 100),
  commission_pct numeric(5,2) not null default 10 check (commission_pct between 0 and 100),
  coupon_code    text check (coupon_code is null or coupon_code ~ '^[A-Z0-9]{1,30}$'),
  old_coupons    text[] not null default '{}',
  active         boolean not null default true,
  -- só no ERP: documento fiscal do repasse (NF de MEI ou RPA de pessoa física)
  tax_doc        text check (tax_doc is null or tax_doc in ('nf', 'rpa')),
  tax_id         text check (tax_id is null or length(tax_id) <= 20),
  legal_name     text check (legal_name is null or length(legal_name) <= 120),
  site_created_at timestamptz,
  synced_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, external_id)
);

create table erp.coupons (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references erp.organizations(id),
  code             text not null check (code ~ '^[A-Z0-9]{1,30}$'),
  kind             text not null check (kind in ('porcentagem', 'fixo', 'frete')),
  value            numeric(10,2) not null default 0 check (value >= 0),
  includes_freight boolean not null default false,
  kits             text[] not null default '{}',
  combinable       boolean not null default true,
  total_limit      integer check (total_limit is null or total_limit > 0),
  per_customer     text check (per_customer is null or length(per_customer) <= 20),   -- número ou 'primeira'
  starts_at        timestamptz,
  ends_at          timestamptz,
  min_amount       numeric(10,2) check (min_amount is null or min_amount >= 0),
  max_discount     numeric(10,2) check (max_discount is null or max_discount >= 0),
  notes            text check (notes is null or length(notes) <= 200),
  active           boolean not null default true,
  partner_id       uuid,
  synced_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (org_id, code),
  foreign key (org_id, partner_id) references erp.partners(org_id, id)
);
create index coupons_partner_idx on erp.coupons(org_id, partner_id) where partner_id is not null;

alter table erp.orders add column coupon_code text check (coupon_code is null or coupon_code ~ '^[A-Z0-9]{1,30}$');
alter table erp.orders add column partner_id uuid;
alter table erp.orders add column refunded_at timestamptz;   -- estorno no meio de pagamento (mesmo depois de enviado)
alter table erp.orders add constraint orders_partner_fk foreign key (org_id, partner_id) references erp.partners(org_id, id);
create index orders_partner_idx on erp.orders(org_id, partner_id) where partner_id is not null;

create table erp.partner_settings (
  org_id           uuid primary key references erp.organizations(id),
  min_payout       numeric(10,2) not null default 20 check (min_payout >= 0),
  release_days     smallint not null default 7 check (release_days between 0 and 90),
  pay_day          smallint not null default 10 check (pay_day between 1 and 28),
  rpa_inss_pct     numeric(5,2) not null default 0 check (rpa_inss_pct between 0 and 100),
  rpa_irrf_pct     numeric(5,2) not null default 0 check (rpa_irrf_pct between 0 and 100),
  rpa_iss_pct      numeric(5,2) not null default 0 check (rpa_iss_pct between 0 and 100),
  roi_days_feed    smallint not null default 7 check (roi_days_feed between 1 and 60),     -- Reel, Post, Vídeo, Live
  roi_days_stories smallint not null default 2 check (roi_days_stories between 1 and 60),
  updated_at       timestamptz not null default now()
);

create table erp.partner_payouts (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references erp.organizations(id),
  number             integer not null check (number > 0),
  partner_id         uuid not null,
  ref_month          date not null check (extract(day from ref_month) = 1),
  due_on             date not null,
  commission_amount  numeric(12,2) not null default 0,
  contents_amount    numeric(12,2) not null default 0 check (contents_amount >= 0),
  adjustments_amount numeric(12,2) not null default 0,
  gross              numeric(12,2) not null check (gross > 0),
  inss               numeric(12,2) not null default 0 check (inss >= 0),
  irrf               numeric(12,2) not null default 0 check (irrf >= 0),
  iss                numeric(12,2) not null default 0 check (iss >= 0),
  net                numeric(12,2) not null check (net > 0),
  tax_doc            text check (tax_doc is null or tax_doc in ('nf', 'rpa')),
  doc_number         text check (doc_number is null or length(doc_number) <= 40),
  status             text not null default 'aberto' check (status in ('aberto', 'pago', 'cancelado')),
  paid_on            date,
  notes              text check (notes is null or length(notes) <= 300),
  created_by         uuid references erp.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (net = gross - inss - irrf - iss),
  check (gross = commission_amount + contents_amount + adjustments_amount),
  unique (org_id, id),
  unique (org_id, number),
  foreign key (org_id, partner_id) references erp.partners(org_id, id)
);
create unique index partner_payouts_month_uq on erp.partner_payouts(org_id, partner_id, ref_month) where status <> 'cancelado';

alter table erp.fin_entries add column partner_payout_id uuid;
alter table erp.fin_entries add constraint fin_entries_payout_fk foreign key (org_id, partner_payout_id) references erp.partner_payouts(org_id, id);
create index fin_entries_payout_idx on erp.fin_entries(org_id, partner_payout_id) where partner_payout_id is not null;

create table erp.partner_commissions (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references erp.organizations(id),
  partner_id    uuid not null,
  order_id      uuid not null,
  coupon_code   text,
  base          numeric(12,2) not null check (base >= 0),
  pct           numeric(5,2) not null check (pct between 0 and 100),
  amount        numeric(12,2) not null check (amount >= 0),
  paid_at       timestamptz not null,
  releases_on   date not null,
  status        text not null default 'ativa' check (status in ('ativa', 'cancelada', 'estornada')),
  canceled_at   timestamptz,
  cancel_reason text check (cancel_reason is null or length(cancel_reason) <= 200),
  payout_id     uuid,
  created_at    timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, order_id),
  foreign key (org_id, partner_id) references erp.partners(org_id, id),
  foreign key (org_id, order_id) references erp.orders(org_id, id),
  foreign key (org_id, payout_id) references erp.partner_payouts(org_id, id)
);
create index partner_commissions_open_idx on erp.partner_commissions(org_id, partner_id, releases_on) where payout_id is null and status = 'ativa';

create table erp.partner_contents (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references erp.organizations(id),
  partner_id    uuid not null,
  external_id   text check (external_id is null or length(external_id) <= 60),
  kind          text not null check (kind in ('reel', 'stories', 'post', 'video', 'live', 'outro')),
  content_date  date not null,
  value         numeric(12,2) not null default 0 check (value >= 0),
  link          text check (link is null or length(link) <= 300),
  notes         text check (notes is null or length(notes) <= 200),
  status        text not null check (status in ('combinado', 'entregue', 'pago', 'cancelado')),
  delivered_on  date,
  paid_on_site  boolean not null default false,   -- pago antes, pelo painel do site: não entra em fechamento
  reach         integer check (reach is null or reach >= 0),
  views         integer check (views is null or views >= 0),
  payout_id     uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, partner_id, external_id),
  foreign key (org_id, partner_id) references erp.partners(org_id, id),
  foreign key (org_id, payout_id) references erp.partner_payouts(org_id, id)
);

create table erp.partner_adjustments (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references erp.organizations(id),
  partner_id    uuid not null,
  kind          text not null check (kind in ('estorno', 'conteudo_cancelado', 'pago_site', 'manual')),
  amount        numeric(12,2) not null check (amount <> 0),
  adj_date      date not null,
  description   text not null check (length(description) between 2 and 200),
  commission_id uuid,
  content_id    uuid,
  external_id   text check (external_id is null or length(external_id) <= 60),
  payout_id     uuid,
  created_by    uuid references erp.users(id),
  created_at    timestamptz not null default now(),
  foreign key (org_id, partner_id) references erp.partners(org_id, id),
  foreign key (org_id, commission_id) references erp.partner_commissions(org_id, id),
  foreign key (org_id, content_id) references erp.partner_contents(org_id, id),
  foreign key (org_id, payout_id) references erp.partner_payouts(org_id, id)
);
create unique index partner_adjustments_commission_uq on erp.partner_adjustments(org_id, commission_id) where commission_id is not null;
create unique index partner_adjustments_content_uq on erp.partner_adjustments(org_id, content_id) where content_id is not null;
create unique index partner_adjustments_external_uq on erp.partner_adjustments(org_id, partner_id, external_id) where external_id is not null;

-- Anexos (NF, RPA, comprovante). Arquivo dentro do banco (até 4 MB): sem chave nova, com a mesma RLS e no mesmo backup.
create table erp.attachments (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references erp.organizations(id),
  entity_type  text not null check (entity_type in ('partner_payout', 'fin_entry', 'purchase')),
  entity_id    uuid not null,
  kind         text not null check (kind in ('nf', 'rpa', 'comprovante', 'outro')),
  file_name    text not null check (length(file_name) between 1 and 160),
  mime         text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/xml', 'text/xml')),
  size         integer not null check (size between 1 and 4194304),
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  data         bytea not null,
  created_by   uuid references erp.users(id),
  created_at   timestamptz not null default now()
);
create index attachments_entity_idx on erp.attachments(org_id, entity_type, entity_id);

do $$
declare t text;
begin
  foreach t in array array['partners', 'coupons', 'partner_settings', 'partner_payouts', 'partner_commissions',
                           'partner_contents', 'partner_adjustments', 'attachments'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy tenant_all on erp.%I for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id())', t);
    execute format('grant select, insert, update on erp.%I to erp_app', t);
  end loop;
end $$;
grant delete on erp.attachments, erp.partner_adjustments to erp_app;
