-- Tipo de cliente (09/12/2026): Lojista (revende) ou Consumidor final (site, Mercado Livre, marketplaces, redes sociais).
-- Todo lojista aparece em Comercial › Revendedores, tenha vindo do cadastro do site ou sido cadastrado direto no ERP.
-- Só classifica; não muda preço, pedido nem estoque.
alter table erp.customers add column reseller boolean not null default false;

update erp.customers c set reseller = true
 where c.person = 'pj' or c.portal_enabled or c.consign_approved or c.credit_approved or c.default_modality <> 'venda'
    or exists (select 1 from erp.orders o where o.customer_id = c.id and o.channel in ('revenda', 'ponto_venda', 'portal'))
    or exists (select 1 from erp.reseller_applications a where a.customer_id = c.id and a.status = 'aprovado');

-- Vira lojista sozinho quando: liga o portal, libera faturado/consignado, compra normalmente faturado/consignado…
-- (no cadastro novo, empresa já vem marcada como Lojista na tela; dá para trocar)
create function erp.customer_reseller_flag() returns trigger language plpgsql as $$
begin
  if new.portal_enabled or new.consign_approved or new.credit_approved or new.default_modality <> 'venda' then new.reseller := true; end if;
  return new;
end $$;
create trigger customers_reseller_flag before insert or update on erp.customers for each row execute function erp.customer_reseller_flag();

-- …ou faz um pedido de revenda, consignado (ponto de venda) ou pelo portal.
create function erp.order_reseller_flag() returns trigger language plpgsql security definer set search_path = erp, pg_temp as $$
begin
  if new.customer_id is not null and new.channel in ('revenda', 'ponto_venda', 'portal') then
    update erp.customers set reseller = true where id = new.customer_id and org_id = new.org_id and not reseller;
  end if;
  return new;
end $$;
create trigger orders_reseller_flag after insert or update of customer_id, channel on erp.orders for each row execute function erp.order_reseller_flag();
