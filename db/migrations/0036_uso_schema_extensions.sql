-- 0036 · Correção (07/12): a 0035 não bastou. O usuário do app (erp_app) não tinha permissão de uso no schema
-- "extensions" (onde o Supabase guarda o citext), então a função do gatilho não compilava. Concede só USAGE
-- (enxergar os tipos e funções; não dá para criar nada lá). Localmente o citext está em public e o comando é inócuo.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    execute 'grant usage on schema extensions to erp_app';
  end if;
end $$;
