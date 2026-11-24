-- 0009 · Canais de venda que o Daniel já usa: Shopee, TikTok Shop e ponto de venda (igrejas, postos, farmácias…).
-- Provisório: a Etapa 3 transforma canais num cadastro editável (com taxa e preço por canal) e migra estes valores.
alter type erp.order_channel add value if not exists 'shopee' after 'mercado_livre';
alter type erp.order_channel add value if not exists 'tiktok' after 'shopee';
alter type erp.order_channel add value if not exists 'ponto_venda' after 'tiktok';

