-- 0038 · Documentos do pedido (07/12): pedido de venda, termo de consignação, romaneio de entrega e de acerto.
--
--   * Cada documento guarda uma FOTO (data jsonb) do que foi enviado: mudar o pedido depois não altera o que o cliente viu.
--   * O cliente abre por um link com token (sem login), lê e registra "Li e estou de acordo" (aceite eletrônico com nome,
--     documento, data, IP e navegador). O link é o que vai por e-mail/WhatsApp.
--   * Gerar de novo substitui (superseded_at) o anterior do mesmo tipo; nada é apagado.
-- Volta: drop table erp.order_documents.

create table erp.order_documents (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references erp.organizations(id),
  order_id      uuid not null references erp.orders(id),
  settlement_id uuid references erp.consignment_settlements(id),
  kind          text not null check (kind in ('pedido', 'termo', 'romaneio', 'acerto')),
  token         text not null unique check (length(token) >= 32),
  data          jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 200000),
  sent_to       citext,
  sent_at       timestamptz,
  viewed_at     timestamptz,
  accepted_at   timestamptz,
  accepted_name text check (accepted_name is null or length(accepted_name) between 2 and 120),
  accepted_doc  text check (accepted_doc is null or length(accepted_doc) <= 40),
  accepted_ip   text,
  accepted_ua   text,
  superseded_at timestamptz,
  created_by    uuid references erp.users(id),
  created_at    timestamptz not null default now()
);
create index order_documents_order on erp.order_documents(org_id, order_id, kind, created_at desc);

alter table erp.order_documents enable row level security;
alter table erp.order_documents force row level security;
create policy tenant_all on erp.order_documents for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update on erp.order_documents to erp_app;

-- O cliente que abre o link não pertence à organização: ele só enxerga a linha cujo token a aplicação colocou em
-- app.doc_token (set_config local à transação). Sem o token certo, nada aparece.
create policy token_read on erp.order_documents for select using (token = nullif(current_setting('app.doc_token', true), ''));
