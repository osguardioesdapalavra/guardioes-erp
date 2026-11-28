-- 0021 · Ficha técnica por máquina: o mesmo Guardião pode ter uma ficha na A1 (com AMS, descarte) e outra na Snapmaker U1
-- (4 bicos, sem descarte), cada uma com suas gramas, cores e tempo. Uma delas é a "padrão" (usada pelo PCP).
-- Antes: uma ficha por peça (PK org_id, item_id). Agora: id próprio, única por (peça, impressora), e uma padrão por peça.
-- As cores passam a pertencer à ficha (profile_id), não mais à peça.
-- Volta: só se cada peça tiver uma ficha (apagar as extras, voltar as chaves).

alter table erp.print_profile_filaments drop constraint print_profile_filaments_org_id_item_id_fkey;

alter table erp.print_profiles add column id uuid not null default gen_random_uuid();
alter table erp.print_profiles add column is_default boolean not null default true;
alter table erp.print_profiles drop constraint print_profiles_pkey;
alter table erp.print_profiles add primary key (id);
alter table erp.print_profiles add constraint print_profiles_org_id_id_key unique (org_id, id);
create unique index print_profiles_item_printer_uq on erp.print_profiles(org_id, item_id, coalesce(printer_id, '00000000-0000-0000-0000-000000000000'::uuid));
create unique index print_profiles_default_uq on erp.print_profiles(org_id, item_id) where is_default;
create index print_profiles_item_idx on erp.print_profiles(org_id, item_id);

alter table erp.print_profile_filaments add column profile_id uuid;
-- a RLS forçada esconderia as linhas do dono da tabela durante o preenchimento: desliga só aqui
alter table erp.print_profile_filaments no force row level security;
alter table erp.print_profiles no force row level security;
update erp.print_profile_filaments f set profile_id = p.id from erp.print_profiles p where p.org_id = f.org_id and p.item_id = f.item_id;
delete from erp.print_profile_filaments where profile_id is null;
alter table erp.print_profile_filaments force row level security;
alter table erp.print_profiles force row level security;
alter table erp.print_profile_filaments alter column profile_id set not null;
alter table erp.print_profile_filaments drop constraint print_profile_filaments_pkey;
alter table erp.print_profile_filaments drop constraint print_profile_filaments_org_id_item_id_slot_key;
alter table erp.print_profile_filaments add primary key (profile_id, filament_item_id);
alter table erp.print_profile_filaments add constraint print_profile_filaments_profile_slot_key unique (profile_id, slot);
alter table erp.print_profile_filaments add constraint print_profile_filaments_profile_fkey
  foreign key (org_id, profile_id) references erp.print_profiles(org_id, id) on delete cascade;
create index print_profile_filaments_item_idx on erp.print_profile_filaments(org_id, item_id);

grant delete on erp.print_profiles to erp_app;
