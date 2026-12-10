-- «زاویه پنهان» 016 — player profile: display name + avatar (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   public.profiles + display_name, display_name_key (normalised, unique), avatar_id, avatar_path,
--                     profile_updated_at, name_changes (rolling day counter)
--   public.zp_get_my_profile()                         own profile (name / avatar / timestamps)
--   public.zp_set_profile(p_name, p_avatar, p_client_ts)
--        p_name   null = keep; 3..20 chars: Persian / Latin letters, digits, _ and ZWNJ; at least one letter;
--                 reserved / impersonation / offensive words refused; unique (case / Arabic-Persian / ZWNJ folded)
--        p_avatar null = keep; 'p01'..'p20' (built-in) or 'photo' (the caller's own Storage object
--                 avatars/<uid>/avatar.webp must exist)
--        refusals: invalid | reserved | taken | rate_limited (name changes per Tehran day) | not_authenticated
--   Storage bucket 'avatars' (public read, 64 KB max, image/webp + image/jpeg); a player may only write
--   objects under their own folder <uid>/.
-- Old APKs never call these functions; nothing they use changes. Rollback: 016_rollback.sql.

begin;

alter table public.profiles add column if not exists display_name text;
alter table public.profiles add column if not exists display_name_key text;
alter table public.profiles add column if not exists avatar_id text;
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists profile_updated_at timestamptz;
alter table public.profiles add column if not exists name_changes jsonb not null default '{}'::jsonb;
create unique index if not exists profiles_display_name_key on public.profiles(display_name_key) where display_name_key is not null;

insert into public.reward_config(key, value) values ('profile', '{
  "name_changes_per_day": 5,
  "reserved": ["admin","administrator","admins","moderator","mod","support","official","system","root","owner","staff",
               "zaviye","zaviyepenhan","zaviyehpenhan","myket","tapsell","hark","developer","dev","bot","null","undefined",
               "ادمین","مدیر","مدیریت","پشتیبانی","پشتیبان","رسمی","سیستم","ناظر","زاویهپنهان","زاویه","توسعهدهنده","مایکت","سازنده"],
  "offensive": ["fuck","shit","bitch","dick","pussy","sex","porn","nigger","kir","kos","koon","jende","kiri","koskesh",
                "کیر","کس","کون","جنده","کسکش","گاییدم","سکس","پورن","حرومزاده","حرامزاده","لاشی","کونی","بیناموس","بیشرف"]
}'::jsonb)
on conflict (key) do nothing;

-- folded key: Arabic ي/ك/ى -> Persian, ZWNJ + _ removed, Latin lower-case, Persian/Arabic digits -> ASCII
create or replace function zp_private.profile_name_key(p text) returns text
language sql immutable set search_path = zp_private as $$
  select lower(translate(coalesce(p, ''),
    'يكى' || '۰۱۲۳۴۵۶۷۸۹' || '٠١٢٣٤٥٦٧٨٩' || chr(8204) || '_',
    'یکی' || '0123456789' || '0123456789'))
$$;

-- null = valid; otherwise the refusal code
create or replace function zp_private.profile_name_problem(p text) returns text
language plpgsql stable security definer set search_path = public, zp_private as $$
declare
  c jsonb := coalesce(zp_private.cfg('profile'), '{}'::jsonb);
  k text := zp_private.profile_name_key(p);
  w text;
begin
  if p is null or char_length(p) < 3 or char_length(p) > 20 then return 'invalid'; end if;
  -- letters: Latin, Arabic block letters used in Persian (no diacritics / tatweel), digits, _ and ZWNJ
  if p !~ ('^[A-Za-z0-9_' || chr(8204) || 'ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی۰-۹٠-٩]+$') then return 'invalid'; end if;
  if p !~ '[A-Za-zءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی]' then return 'invalid'; end if;
  if left(p, 1) = chr(8204) or right(p, 1) = chr(8204) or position(chr(8204) || chr(8204) in p) > 0 then return 'invalid'; end if;
  for w in select jsonb_array_elements_text(coalesce(c->'reserved', '[]'::jsonb)) loop
    if k = zp_private.profile_name_key(w) or (char_length(w) >= 4 and position(zp_private.profile_name_key(w) in k) > 0) then
      return 'reserved';
    end if;
  end loop;
  for w in select jsonb_array_elements_text(coalesce(c->'offensive', '[]'::jsonb)) loop
    if k = zp_private.profile_name_key(w) or (char_length(w) >= 4 and position(zp_private.profile_name_key(w) in k) > 0) then
      return 'reserved';
    end if;
  end loop;
  return null;
end $$;

create or replace function zp_private.profile_json(p public.profiles) returns json
language sql stable set search_path = public, zp_private as $$
  select json_build_object('ok', true, 'name', p.display_name, 'avatar', p.avatar_id, 'photo_path', p.avatar_path,
    'updated_at', case when p.profile_updated_at is null then 0 else (extract(epoch from p.profile_updated_at) * 1000)::bigint end)
$$;

create or replace function public.zp_get_my_profile() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); prof public.profiles;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select * into prof from public.profiles where id = me;
  if not found then return json_build_object('ok', true, 'name', null, 'avatar', null, 'photo_path', null, 'updated_at', 0); end if;
  return zp_private.profile_json(prof);
