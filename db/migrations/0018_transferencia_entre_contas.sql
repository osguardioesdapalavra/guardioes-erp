-- 0018 · Transferência entre contas (Entrega 1 do novo financeiro, 24/11).
--
-- Ex.: saque do Mercado Pago para o Banco. Vira DOIS lançamentos já liquidados com o mesmo transfer_id:
-- um "a pagar" saindo da conta de origem e um "a receber" entrando na de destino. Não é receita nem despesa:
-- fica fora das listas de a receber/a pagar e dos totais; só mexe no saldo das contas (extrato).
alter table erp.fin_entries add column transfer_id uuid;
alter table erp.fin_entries add constraint fin_entries_transfer_shape
  check (transfer_id is null or (order_id is null and purchase_id is null and status <> 'aberto'));
create index fin_entries_transfer on erp.fin_entries(org_id, transfer_id) where transfer_id is not null;
-- extrato por conta e lista por mês
create index fin_entries_account_settled on erp.fin_entries(org_id, account_id, settled_on) where status = 'liquidado';
create index fin_entries_due on erp.fin_entries(org_id, due_on) where status = 'aberto';
