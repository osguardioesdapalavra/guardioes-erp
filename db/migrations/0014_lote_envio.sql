-- 0014 · Data prevista de envio do lote de pré-venda (aparece na fila de envios e nos pedidos do lote).
-- Volta: alter table erp.presale_lots drop column ships_on.
alter table erp.presale_lots add column ships_on date;
comment on column erp.presale_lots.ships_on is 'quando os pedidos do lote devem ser despachados (promessa ao cliente)';

