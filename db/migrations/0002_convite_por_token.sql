-- 0002 · Busca de convite pelo token.
-- A função da 0001 rodava como dono, mas FORCE ROW LEVEL SECURITY vale também
-- para o dono, então ela nunca encontrava o convite. Agora:
--   1. uma política libera a leitura do convite cujo hash de token foi informado
--      na sessão (app.invite_token_hash), e só ele;
--   2. a função define esse valor, acha a organização do convite, lê os nomes
--      com o contexto daquela organização e restaura o contexto anterior.

create policy invitations_by_token on erp.invitations for select
  using (token_hash = nullif(current_setting('app.invite_token_hash', true), ''));

create or replace function erp.invitation_by_token(p_token_hash text)
  returns table (id uuid, org_id uuid, org_name text, email citext, role_id uuid,
                 role_name text, expires_at timestamptz, accepted_at timestamptz, revoked_at timestamptz)
  language plpgsql volatile set search_path = erp, pg_temp as
$$
declare
  v_prev_org text := current_setting('app.org_id', true);
  v_inv erp.invitations%rowtype;
begin
  perform set_config('app.invite_token_hash', p_token_hash, true);
  select * into v_inv from erp.invitations i where i.token_hash = p_token_hash;
  perform set_config('app.invite_token_hash', '', true);
  if not found then return; end if;

  perform set_config('app.org_id', v_inv.org_id::text, true);
  return query
    select v_inv.id, v_inv.org_id, o.name, v_inv.email, v_inv.role_id, r.name,
           v_inv.expires_at, v_inv.accepted_at, v_inv.revoked_at
      from erp.organizations o, erp.roles r
     where o.id = v_inv.org_id and r.id = v_inv.role_id;
  perform set_config('app.org_id', coalesce(v_prev_org, ''), true);
end
$$;
-- deixa de ser SECURITY DEFINER: roda com os privilégios (e a RLS) de quem chama

