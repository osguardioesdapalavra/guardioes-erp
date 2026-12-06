-- 0032 · Pedidos unificados, etapa 1: Clientes, modalidade do pedido, tabelas de preço e consignação dentro do pedido.
--
-- Pedido do Daniel em 06/12 (docs: Prompt_ERP_Pedidos_Unificados.md):
--   * Cliente vira cadastro único (PF/PJ). Todo pedido aponta para um cliente; os dados do pedido continuam como
--     fotografia do momento da venda (nota e etiqueta usam o que estava no pedido). Nada é apagado.
--   * Ligação automática: um gatilho no pedido acha o cliente pelo CPF/CNPJ, senão pelo e-mail, senão pelo nome e
--     telefone, e cria quando não acha. Vale para TODA entrada (site, Mercado Livre, manual, consignado): as vendas
--     digitais não mudam nada no seu fluxo.
--   * Modalidade: venda (paga), faturada (a prazo), consignacao, cortesia (brinde, R$ 0, sai do estoque).
--   * Tabelas de preço editáveis (Configurações): Varejo = preço do catálogo; Revenda = faixas por quantidade de pacotinhos.
--   * Consignação: o pedido consignado tem o local de estoque "Em consignação · Cliente". O acerto pertence ao pedido.
--   * Canais novos: Amazon e Revenda. "Site · Embaixador" é o pedido do site com cupom de Embaixador (orders.partner_id).
-- Volta: drop das tabelas/colunas novas, restaurar orders_paid_or_due e consignment_settlements.point_id not null.

alter type erp.order_channel add value if not exists 'amazon' after 'mercado_livre';
alter type erp.order_channel add value if not exists 'revenda' after 'ponto_venda';

