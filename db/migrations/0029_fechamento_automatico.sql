-- 0029 · Fechamento automático dos Embaixadores (dia 1) e Pix do ERP no Painel do Embaixador.
-- erp.cron_actors(): para a tarefa agendada (sem usuário logado), devolve por organização ativa um membro ativo
-- que pode fechar o mês (finance.manage), preferindo o administrador. Só ids; a tarefa roda com as permissões dessa pessoa.
-- partner_payouts.site_payment_id / site_synced_at: o repasse pago no ERP vira "pagamento" no site (Recebimentos);
-- guarda o id do site para retirar se o pagamento for desfeito. Volta: drop function/colunas.

create or replace function erp.cron_actors()
  returns table (org_id uuid, user_id uuid)
  language sql stable security definer set search_path = erp, pg_temp as
$$
  select distinct on (m.org_id) m.org_id, m.user_id
    from erp.memberships m
    join erp.roles r on r.id = m.role_id and r.org_id = m.org_id
    join erp.organizations o on o.id = m.org_id
   where m.status = 'active' and o.archived_at is null and 'finance.manage' = any(r.permissions)
   order by m.org_id, (r.key = 'admin') desc, m.created_at
$$;
-- a função roda como quem a criou; as tabelas têm RLS forçada, então esse papel (e só ele) ganha leitura nestas três
do $$ begin
  execute format('create policy cron_actors_read on erp.memberships for select to %I using (true)', current_user);
  execute format('create policy cron_actors_read on erp.roles for select to %I using (true)', current_user);
  execute format('create policy cron_actors_read on erp.organizations for select to %I using (true)', current_user);
end $$;
revoke all on function erp.cron_actors() from public;
grant execute on function erp.cron_actors() to erp_app;

alter table erp.partner_payouts add column site_payment_id text check (site_payment_id is null or length(site_payment_id) <= 60);
alter table erp.partner_payouts add column site_synced_at timestamptz;
