-- rollback of 016_player_profile.sql: removes display names / avatars.
-- APK 1.3.3 then keeps the name + avatar locally only (its profile RPC calls fail softly).
-- Uploaded avatar files are removed together with the bucket.
begin;
drop function if exists public.zp_set_profile(text, text, bigint);
drop function if exists public.zp_get_my_profile();
drop function if exists zp_private.profile_json(public.profiles);
drop function if exists zp_private.profile_name_problem(text);
drop function if exists zp_private.profile_name_key(text);
drop index if exists public.profiles_display_name_key;
alter table public.profiles drop column if exists name_changes;
alter table public.profiles drop column if exists profile_updated_at;
alter table public.profiles drop column if exists avatar_path;
alter table public.profiles drop column if exists avatar_id;
alter table public.profiles drop column if exists display_name_key;
alter table public.profiles drop column if exists display_name;
delete from public.reward_config where key = 'profile';
drop policy if exists "zp avatars own read" on storage.objects;
drop policy if exists "zp avatars own insert" on storage.objects;
drop policy if exists "zp avatars own update" on storage.objects;
drop policy if exists "zp avatars own delete" on storage.objects;
-- uploaded files: removed with the bucket when the storage API allows it (otherwise the empty-policy bucket stays, harmless)
do $$ begin
  delete from storage.objects where bucket_id = 'avatars';
  delete from storage.buckets where id = 'avatars';
exception when others then
  update storage.buckets set public = false where id = 'avatars';
end $$;
commit;
