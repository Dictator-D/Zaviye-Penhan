-- rollback of 019_name_change_cost.sql: the 016 zp_set_profile (free renames, max 5/day) comes back.
-- Coins already paid for renames stay spent (coin_ledger spend:name_change rows are kept as history).
begin;
drop function if exists public.zp_set_profile(text, text, bigint, text);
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
drop table if exists zp_private.name_payments;
update public.reward_config set value = value - 'name_change_cost' where key = 'profile';
commit;
