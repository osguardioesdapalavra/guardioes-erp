-- 0058 · Carteira do vendedor (31/12/2026). Nova permissão "crm.team" = ver a carteira de toda a equipe.
-- Quem não tem (o papel Vendedor) só enxerga e mexe nos clientes ligados ao cadastro de vendedor dele (sellers.user_id),
-- e entra direto no CRM: pedidos que ele tira vão como rascunho para o escritório confirmar.
-- Papéis que já viam o CRM continuam vendo tudo (ganham crm.team); o Vendedor perde as telas do ERP (pedidos, clientes, catálogo).
update erp.roles set permissions = array_append(permissions, 'crm.team'), updated_at = now()
 where key <> 'vendedor' and 'crm.read' = any(permissions) and not ('crm.team' = any(permissions));

update erp.roles set permissions = array['org.read', 'crm.read', 'crm.manage'],
       description = 'Só o CRM: a própria carteira, visitas, pedidos para o escritório confirmar e as próprias vendas.', updated_at = now()
 where key = 'vendedor';

-- um login liga a no máximo um vendedor
create unique index if not exists sellers_user_uniq on erp.sellers (org_id, user_id) where user_id is not null;