-- ------------------------------------------------------------ tabelas de preço
create table erp.price_tables (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  name        text not null check (length(name) between 2 and 60),
  -- catalogo: preço do catálogo; faixas: preço por pacotinho conforme o total de pacotinhos do pedido
  mode        text not null default 'faixas' check (mode in ('catalogo', 'faixas')),
  tiers       jsonb not null default '[]' check (jsonb_typeof(tiers) = 'array'),
  is_default  boolean not null default false,
  notes       text check (notes is null or length(notes) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz,
  unique (org_id, id)
);
create unique index price_tables_name_unique on erp.price_tables(org_id, lower(name)) where archived_at is null;
create unique index price_tables_one_default on erp.price_tables(org_id) where is_default and archived_at is null;
create trigger price_tables_touch before update on erp.price_tables for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ clientes
create table erp.customers (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references erp.organizations(id),
  person           text not null default 'pf' check (person in ('pf', 'pj')),
  name             text not null check (length(name) between 2 and 160),
  trade_name       text check (trade_name is null or length(trade_name) <= 160),
  doc              text check (doc is null or doc ~ '^([0-9]{11}|[0-9A-Z]{14})$'),
  ie               text check (ie is null or length(ie) <= 20),
  ie_status        text not null default 'nao_contribuinte' check (ie_status in ('contribuinte', 'isento', 'nao_contribuinte')),
  segment          text check (segment is null or length(segment) <= 40),
  origin_channel   text,
  contact_name     text check (contact_name is null or length(contact_name) <= 120),
  phone            text check (phone is null or phone ~ '^[0-9]{10,13}$'),
  whatsapp         text check (whatsapp is null or whatsapp ~ '^[0-9]{10,13}$'),
  email            citext,
  cep              text check (cep is null or cep ~ '^[0-9]{8}$'),
  street           text check (street is null or length(street) <= 200),
  number           text check (number is null or length(number) <= 20),
  complement       text check (complement is null or length(complement) <= 100),
  district         text check (district is null or length(district) <= 100),
  city             text check (city is null or length(city) <= 80),
  uf               char(2) check (uf is null or uf ~ '^[A-Z]{2}$'),
  ibge             text check (ibge is null or ibge ~ '^[0-9]{7}$'),
  price_table_id   uuid,
  default_modality text not null default 'venda' check (default_modality in ('venda', 'faturada', 'consignacao')),
  payment_days     integer not null default 0 check (payment_days between 0 and 180),
  settle_rule      text not null default 'mensal' check (settle_rule in ('mensal', 'quinzenal', 'visita', 'outro')),
  consign_price    numeric(14,2) check (consign_price is null or consign_price >= 0),   -- preço negociado por pacotinho
  suggested_price  numeric(14,2) check (suggested_price is null or suggested_price >= 0), -- preço sugerido ao consumidor
  consign_unit_id  uuid,                                                                  -- local "Em consignação · Cliente"
  notes            text check (notes is null or length(notes) <= 2000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  archived_at      timestamptz,
  unique (org_id, id),
  unique (org_id, consign_unit_id),
  foreign key (org_id, price_table_id) references erp.price_tables(org_id, id),
  foreign key (org_id, consign_unit_id) references erp.units(org_id, id)
);
create unique index customers_doc_unique on erp.customers(org_id, doc) where doc is not null;
create index customers_email_idx on erp.customers(org_id, email) where email is not null;
create index customers_name_idx on erp.customers(org_id, lower(name));
create trigger customers_touch before update on erp.customers for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ pedido: cliente, modalidade, pedido-pai
create type erp.order_modality as enum ('venda', 'faturada', 'consignacao', 'cortesia');
alter table erp.orders add column modality erp.order_modality not null default 'venda';
alter table erp.orders add column customer_id uuid;
alter table erp.orders add column parent_order_id uuid;
alter table erp.orders add constraint orders_customer_fk foreign key (org_id, customer_id) references erp.customers(org_id, id);
alter table erp.orders add constraint orders_parent_fk foreign key (org_id, parent_order_id) references erp.orders(org_id, id);
create index orders_customer_idx on erp.orders(org_id, customer_id, created_at desc);
create index orders_parent_idx on erp.orders(org_id, parent_order_id) where parent_order_id is not null;
create index orders_modality_idx on erp.orders(org_id, modality, created_at desc);
-- um consignado aberto por cliente: o estoque dele fica num local só
create unique index orders_one_open_consignment on erp.orders(org_id, customer_id)
  where modality = 'consignacao' and status not in ('entregue', 'cancelado');

-- cortesia não tem pagamento; consignação não é venda (a venda é o acerto)
alter table erp.orders drop constraint orders_paid_or_due;
alter table erp.orders add constraint orders_paid_or_due check
  (status in ('aberto', 'cancelado') or paid_at is not null or payment_due_on is not null or modality in ('cortesia', 'consignacao'));
alter table erp.orders add constraint orders_cortesia_zero check (modality <> 'cortesia' or total = shipping);
alter table erp.orders add constraint orders_consignment_customer check (modality <> 'consignacao' or customer_id is not null);

-- ------------------------------------------------------------ acerto pertence ao pedido consignado
alter table erp.consignment_settlements alter column point_id drop not null;
alter table erp.consignment_settlements add column consignment_order_id uuid;
alter table erp.consignment_settlements add constraint consignment_settlements_order_fk
  foreign key (org_id, consignment_order_id) references erp.orders(org_id, id);
alter table erp.consignment_settlements add constraint consignment_settlements_owner check (point_id is not null or consignment_order_id is not null);
create index consignment_settlements_corder_idx on erp.consignment_settlements(org_id, consignment_order_id, settled_on desc);

-- ------------------------------------------------------------ RLS
alter table erp.price_tables enable row level security; alter table erp.price_tables force row level security;
alter table erp.customers    enable row level security; alter table erp.customers    force row level security;
create policy tenant_all on erp.price_tables for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.customers    for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.price_tables, erp.customers to erp_app;

-- ------------------------------------------------------------ cliente do pedido (gatilho)
-- Acha o cliente: CPF/CNPJ; senão e-mail; senão nome + telefone; senão só o nome quando o pedido não tem contato nenhum.
-- Cria se não achar. Completa no cadastro o que estiver em branco (e-mail, telefone, endereço), nunca sobrescreve.
create or replace function erp.customer_for(p_org uuid, p_name text, p_email text, p_phone text, p_doc text, a jsonb, p_channel text)
returns uuid language plpgsql as $$
declare
  cid uuid;
  em citext := nullif(lower(trim(coalesce(p_email, ''))), '');
  ph text := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '');
begin
  a := coalesce(a, '{}');
  if ph is not null and ph !~ '^[0-9]{10,13}$' then ph := null; end if;
  if p_doc is not null then
    select id into cid from erp.customers where org_id = p_org and doc = p_doc limit 1;
  end if;
  if cid is null and em is not null then
    select id into cid from erp.customers where org_id = p_org and email = em
      and (doc is null or p_doc is null) order by created_at limit 1;
  end if;
  if cid is null and ph is not null then
    select id into cid from erp.customers where org_id = p_org and phone = ph and lower(name) = lower(p_name)
      and (doc is null or p_doc is null) order by created_at limit 1;
  end if;
  if cid is null and p_doc is null and em is null and ph is null then
    select id into cid from erp.customers where org_id = p_org and lower(name) = lower(p_name)
      and doc is null and email is null and phone is null order by created_at limit 1;
  end if;
  if cid is null then
    insert into erp.customers (org_id, person, name, doc, email, phone, origin_channel, cep, street, number, complement, district, city, uf)
    values (p_org, case when length(coalesce(p_doc, '')) = 14 then 'pj' else 'pf' end, p_name, p_doc, em, ph, p_channel,
            case when coalesce(a->>'cep', '') ~ '^[0-9]{8}$' then a->>'cep' end, left(a->>'logradouro', 200), left(a->>'numero', 20),
            left(a->>'complemento', 100), left(a->>'bairro', 100), left(a->>'cidade', 80),
            case when coalesce(a->>'uf', '') ~ '^[A-Z]{2}$' then a->>'uf' end)
    returning id into cid;
  else
    update erp.customers c set
      email = coalesce(c.email, em),
      phone = coalesce(c.phone, ph),
      doc = coalesce(c.doc, p_doc),
      cep = coalesce(c.cep, case when coalesce(a->>'cep', '') ~ '^[0-9]{8}$' then a->>'cep' end),
      number = case when c.street is null then left(a->>'numero', 20) else c.number end,
      complement = case when c.street is null then left(a->>'complemento', 100) else c.complement end,
      street = coalesce(c.street, left(a->>'logradouro', 200)),
      district = coalesce(c.district, left(a->>'bairro', 100)),
      city = coalesce(c.city, left(a->>'cidade', 80)),
      uf = coalesce(c.uf, case when coalesce(a->>'uf', '') ~ '^[A-Z]{2}$' then a->>'uf' end)
    where c.id = cid
      and (c.email is null or c.phone is null or c.doc is null or c.cep is null or c.street is null or c.city is null)
      and (p_doc is null or not exists (select 1 from erp.customers d where d.org_id = c.org_id and d.doc = p_doc and d.id <> c.id));
  end if;
  return cid;
end $$;

create or replace function erp.order_customer() returns trigger language plpgsql as $$
begin
  if new.customer_id is null then
    new.customer_id := erp.customer_for(new.org_id, new.customer_name, new.customer_email::text, new.customer_phone,
      new.customer_doc, new.shipping_address, new.channel::text);
  end if;
  return new;
end $$;
create trigger orders_customer before insert on erp.orders for each row execute function erp.order_customer();
grant execute on function erp.customer_for(uuid, text, text, text, text, jsonb, text) to erp_app;

-- ------------------------------------------------------------ dados (por organização: vale com ou sem RLS para o dono)
-- 1) tabelas padrão; 2) clientes a partir dos pedidos que já existem (mesma regra do gatilho, na ordem em que os pedidos
-- entraram: o primeiro pedido define o canal de origem); 3) pontos de consignado antigos viram clientes (0 em produção em 06/12).
do $$
declare org record; r record;
begin
  for org in select id from erp.organizations loop
    perform set_config('app.org_id', org.id::text, true);
    insert into erp.price_tables (org_id, name, mode, tiers, is_default, notes)
    values (org.id, 'Varejo', 'catalogo', '[]', true, 'Preço do catálogo (site, marketplaces, venda direta).'),
           (org.id, 'Revenda', 'faixas', '[{"minQty":30,"price":"29.90"},{"minQty":60,"price":"27.90"},{"minQty":100,"price":"24.90"}]', false,
            'Preço por pacotinho conforme o total do pedido. Abaixo da primeira faixa vale o preço do catálogo.');
    for r in select id, customer_name, customer_email::text as email, customer_phone, customer_doc, shipping_address, channel::text as channel
               from erp.orders where org_id = org.id and customer_id is null order by created_at, number loop
      update erp.orders set customer_id = erp.customer_for(org.id, r.customer_name, r.email, r.customer_phone, r.customer_doc,
        r.shipping_address, r.channel) where id = r.id;
    end loop;
    insert into erp.customers (org_id, person, name, contact_name, phone, email, doc, city, uf, cep, street, number, complement, district,
      segment, default_modality, payment_days, settle_rule, consign_price, suggested_price, consign_unit_id, notes, price_table_id)
    select p.org_id, case when length(coalesce(p.doc, '')) = 14 then 'pj' else 'pf' end, p.name, p.contact_name,
           case when regexp_replace(coalesce(p.phone, ''), '\D', '', 'g') ~ '^[0-9]{10,13}$' then regexp_replace(p.phone, '\D', '', 'g') end,
           p.email, p.doc, p.city, p.uf, p.cep, coalesce(p.street, p.address), p.number, p.complement, p.district,
           'Ponto de venda', 'consignacao', p.payment_days, p.settle_rule, p.unit_price, p.suggested_price, p.unit_id, p.notes,
           (select t.id from erp.price_tables t where t.org_id = p.org_id and t.name = 'Revenda')
      from erp.consignment_points p
     where p.org_id = org.id and p.archived_at is null
       and not exists (select 1 from erp.customers c where c.org_id = p.org_id and c.doc = p.doc);
  end loop;
  perform set_config('app.org_id', '', true);
end $$;
