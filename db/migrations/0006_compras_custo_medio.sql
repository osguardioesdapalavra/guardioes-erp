-- 0006 · Compras (fornecedores, notas de compra, importação de NF-e) e custo médio ponderado.
--
-- Decisões (docs/DECISIONS/0005-custo-medio.md):
--   * custo médio ponderado MÓVEL, um por item para a organização toda (não por unidade):
--     transferir ou consignar não muda custo;
--   * custo unitário com 6 casas (R$ 0,000001): filamento custa ~R$ 0,12/g e o rateio de frete
--     precisa de mais precisão que centavos. Totais de movimento ficam em centavos (2 casas);
--   * frete, seguro e outras despesas da nota entram no custo; desconto da nota abate;
--   * nota lançada é imutável; cancelar gera movimentos de saída e recompõe o médio.
-- Volta: dropar as tabelas novas e as colunas avg_cost/total_value; voltar os numeric para (14,4).

-- ------------------------------------------------------------ precisão de custo
alter table erp.items alter column cost_ref type numeric(18,6);
alter table erp.items
  add column avg_cost numeric(18,6) check (avg_cost >= 0),
  add column avg_cost_at timestamptz;
comment on column erp.items.cost_ref is 'custo de referência (padrão, digitado) por unidade de estoque';
comment on column erp.items.avg_cost is 'custo médio ponderado móvel real por unidade de estoque (null = ainda sem custo conhecido)';

alter table erp.stock_movements alter column unit_cost type numeric(18,6);
alter table erp.stock_movements add column total_value numeric(14,2);
comment on column erp.stock_movements.unit_cost is 'custo unitário do movimento: o da compra na entrada; o médio do momento nas saídas';
comment on column erp.stock_movements.total_value is 'qtd × custo unitário, em centavos (com o sinal da quantidade)';

-- ------------------------------------------------------------ fornecedores
create table erp.suppliers (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references erp.organizations(id),
  name        text not null check (length(name) between 2 and 160),
  doc         text check (doc is null or doc ~ '^([0-9]{11}|[0-9A-Z]{14})$'),   -- CPF ou CNPJ, só dígitos/letras
  email       citext,
  phone       text,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz,
  unique (org_id, id)
);
create unique index suppliers_doc_unique on erp.suppliers(org_id, doc) where doc is not null;
create trigger suppliers_touch before update on erp.suppliers for each row execute function erp.touch_updated_at();

-- ------------------------------------------------------------ notas de compra
create type erp.purchase_status as enum ('rascunho', 'lancada', 'cancelada');

create table erp.purchases (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references erp.organizations(id),
  supplier_id     uuid not null,
  unit_id         uuid not null,                       -- onde o material entra
  status          erp.purchase_status not null default 'rascunho',
  source          text not null default 'manual' check (source in ('manual', 'xml')),
  number          text check (number is null or length(number) <= 20),
  series          text check (series is null or length(series) <= 5),
  issued_on       date,
  access_key      text check (access_key is null or access_key ~ '^[0-9]{44}$'),
  products_total  numeric(14,2) not null default 0 check (products_total >= 0),
  freight         numeric(14,2) not null default 0 check (freight >= 0),
  insurance       numeric(14,2) not null default 0 check (insurance >= 0),
  other_costs     numeric(14,2) not null default 0 check (other_costs >= 0),
  discount        numeric(14,2) not null default 0 check (discount >= 0),
  total           numeric(14,2) not null default 0 check (total >= 0),
  notes           text,
  created_by      uuid references erp.users(id),
  posted_at       timestamptz,
  posted_by       uuid references erp.users(id),
  canceled_at     timestamptz,
  canceled_by     uuid references erp.users(id),
  cancel_reason   text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, supplier_id) references erp.suppliers(org_id, id),
  foreign key (org_id, unit_id) references erp.units(org_id, id),
  check (total = products_total + freight + insurance + other_costs - discount),
  check (status = 'rascunho' or posted_at is not null),
  check (status <> 'cancelada' or canceled_at is not null)
);
-- a mesma NF-e não entra duas vezes (cancelada pode ser importada de novo)
create unique index purchases_access_key_unique on erp.purchases(org_id, access_key)
  where access_key is not null and status <> 'cancelada';
create index purchases_org_status on erp.purchases(org_id, status, created_at desc);
create index purchases_supplier_idx on erp.purchases(org_id, supplier_id);
create index purchases_unit_idx on erp.purchases(org_id, unit_id);
create index purchases_created_by_idx on erp.purchases(created_by);
create index purchases_posted_by_idx on erp.purchases(posted_by);
create index purchases_canceled_by_idx on erp.purchases(canceled_by);
create trigger purchases_touch before update on erp.purchases for each row execute function erp.touch_updated_at();

