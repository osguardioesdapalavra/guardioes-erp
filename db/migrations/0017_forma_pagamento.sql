-- 0017 · Forma de pagamento na baixa (pedido do Daniel em 19/11: botão "Pagar" em cada linha, com como foi pago).
--
-- payment_method: Pix, Boleto, Cartão de crédito… (lista na aplicação, texto livre no banco para não travar o futuro).
-- payment_detail: qual banco, qual cartão, nº do comprovante. Os dois só fazem sentido em lançamento liquidado.
alter table erp.fin_entries add column payment_method text check (payment_method is null or length(payment_method) between 2 and 40);
alter table erp.fin_entries add column payment_detail text check (payment_detail is null or length(payment_detail) <= 120);
