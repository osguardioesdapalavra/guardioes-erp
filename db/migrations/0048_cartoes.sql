-- 0048 · Cartão de crédito com fatura (pedido do Daniel em 26/12, inspirado no Mobills).
--
-- Cartão é uma conta (fin_accounts.kind = 'cartao') com limite, dia de fechamento, dia de vencimento,
-- a conta que paga a fatura e de quem é o cartão (empresa ou pessoal do sócio).
--
-- Compra no cartão = lançamento "a pagar" JÁ LIQUIDADO na conta do cartão, na data da compra (o gasto conta
-- no mês em que foi feito). card_due_on diz em qual fatura ela cai (data de vencimento da fatura).
-- Estorno = "a receber" liquidado no cartão, na mesma lógica. O saldo da conta do cartão fica negativo:
-- é o que a empresa deve ao cartão (ou ao sócio, se o cartão é pessoal).
--
-- Pagar a fatura = transferência da conta pagadora para o cartão (não conta de novo como despesa), com
-- card_due_on nas duas pontas para saber qual fatura foi paga (inteira ou em parte).
alter table erp.fin_accounts drop constraint fin_accounts_kind_check;
alter table erp.fin_accounts add constraint fin_accounts_kind_check
  check (kind in ('banco', 'carteira', 'dinheiro', 'marketplace', 'cartao'));
alter table erp.fin_accounts
  add column card_limit numeric(14,2) check (card_limit is null or card_limit >= 0),
  add column closing_day smallint check (closing_day is null or closing_day between 1 and 31),
  add column due_day smallint check (due_day is null or due_day between 1 and 31),
  add column pay_account_id uuid,
  add column card_owner text check (card_owner is null or card_owner in ('empresa', 'socio')),
  add column brand text check (brand is null or length(brand) <= 30);
alter table erp.fin_accounts add constraint fin_accounts_card_shape
  check (kind <> 'cartao' or (closing_day is not null and due_day is not null and card_owner is not null));

alter table erp.fin_entries add column card_due_on date;
create index fin_entries_card_invoice on erp.fin_entries(org_id, account_id, card_due_on) where card_due_on is not null;

-- linha da nota que é equipamento (impressora, secador…): não entra no estoque, vira despesa "Equipamentos"
alter table erp.purchase_items drop constraint purchase_items_treatment_check;
alter table erp.purchase_items add constraint purchase_items_treatment_check check (treatment in ('estoque', 'despesa', 'equipamento'));
