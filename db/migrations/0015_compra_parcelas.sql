-- 0015 · Parcelas da compra (pedido do Daniel em 18/11: "na Packster paguei adiantado e só depois veio a nota").
--
-- O XML da NF-e traz as duplicatas (cobr/dup: número, vencimento, valor) e a forma de pagamento (pag).
-- Ao lançar a compra, cada parcela vira um a pagar com o vencimento certo; o frete do CT-e vira um a pagar
-- à parte para a transportadora. Parcelas já pagas (adiantamento, cartão à vista) entram liquidadas.
-- Por isso uma compra passa a ter vários lançamentos: sai o índice único por compra.
-- Volta: dropar as colunas novas e recriar fin_entries_purchase_unique (só se nenhuma compra tiver mais de um lançamento).

alter table erp.purchases add column installments jsonb;      -- [{ "n": "001", "dueOn": "2026-11-05", "amount": "618.26" }]
alter table erp.purchases add column payment_hint text check (payment_hint is null or length(payment_hint) <= 120);
comment on column erp.purchases.installments is 'duplicatas lidas do XML (cobr/dup)';
comment on column erp.purchases.payment_hint is 'forma de pagamento declarada na nota (pag), ex.: Cartão de crédito · à vista';

drop index erp.fin_entries_purchase_unique;
create index fin_entries_purchase_idx on erp.fin_entries(org_id, purchase_id) where purchase_id is not null;

