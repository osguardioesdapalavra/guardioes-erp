-- 08/12/2026: cupom do site pode dar desconto no produto E no frete (freteDesc, 0 a 100).
-- Cupons antigos: "frete" = 100; "incluir frete" em porcentagem = a mesma % do produto; senão 0 (regra freteDescDe do site).
alter table erp.coupons add column freight_pct numeric(5,2) not null default 0 check (freight_pct between 0 and 100);
update erp.coupons set freight_pct = case
  when kind = 'frete' then 100
  when includes_freight and kind = 'porcentagem' then least(value, 100)
  else 0 end;