create table erp.purchase_items (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null,
  purchase_id       uuid not null,
  line_no           integer not null check (line_no > 0),
  treatment         text not null default 'estoque' check (treatment in ('estoque', 'despesa')),
                                                         -- despesa: peça de reposição, serviço… (não entra no estoque)
  item_id           uuid,                                -- obrigatório para lançar linha de estoque
  supplier_code     text check (supplier_code is null or length(supplier_code) <= 60),
  description       text not null check (length(description) between 1 and 200),
  ncm               text check (ncm is null or ncm ~ '^[0-9]{8}$'),
  purchase_unit     text check (purchase_unit is null or length(purchase_unit) <= 10),   -- unidade da nota (UN, RL, KG…)
  qty               numeric(14,4) not null check (qty > 0),                                -- quantidade da nota
  factor            numeric(14,6) not null default 1 check (factor > 0),                  -- 1 unidade da nota = N do estoque
  unit_price        numeric(18,6) not null check (unit_price >= 0),                       -- preço unitário da nota
  line_total        numeric(14,2) not null check (line_total >= 0),
  freight_share     numeric(14,2) not null default 0 check (freight_share >= 0),
  insurance_share   numeric(14,2) not null default 0 check (insurance_share >= 0),
  other_share       numeric(14,2) not null default 0 check (other_share >= 0),
  discount_share    numeric(14,2) not null default 0 check (discount_share >= 0),
  landed_total      numeric(14,2) not null default 0 check (landed_total >= 0),
  stock_qty         numeric(14,3) not null check (stock_qty > 0),                         -- qty × fator, em unidade de estoque
  landed_unit_cost  numeric(18,6) not null default 0 check (landed_unit_cost >= 0),      -- custo final por unidade de estoque
  unique (org_id, purchase_id, line_no),
  foreign key (org_id, purchase_id) references erp.purchases(org_id, id) on delete cascade,
  foreign key (org_id, item_id) references erp.items(org_id, id),
  check (landed_total = line_total + freight_share + insurance_share + other_share - discount_share)
);
create index purchase_items_item_idx on erp.purchase_items(org_id, item_id) where item_id is not null;

-- frete contratado à parte (CT-e) que aponta para a nota: soma no frete da compra e entra no custo
create table erp.purchase_freight_docs (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null,
  purchase_id  uuid not null,
  cte_key      text not null check (cte_key ~ '^[0-9]{44}$'),
  carrier      text,
  value        numeric(14,2) not null check (value >= 0),   -- parte deste CT-e que coube a esta nota
  created_at   timestamptz not null default now(),
  foreign key (org_id, purchase_id) references erp.purchases(org_id, id) on delete cascade,
  unique (org_id, cte_key, purchase_id)
);
create index purchase_freight_docs_purchase_idx on erp.purchase_freight_docs(org_id, purchase_id);

-- "o produto X deste fornecedor é o item Y do catálogo" (a importação reconhece da próxima vez)
create table erp.supplier_item_codes (
  org_id         uuid not null,
  supplier_id    uuid not null,
  supplier_code  text not null check (length(supplier_code) between 1 and 60),
  item_id        uuid not null,
  factor         numeric(14,6) not null default 1 check (factor > 0),
  purchase_unit  text,
  updated_at     timestamptz not null default now(),
  primary key (org_id, supplier_id, supplier_code),
  foreign key (org_id, supplier_id) references erp.suppliers(org_id, id),
  foreign key (org_id, item_id) references erp.items(org_id, id)
);
create index supplier_item_codes_item_idx on erp.supplier_item_codes(org_id, item_id);

-- ------------------------------------------------------------ RLS
alter table erp.suppliers           enable row level security;
alter table erp.suppliers           force  row level security;
alter table erp.purchases           enable row level security;
alter table erp.purchases           force  row level security;
alter table erp.purchase_items      enable row level security;
alter table erp.purchase_items      force  row level security;
alter table erp.purchase_freight_docs enable row level security;
alter table erp.purchase_freight_docs force  row level security;
alter table erp.supplier_item_codes enable row level security;
alter table erp.supplier_item_codes force  row level security;

create policy tenant_all on erp.suppliers for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.purchases for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.purchase_items for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.purchase_freight_docs for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
create policy tenant_all on erp.supplier_item_codes for all
  using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());

grant select, insert, update on erp.suppliers, erp.purchases, erp.supplier_item_codes to erp_app;
grant delete on erp.purchases to erp_app;   -- só rascunho é descartável (regra na aplicação)
grant select, insert, update, delete on erp.purchase_items, erp.purchase_freight_docs to erp_app;

