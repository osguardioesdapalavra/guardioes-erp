-- 0010 · SKU do anúncio no canal → item do ERP (ex.: Mercado Livre GP-ORIGEM-3UN = KIT-3).
-- A importação de planilhas (Mercado Livre agora; Shopee e TikTok depois) usa esta tabela; anúncio novo é ligado uma vez.
-- Se o SKU do canal for igual ao SKU do ERP, liga sozinho e não precisa estar aqui.
create table erp.channel_skus (
  org_id        uuid not null references erp.organizations(id),
  channel       erp.order_channel not null,
  external_sku  text not null check (length(external_sku) between 1 and 80),
  item_id       uuid not null,
  title         text,                                  -- título do anúncio (só para reconhecer na tela)
  updated_at    timestamptz not null default now(),
  primary key (org_id, channel, external_sku),
  foreign key (org_id, item_id) references erp.items(org_id, id)
);
create index channel_skus_item_idx on erp.channel_skus(org_id, item_id);
alter table erp.channel_skus enable row level security;
alter table erp.channel_skus force row level security;
create policy tenant_all on erp.channel_skus for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update, delete on erp.channel_skus to erp_app;

