-- ✒️ 123ECRITURE — Coffres partagés (vault_members + RLS + RPC partage)
-- Idempotente. Permet de partager un coffre précis avec d'autres comptes
-- (rôle 'editor' ou 'viewer') tout en gardant les autres coffres et les tables
-- par appareil (vault_devices, device_commands, sync_journals,
-- vault_device_inventories) strictement isolés.

-- 1. Table des membres par coffre -------------------------------------------
create table if not exists app_123ecriture.vault_members (
  vault_id uuid not null references app_123ecriture.vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('editor', 'viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);

comment on table app_123ecriture.vault_members is
  '123Ecriture : membres invités sur un coffre partagé (rôle editor ou viewer).';

create index if not exists vault_members_user_vault_idx
  on app_123ecriture.vault_members (user_id, vault_id);

create index if not exists vault_members_invited_by_idx
  on app_123ecriture.vault_members (invited_by)
  where invited_by is not null;

alter table app_123ecriture.vault_members enable row level security;
revoke all on app_123ecriture.vault_members from anon;
grant select, insert, update, delete on app_123ecriture.vault_members to authenticated;

-- 2. Traçabilité de l'auteur de modification sur vault_files ----------------
alter table app_123ecriture.vault_files
  add column if not exists updated_by uuid;

-- 3. Fonctions d'aide sécurisées (anti-récursion RLS, search_path figé) -----
create or replace function app_123ecriture.try_parse_uuid(p_text text)
returns uuid
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when p_text is not null
     and p_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then p_text::uuid
    else null
  end;
$$;

create or replace function app_123ecriture.is_vault_owner(p_vault_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_vault_id is not null
    and (select auth.uid()) is not null
    and exists (
      select 1
      from app_123ecriture.vaults v
      where v.id = p_vault_id
        and v.owner_id = (select auth.uid())
    );
$$;

create or replace function app_123ecriture.vault_owner_id(p_vault_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.owner_id
  from app_123ecriture.vaults v
  where v.id = p_vault_id
    and app_123ecriture.is_vault_member(p_vault_id);
$$;

create or replace function app_123ecriture.is_vault_member(p_vault_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_vault_id is not null
    and (select auth.uid()) is not null
    and (
      exists (
        select 1
        from app_123ecriture.vaults v
        where v.id = p_vault_id
          and v.owner_id = (select auth.uid())
      )
      or exists (
        select 1
        from app_123ecriture.vault_members m
        where m.vault_id = p_vault_id
          and m.user_id = (select auth.uid())
      )
    );
$$;

create or replace function app_123ecriture.can_write_vault(p_vault_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_vault_id is not null
    and (select auth.uid()) is not null
    and (
      exists (
        select 1
        from app_123ecriture.vaults v
        where v.id = p_vault_id
          and v.owner_id = (select auth.uid())
      )
      or exists (
        select 1
        from app_123ecriture.vault_members m
        where m.vault_id = p_vault_id
          and m.user_id = (select auth.uid())
          and m.role = 'editor'
      )
    );
$$;

create or replace function app_123ecriture.assert_vault_writer(p_vault_id uuid)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not app_123ecriture.can_write_vault(p_vault_id) then
    raise exception 'vault not found or write access denied' using errcode = '42501';
  end if;
  v_owner := app_123ecriture.vault_owner_id(p_vault_id);
  if v_owner is null then
    raise exception 'vault not found' using errcode = '42501';
  end if;
  return v_owner;
end;
$$;

-- 4. RPC de gestion des membres (sans exposer auth.users) -------------------
create or replace function app_123ecriture.share_vault_by_email(
  p_vault_id uuid,
  p_email text,
  p_role text default 'editor'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_role text := lower(btrim(coalesce(p_role, 'editor')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_target_id uuid;
  v_target_email text;
  v_created_at timestamptz;
begin
  if v_caller is null then
    raise exception 'Connexion requise pour partager un coffre.' using errcode = '28000';
  end if;
  if v_role not in ('editor', 'viewer') then
    raise exception 'Rôle invalide : choisir editor ou viewer.' using errcode = '22023';
  end if;
  if v_email = '' then
    raise exception 'Adresse e-mail requise.' using errcode = '22023';
  end if;
  if not app_123ecriture.is_vault_owner(p_vault_id) then
    raise exception 'Seul le propriétaire du coffre peut gérer ses membres.' using errcode = '42501';
  end if;

  select u.id, u.email
    into v_target_id, v_target_email
  from auth.users u
  where lower(u.email) = v_email
  limit 1;

  if v_target_id is null then
    raise exception 'Aucun compte trouvé pour cette adresse e-mail. La personne invitée doit d''abord se connecter une fois à 123Écriture.' using errcode = 'P0002';
  end if;
  if v_target_id = v_caller then
    raise exception 'Vous êtes déjà propriétaire de ce coffre.' using errcode = '22023';
  end if;

  insert into app_123ecriture.vault_members (vault_id, user_id, role, invited_by)
  values (p_vault_id, v_target_id, v_role, v_caller)
  on conflict (vault_id, user_id) do update
    set role = excluded.role,
        invited_by = excluded.invited_by
  returning created_at into v_created_at;

  return jsonb_build_object(
    'vault_id', p_vault_id,
    'user_id', v_target_id,
    'email', v_target_email,
    'role', v_role,
    'created_at', v_created_at
  );
end;
$$;

create or replace function app_123ecriture.list_vault_members(p_vault_id uuid)
returns table (
  user_id uuid,
  email text,
  role text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if not app_123ecriture.is_vault_member(p_vault_id) then
    raise exception 'Accès refusé à ce coffre.' using errcode = '42501';
  end if;

  return query
  select m.user_id, u.email::text, m.role, m.created_at
  from app_123ecriture.vault_members m
  join auth.users u on u.id = m.user_id
  where m.vault_id = p_vault_id
  order by m.created_at asc;
end;
$$;

create or replace function app_123ecriture.remove_vault_member(
  p_vault_id uuid,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_deleted integer := 0;
begin
  if v_caller is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if p_user_id is null then
    raise exception 'Identifiant membre requis.' using errcode = '22023';
  end if;
  if v_caller <> p_user_id and not app_123ecriture.is_vault_owner(p_vault_id) then
    raise exception 'Seul le propriétaire du coffre ou le membre lui-même peut retirer cet accès.' using errcode = '42501';
  end if;

  delete from app_123ecriture.vault_members
  where vault_id = p_vault_id
    and user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function app_123ecriture.try_parse_uuid(text) from public, anon;
revoke all on function app_123ecriture.is_vault_owner(uuid) from public, anon;
revoke all on function app_123ecriture.vault_owner_id(uuid) from public, anon;
revoke all on function app_123ecriture.is_vault_member(uuid) from public, anon;
revoke all on function app_123ecriture.can_write_vault(uuid) from public, anon;
revoke all on function app_123ecriture.assert_vault_writer(uuid) from public, anon;
revoke all on function app_123ecriture.share_vault_by_email(uuid, text, text) from public, anon;
revoke all on function app_123ecriture.list_vault_members(uuid) from public, anon;
revoke all on function app_123ecriture.remove_vault_member(uuid, uuid) from public, anon;

grant execute on function app_123ecriture.try_parse_uuid(text) to authenticated;
grant execute on function app_123ecriture.is_vault_owner(uuid) to authenticated;
grant execute on function app_123ecriture.vault_owner_id(uuid) to authenticated;
grant execute on function app_123ecriture.is_vault_member(uuid) to authenticated;
grant execute on function app_123ecriture.can_write_vault(uuid) to authenticated;
grant execute on function app_123ecriture.assert_vault_writer(uuid) to authenticated;
grant execute on function app_123ecriture.share_vault_by_email(uuid, text, text) to authenticated;
grant execute on function app_123ecriture.list_vault_members(uuid) to authenticated;
grant execute on function app_123ecriture.remove_vault_member(uuid, uuid) to authenticated;

-- 5. Mise à jour des RPC d'écriture et du trigger serveur pour les éditeurs --
create or replace function app_123ecriture.vault_files_server_stamp()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := now();
  if new.updated_by is null then
    new.updated_by := (select auth.uid());
  end if;
  if tg_op = 'INSERT' then
    new.version := 1;
    return new;
  end if;
  if new.version is not distinct from old.version
     and (new.content_hash is distinct from old.content_hash
          or new.storage_object_path is distinct from old.storage_object_path
          or new.deleted is distinct from old.deleted
          or new.rel_path is distinct from old.rel_path) then
    new.version := old.version + 1;
  elsif new.version < old.version then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
revoke all on function app_123ecriture.vault_files_server_stamp() from public, anon, authenticated;

create or replace function app_123ecriture.push_file(
  p_vault_id uuid,
  p_rel_path text,
  p_expected_version bigint,
  p_content_hash text,
  p_size_bytes integer,
  p_storage_path text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_owner_id uuid := app_123ecriture.assert_vault_writer(p_vault_id);
  v_actor uuid := (select auth.uid());
  v_cur app_123ecriture.vault_files%rowtype;
begin
  if p_storage_path is null or left(p_storage_path, length(p_vault_id::text) + 1) <> p_vault_id::text || '/' then
    raise exception 'storage path outside vault' using errcode = '22023';
  end if;

  if p_expected_version is null then
    insert into app_123ecriture.vault_files (
      vault_id, owner_id, updated_by, rel_path, content_hash, size_bytes, storage_object_path, deleted
    ) values (
      p_vault_id, v_owner_id, v_actor, p_rel_path, p_content_hash, p_size_bytes, p_storage_path, false
    )
    on conflict (vault_id, rel_path) do nothing;
  else
    update app_123ecriture.vault_files
       set content_hash = p_content_hash,
           size_bytes = p_size_bytes,
           storage_object_path = p_storage_path,
           updated_by = v_actor,
           version = version + 1
     where vault_id = p_vault_id
       and rel_path = p_rel_path
       and version = p_expected_version
       and deleted = false;
  end if;
  if found then
    return app_123ecriture.lock_result(true, p_vault_id, p_rel_path);
  end if;

  select * into v_cur from app_123ecriture.vault_files
   where vault_id = p_vault_id and rel_path = p_rel_path;
  return app_123ecriture.lock_result(
    found and not v_cur.deleted and v_cur.content_hash = p_content_hash,
    p_vault_id, p_rel_path
  );
end;
$$;
revoke all on function app_123ecriture.push_file(uuid, text, bigint, text, integer, text) from public, anon;
grant execute on function app_123ecriture.push_file(uuid, text, bigint, text, integer, text) to authenticated;

create or replace function app_123ecriture.tombstone_file(
  p_vault_id uuid,
  p_rel_path text,
  p_expected_version bigint,
  p_device_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_owner_id uuid := app_123ecriture.assert_vault_writer(p_vault_id);
  v_actor uuid := (select auth.uid());
  v_cur app_123ecriture.vault_files%rowtype;
begin
  perform v_owner_id;
  update app_123ecriture.vault_files
     set deleted = true,
         deleted_by_device = left(nullif(btrim(p_device_id), ''), 200),
         updated_by = v_actor,
         version = version + 1
   where vault_id = p_vault_id
     and rel_path = p_rel_path
     and deleted = false
     and (p_expected_version is null or version = p_expected_version);
  if found then
    return app_123ecriture.lock_result(true, p_vault_id, p_rel_path);
  end if;
  select * into v_cur from app_123ecriture.vault_files
   where vault_id = p_vault_id and rel_path = p_rel_path;
  return app_123ecriture.lock_result(not found or v_cur.deleted, p_vault_id, p_rel_path);
end;
$$;
revoke all on function app_123ecriture.tombstone_file(uuid, text, bigint, text) from public, anon;
grant execute on function app_123ecriture.tombstone_file(uuid, text, bigint, text) to authenticated;

create or replace function app_123ecriture.restore_file(
  p_vault_id uuid,
  p_rel_path text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_owner_id uuid := app_123ecriture.assert_vault_writer(p_vault_id);
  v_actor uuid := (select auth.uid());
  v_n integer;
begin
  perform v_owner_id;
  perform set_config('app_123ecriture.allow_restore', 'on', true);
  update app_123ecriture.vault_files
     set deleted = false,
         updated_by = v_actor,
         version = version + 1
   where vault_id = p_vault_id
     and rel_path = p_rel_path
     and deleted = true;
  get diagnostics v_n = row_count;
  perform set_config('app_123ecriture.allow_restore', 'off', true);
  if v_n > 0 then
    return app_123ecriture.lock_result(true, p_vault_id, p_rel_path);
  end if;
  if not exists (
    select 1 from app_123ecriture.vault_files where vault_id = p_vault_id and rel_path = p_rel_path
  ) then
    return jsonb_build_object('ok', true, 'conflict', false, 'current_version', null, 'current_hash', null, 'deleted', false);
  end if;
  return app_123ecriture.lock_result(false, p_vault_id, p_rel_path);
end;
$$;
revoke all on function app_123ecriture.restore_file(uuid, text) from public, anon;
grant execute on function app_123ecriture.restore_file(uuid, text) to authenticated;

create or replace function app_123ecriture.push_folder_markers(p_vault_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path to 'pg_catalog', 'public'
as $$
declare
  v_owner_id uuid := app_123ecriture.assert_vault_writer(p_vault_id);
  v_actor uuid := (select auth.uid());
  v_item jsonb;
  v_path text;
  v_storage text;
  v_out jsonb := '[]'::jsonb;
  v_ok boolean;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'p_items: tableau de 500 éléments au plus' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_path := v_item->>'rel_path';
    v_storage := v_item->>'storage_path';
    if v_path is null or right(v_path, 20) <> '.123ecriture-dossier' then
      raise exception 'not a folder marker: %', v_path using errcode = '22023';
    end if;
    if v_storage is null or left(v_storage, length(p_vault_id::text) + 1) <> p_vault_id::text || '/' then
      raise exception 'storage path outside vault' using errcode = '22023';
    end if;
    insert into app_123ecriture.vault_files (vault_id, owner_id, updated_by, rel_path, content_hash, size_bytes, storage_object_path, deleted)
    values (p_vault_id, v_owner_id, v_actor, v_path, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 0, v_storage, false)
    on conflict (vault_id, rel_path) do nothing;
    if found then
      v_ok := true;
    else
      select not deleted into v_ok from app_123ecriture.vault_files where vault_id = p_vault_id and rel_path = v_path;
    end if;
    v_out := v_out || jsonb_build_object('rel_path', v_path, 'ok', coalesce(v_ok, false));
  end loop;
  return v_out;
end;
$$;
revoke all on function app_123ecriture.push_folder_markers(uuid, jsonb) from public, anon;
grant execute on function app_123ecriture.push_folder_markers(uuid, jsonb) to authenticated;

-- 6. Politiques RLS mises à jour --------------------------------------------
-- vaults
drop policy if exists "vaults: owner select" on app_123ecriture.vaults;
drop policy if exists "vaults: owner insert" on app_123ecriture.vaults;
drop policy if exists "vaults: owner update" on app_123ecriture.vaults;
drop policy if exists "vaults: owner delete" on app_123ecriture.vaults;
drop policy if exists "vaults: member select" on app_123ecriture.vaults;

create policy "vaults: member select" on app_123ecriture.vaults
  for select to authenticated
  using (owner_id = (select auth.uid()) or app_123ecriture.is_vault_member(id));

create policy "vaults: owner insert" on app_123ecriture.vaults
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "vaults: owner update" on app_123ecriture.vaults
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "vaults: owner delete" on app_123ecriture.vaults
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- vault_members
drop policy if exists "vault_members: owner or self select" on app_123ecriture.vault_members;
drop policy if exists "vault_members: owner insert" on app_123ecriture.vault_members;
drop policy if exists "vault_members: owner update" on app_123ecriture.vault_members;
drop policy if exists "vault_members: owner or self delete" on app_123ecriture.vault_members;

create policy "vault_members: owner or self select" on app_123ecriture.vault_members
  for select to authenticated
  using (user_id = (select auth.uid()) or app_123ecriture.is_vault_owner(vault_id));

create policy "vault_members: owner insert" on app_123ecriture.vault_members
  for insert to authenticated
  with check (app_123ecriture.is_vault_owner(vault_id));

create policy "vault_members: owner update" on app_123ecriture.vault_members
  for update to authenticated
  using (app_123ecriture.is_vault_owner(vault_id))
  with check (app_123ecriture.is_vault_owner(vault_id));

create policy "vault_members: owner or self delete" on app_123ecriture.vault_members
  for delete to authenticated
  using (user_id = (select auth.uid()) or app_123ecriture.is_vault_owner(vault_id));

-- vault_files
drop policy if exists "vault_files: owner select" on app_123ecriture.vault_files;
drop policy if exists "vault_files: owner insert" on app_123ecriture.vault_files;
drop policy if exists "vault_files: owner update" on app_123ecriture.vault_files;
drop policy if exists "vault_files: owner delete" on app_123ecriture.vault_files;
drop policy if exists "vault_files: member select" on app_123ecriture.vault_files;
drop policy if exists "vault_files: writer insert" on app_123ecriture.vault_files;
drop policy if exists "vault_files: writer update" on app_123ecriture.vault_files;
drop policy if exists "vault_files: writer delete" on app_123ecriture.vault_files;

create policy "vault_files: member select" on app_123ecriture.vault_files
  for select to authenticated
  using (app_123ecriture.is_vault_member(vault_id));

create policy "vault_files: writer insert" on app_123ecriture.vault_files
  for insert to authenticated
  with check (
    app_123ecriture.can_write_vault(vault_id)
    and owner_id = app_123ecriture.vault_owner_id(vault_id)
  );

create policy "vault_files: writer update" on app_123ecriture.vault_files
  for update to authenticated
  using (app_123ecriture.can_write_vault(vault_id))
  with check (
    app_123ecriture.can_write_vault(vault_id)
    and owner_id = app_123ecriture.vault_owner_id(vault_id)
  );

create policy "vault_files: writer delete" on app_123ecriture.vault_files
  for delete to authenticated
  using (app_123ecriture.can_write_vault(vault_id));

-- vault_file_versions
drop policy if exists "vault_file_versions: owner select" on app_123ecriture.vault_file_versions;
drop policy if exists "vault_file_versions: member select" on app_123ecriture.vault_file_versions;
drop policy if exists "vault_file_versions: writer insert" on app_123ecriture.vault_file_versions;
drop policy if exists "vault_file_versions: writer update" on app_123ecriture.vault_file_versions;
drop policy if exists "vault_file_versions: writer delete" on app_123ecriture.vault_file_versions;

create policy "vault_file_versions: member select" on app_123ecriture.vault_file_versions
  for select to authenticated
  using (app_123ecriture.is_vault_member(vault_id));

create policy "vault_file_versions: writer insert" on app_123ecriture.vault_file_versions
  for insert to authenticated
  with check (
    app_123ecriture.can_write_vault(vault_id)
    and user_id = app_123ecriture.vault_owner_id(vault_id)
  );

create policy "vault_file_versions: writer update" on app_123ecriture.vault_file_versions
  for update to authenticated
  using (app_123ecriture.can_write_vault(vault_id))
  with check (
    app_123ecriture.can_write_vault(vault_id)
    and user_id = app_123ecriture.vault_owner_id(vault_id)
  );

create policy "vault_file_versions: writer delete" on app_123ecriture.vault_file_versions
  for delete to authenticated
  using (app_123ecriture.can_write_vault(vault_id));

-- storage.objects (bucket 123ecriture-vaults)
drop policy if exists "123ecriture_vaults_owner_all" on storage.objects;
drop policy if exists "123ecriture: owner select objects" on storage.objects;
drop policy if exists "123ecriture: owner insert objects" on storage.objects;
drop policy if exists "123ecriture: owner update objects" on storage.objects;
drop policy if exists "123ecriture: owner delete objects" on storage.objects;
drop policy if exists "123ecriture: member select objects" on storage.objects;
drop policy if exists "123ecriture: writer insert objects" on storage.objects;
drop policy if exists "123ecriture: writer update objects" on storage.objects;
drop policy if exists "123ecriture: writer delete objects" on storage.objects;

create policy "123ecriture: member select objects" on storage.objects
  for select to authenticated
  using (
    bucket_id = '123ecriture-vaults'
    and app_123ecriture.is_vault_member(app_123ecriture.try_parse_uuid((storage.foldername(name))[1]))
  );

create policy "123ecriture: writer insert objects" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = '123ecriture-vaults'
    and app_123ecriture.can_write_vault(app_123ecriture.try_parse_uuid((storage.foldername(name))[1]))
  );

create policy "123ecriture: writer update objects" on storage.objects
  for update to authenticated
  using (
    bucket_id = '123ecriture-vaults'
    and app_123ecriture.can_write_vault(app_123ecriture.try_parse_uuid((storage.foldername(name))[1]))
  )
  with check (
    bucket_id = '123ecriture-vaults'
    and app_123ecriture.can_write_vault(app_123ecriture.try_parse_uuid((storage.foldername(name))[1]))
  );

create policy "123ecriture: writer delete objects" on storage.objects
  for delete to authenticated
  using (
    bucket_id = '123ecriture-vaults'
    and app_123ecriture.can_write_vault(app_123ecriture.try_parse_uuid((storage.foldername(name))[1]))
  );
