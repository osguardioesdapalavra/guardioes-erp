-- 0024 · Integrações por empresa (começa pelo Melhor Envio: frete, etiqueta e rastreio).
-- Uma linha por empresa e provedor. Os tokens do OAuth ficam cifrados (AES-256-GCM) com uma chave que só existe nas
-- variáveis da Netlify: um vazamento do banco não dá acesso à conta do Melhor Envio.
-- Volta: drop table erp.integrations.

create table erp.integrations (
  org_id            uuid not null references erp.organizations(id),
  provider          text not null check (provider in ('melhorenvio')),
  env               text not null check (env in ('producao', 'sandbox')),
  access_token_enc  text not null,
  refresh_token_enc text,
  expires_at        timestamptz,
  account           jsonb not null default '{}',
  connected_by      uuid,
  connected_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (org_id, provider)
);

alter table erp.integrations enable row level security;
alter table erp.integrations force row level security;
create policy tenant_all on erp.integrations for all using (org_id = erp.current_org_id()) with check (org_id = erp.current_org_id());
grant select, insert, update, delete on erp.integrations to erp_app;
