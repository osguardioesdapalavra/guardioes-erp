-- 0008 · Expedição: embalagem de envio escolhida por pedido (não por kit).
--
-- Regra do Daniel (17/11): pedido com até N itens vai em envelope; acima, em caixa. N, o envelope e a caixa são editáveis
-- (Configurações › Expedição). A embalagem é reservada na separação junto com o resto e baixa no envio, pelo custo médio
-- (ou pelo custo de referência do catálogo enquanto não houver compra).
-- Volta: drop table erp.shipping_settings.

create table erp.shipping_settings (
  org_id              uuid primary key references erp.organizations(id),
  envelope_item_id    uuid,
  box_item_id         uuid,
  envelope_max_items  integer not null default 6 check (envelope_max_items between 1 and 1000),
  updated_at          timestamptz not null default now(),
  foreign key (org_id, envelope_item_id) references erp.items(org_id, id),
  foreign key (org_id, box_item_id) references erp.items(org_id, id)
);
create index shipping_settings_envelope_idx on erp.shipping_settings(org_id, envelope_item_id);
create index shipping_settings_box_idx on erp.shipping_settings(org_id, box_item_id);

alter table erp.shipping_settings enable row level security;
alter table erp.shipping_settings force row level security;
create policy tenant_all on erp.shipping_settings for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.shipping_settings to erp_app;

-- canal Mercado Livre para lançar as vendas de lá (a Etapa 3 transforma canais num cadastro editável)
alter type erp.order_channel add value if not exists 'mercado_livre' after 'site';

-- importação dos pedidos do site (osguardioesdapalavra.com.br): leitura somente, nada muda no checkout.
-- price_detail guarda o preço "explodido" que o site manda (tabela, campanha, cupom, frete, pagamento do MP)
-- para a Etapa 3/4 (margem por campanha e cupom, taxa real do Mercado Pago) sem recalcular nada.
alter table erp.orders add column price_detail jsonb;
comment on column erp.orders.price_detail is 'preço explodido vindo do canal (site): precoTabela, preco, campanha, freteTabela, freteBase, frete, cupom, pagamento';

create table erp.site_sync (
  org_id       uuid primary key references erp.organizations(id),
  auto_import  boolean not null default false,          -- importa sozinho ao abrir o painel (no máximo a cada 10 min)
  last_run_at  timestamptz,
  last_result  jsonb,
  updated_at   timestamptz not null default now()
);
alter table erp.site_sync enable row level security;
alter table erp.site_sync force row level security;
create policy tenant_all on erp.site_sync for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.site_sync to erp_app;