end $$;

create or replace function public.zp_set_profile(p_name text default null, p_avatar text default null, p_client_ts bigint default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := coalesce(zp_private.cfg('profile'), '{}'::jsonb);
  prof public.profiles;
  nm text := nullif(btrim(p_name), '');
  prob text;
  k text;
  d text := zp_private.tehran_day()::text;
  used int;
  photo text;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('profile', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('profile:' || me, 60, 12) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_profile:' || me::text, 0));
  select * into prof from public.profiles where id = me for update;
  if not found then return json_build_object('ok', false, 'error', 'no_profile'); end if;

  if p_avatar is not null then
    if p_avatar = 'photo' then
      photo := me::text || '/avatar.webp';
      if not exists (select 1 from storage.objects where bucket_id = 'avatars' and name = photo) then
        return json_build_object('ok', false, 'error', 'no_photo');
      end if;
    elsif p_avatar !~ '^p(0[1-9]|1[0-9]|20)$' then
      return json_build_object('ok', false, 'error', 'invalid_avatar');
    end if;
  end if;

  if nm is not null then
    nm := normalize(nm, NFC);
    prob := zp_private.profile_name_problem(nm);
    if prob is not null then return json_build_object('ok', false, 'error', prob); end if;
    k := zp_private.profile_name_key(nm);
    if prof.display_name is distinct from nm then
      used := coalesce((prof.name_changes->>d)::int, 0);
      if used >= coalesce((c->>'name_changes_per_day')::int, 5) then
        return json_build_object('ok', false, 'error', 'rate_limited');
      end if;
      if exists (select 1 from public.profiles where display_name_key = k and id <> me) then
        return json_build_object('ok', false, 'error', 'taken');
      end if;
      update public.profiles set display_name = nm, display_name_key = k,
             name_changes = jsonb_build_object(d, used + 1)
       where id = me;
    end if;
  end if;

  if p_avatar is not null then
    update public.profiles set avatar_id = p_avatar, avatar_path = case when p_avatar = 'photo' then photo else null end where id = me;
  end if;
  update public.profiles set profile_updated_at = now() where id = me returning * into prof;
  return zp_private.profile_json(prof);
exception when unique_violation then
  return json_build_object('ok', false, 'error', 'taken');
end $$;

revoke all on function public.zp_get_my_profile() from public, anon;
revoke all on function public.zp_set_profile(text, text, bigint) from public, anon;
grant execute on function public.zp_get_my_profile() to authenticated;
grant execute on function public.zp_set_profile(text, text, bigint) to authenticated;
revoke all on function zp_private.profile_name_problem(text) from public, anon, authenticated;

-- Storage: small public avatars, each player writes only into their own folder
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 65536, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 65536, allowed_mime_types = array['image/webp', 'image/jpeg'];

drop policy if exists "zp avatars own read" on storage.objects;
create policy "zp avatars own read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "zp avatars own insert" on storage.objects;
create policy "zp avatars own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and name = auth.uid()::text || '/avatar.webp');
drop policy if exists "zp avatars own update" on storage.objects;
create policy "zp avatars own update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and name = auth.uid()::text || '/avatar.webp');
drop policy if exists "zp avatars own delete" on storage.objects;
create policy "zp avatars own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

commit;
