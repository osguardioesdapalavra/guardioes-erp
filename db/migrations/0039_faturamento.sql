-- 0039 · Faturamento do pedido (07/12): o pedido faturado nasce sem vencimento; o vencimento vem quando a nota é emitida.
--   * invoice_number / invoiced_on: número e data da nota (emitida no Asaas). O vencimento (payment_due_on) é calculado
--     a partir da data da nota + prazo combinado e só então vira a receber no Financeiro.
-- Volta: alter table erp.orders drop column invoice_number, drop column invoiced_on.
alter table erp.orders add column invoice_number text check (invoice_number is null or length(invoice_number) between 1 and 30),
                       add column invoiced_on date;

-- Pedido faturado confirmado ainda sem nota não tem vencimento: libera a regra "pago ou com vencimento" para a modalidade faturada.
alter table erp.orders drop constraint orders_paid_or_due;
alter table erp.orders add constraint orders_paid_or_due check (
  status in ('aberto', 'cancelado') or paid_at is not null or payment_due_on is not null
  or modality in ('cortesia', 'consignacao', 'faturada'));
