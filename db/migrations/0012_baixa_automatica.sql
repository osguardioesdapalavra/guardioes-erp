-- 0012 · Baixa automática do dinheiro de marketplace (pedido do Daniel em 18/11: "os pedidos da pré-venda já foram pagos").
-- Venda paga pelo site (Mercado Pago) ou pelo Mercado Livre: o dinheiro cai sozinho na data de liberação,
-- então o lançamento se liquida sozinho nessa data, na conta do marketplace. Desfazer a baixa desliga isso.
-- Volta: alter table erp.fin_entries drop column auto_settle.

alter table erp.fin_entries add column auto_settle boolean not null default false;
comment on column erp.fin_entries.auto_settle is 'liquida sozinho no vencimento (dinheiro de marketplace); desligado ao desfazer a baixa';

update erp.fin_entries e set auto_settle = true
  from erp.fin_accounts a, erp.orders o
 where a.id = e.account_id and o.id = e.order_id and e.status = 'aberto' and a.kind = 'marketplace' and o.paid_at is not null;

