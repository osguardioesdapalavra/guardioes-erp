-- 0040 · Bonificação no pedido (07/12): itens dados sem custo ao cliente, junto da venda (ex.: 10 Booster Boxes + 1 bonificada).
--   * bonus = true: linha a R$ 0 (fora do total, da meta e da comissão), mas sai do estoque e entra no custo do mês.
--   * ref_price: valor de referência por unidade (o preço da venda), para a nota de remessa em bonificação (CFOP 5910/6910).
--   * O mesmo item pode aparecer vendido e bonificado no mesmo pedido.
-- Volta: apagar as linhas bonus, voltar a unique (org_id, order_id, item_id) e remover as colunas.
alter table erp.order_items add column bonus boolean not null default false,
                            add column ref_price numeric(14,2) check (ref_price is null or ref_price >= 0);
alter table erp.order_items add constraint order_items_bonus_free check (not bonus or (unit_price = 0 and total = 0));
alter table erp.order_items drop constraint order_items_org_id_order_id_item_id_key;
alter table erp.order_items add constraint order_items_org_id_order_id_item_id_bonus_key unique (org_id, order_id, item_id, bonus);
