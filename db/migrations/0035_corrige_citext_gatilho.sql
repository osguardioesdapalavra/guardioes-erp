-- 0035 · Correção (07/12): a importação do Mercado Livre falhou com "type citext does not exist".
-- A função que liga o pedido ao cliente (0032) declara uma variável citext; em produção o citext fica no schema
-- "extensions" e a conexão do app não o enxerga dentro da função. Fixa o search_path das funções dos gatilhos.
alter function erp.customer_for(uuid, text, text, text, text, jsonb, text) set search_path = erp, public, extensions;
alter function erp.order_customer() set search_path = erp, public, extensions;
alter function erp.order_seller() set search_path = erp, public, extensions;
