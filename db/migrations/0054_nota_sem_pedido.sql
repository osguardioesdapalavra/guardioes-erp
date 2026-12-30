-- 0054 · Nota de venda que não é de pedido (teste, nota avulsa): o Daniel marca "não é de pedido" e ela sai da lista
-- de pendências (30/12). Nada é apagado; dá para desfazer.
alter table erp.sales_invoices add column no_order boolean not null default false;
