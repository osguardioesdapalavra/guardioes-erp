-- 0026 · Frete real no Financeiro: cada etiqueta comprada no Melhor Envio vira uma despesa paga pela conta
-- "Carteira Melhor Envio" (categoria "Frete de entrega (etiquetas)"); etiqueta cancelada cancela a despesa
-- (o valor volta para a carteira). A recarga da carteira é uma transferência Banco → Carteira Melhor Envio.
-- Volta: drop index + drop column.

alter table erp.fin_entries add column shipment_id uuid;
create unique index fin_entries_shipment_uq on erp.fin_entries(org_id, shipment_id) where shipment_id is not null and status <> 'cancelado';

-- Situação da etiqueta no Melhor Envio (postada / entregue), atualizada pela sincronização de rastreios.
alter table erp.shipments add column me_status text check (me_status is null or length(me_status) <= 30);
alter table erp.shipments add column posted_at timestamptz;
alter table erp.shipments add column delivered_at timestamptz;
alter table erp.shipments add column synced_at timestamptz;

-- Aviso ao cliente por e-mail quando o pedido é enviado (com o rastreio). Desligado até o Daniel ligar.
alter table erp.shipping_settings add column notify_customer boolean not null default false;
