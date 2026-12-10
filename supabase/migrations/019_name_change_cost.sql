-- «زاویه پنهان» 019 — paid name change (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   reward_config.profile.name_change_cost = 500
--   public.zp_set_profile(p_name, p_avatar, p_client_ts, p_pay_nonce)        (replaces the 3-argument 016 version)
--        * the FIRST name of an account (display_name still empty) is free (onboarding)
--        * changing an existing name costs name_change_cost coins, taken from the cloud save in the SAME transaction
--          as the rename: game_saves.coins + save_data.coins go down, a coin_ledger row (spend:name_change) is written
--          and zp_private.name_payments remembers the nonce. Anything that fails afterwards (name taken in a race,
--          error) rolls the whole call back, so no coins are lost without a rename.
--        * idempotent per p_pay_nonce: the same nonce again answers ok with duplicate:true and the same charge
--          (the app deducts its local balance exactly once per nonce)
--        * refusals: payment_required (no nonce, includes cost) | not_enough_coins (cost, balance) + the 016 ones
--        * avatar changes stay free
--   zp_get_my_profile() additionally answers name_cost.
-- Old APKs (1.2.0–1.3.2) never call these functions. Rollback: 019_rollback.sql.
begin;

update public.reward_config set value = value || '{"name_change_cost": 500}'::jsonb where key = 'profile';

create table if not exists zp_private.name_payments (
  nonce text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  cost int not null,
  old_name text,
  new_name text,
  balance_after int,
  created_at timestamptz not null default now()
);
create index if not exists name_payments_user on zp_private.name_payments(user_id, created_at);
revoke all on table zp_private.name_payments from public, anon, authenticated;

create or replace function public.zp_get_my_profile() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); prof public.profiles;
        cost int := coalesce((zp_private.cfg('profile')->>'name_change_cost')::int, 500);
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select * into prof from public.profiles where id = me;
  if not found then return json_build_object('ok', true, 'name', null, 'avatar', null, 'photo_path', null, 'updated_at', 0, 'name_cost', cost); end if;
  return (zp_private.profile_json(prof)::jsonb || jsonb_build_object('name_cost', cost))::json;
end $$;

drop function if exists public.zp_set_profile(text, text, bigint);

create or replace function public.zp_set_profile(p_name text default null, p_avatar text default null,
                                                 p_client_ts bigint default null, p_pay_nonce text default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := coalesce(zp_private.cfg('profile'), '{}'::jsonb);
  cost int := greatest(coalesce((c->>'name_change_cost')::int, 500), 0);
  prof public.profiles;
  nm text := nullif(btrim(p_name), '');
  prob text;
  k text;
  d text := zp_private.tehran_day()::text;
  used int;
  photo text;
  paid zp_private.name_payments;
  bal int;
  charged int := 0;
  after_ int;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('profile', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('profile:' || me, 60, 12) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_profile:' || me::text, 0));
  select * into prof from public.profiles where id = me for update;
  if not found then return json_build_object('ok', false, 'error', 'no_profile'); end if;

  -- a retried paid rename (response lost): answer the same result, never charge twice
  if p_pay_nonce is not null then
    select * into paid from zp_private.name_payments where nonce = p_pay_nonce;
    if found then
      if paid.user_id <> me then return json_build_object('ok', false, 'error', 'invalid'); end if;
      return (zp_private.profile_json(prof)::jsonb || jsonb_build_object('charged', paid.cost, 'coins', paid.balance_after,
              'nonce', paid.nonce, 'duplicate', true, 'name_cost', cost))::json;
    end if;
  end if;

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
      -- 019: renaming an existing name is paid; the first name is free
      if prof.display_name is not null and cost > 0 then
        if p_pay_nonce is null or p_pay_nonce !~ '^[A-Za-z0-9_-]{8,64}$' then
          return json_build_object('ok', false, 'error', 'payment_required', 'cost', cost);
        end if;
        select coins into bal from public.game_saves where user_id = me for update;
        if not found or coalesce(bal, 0) < cost then
          return json_build_object('ok', false, 'error', 'not_enough_coins', 'cost', cost, 'balance', coalesce(bal, 0));
        end if;
        after_ := bal - cost;
        perform set_config('zp.admin_edit', '1', true);
        update public.game_saves set coins = after_, save_data = jsonb_set(save_data, '{coins}', to_jsonb(after_), true)
         where user_id = me;
        perform set_config('zp.admin_edit', '', true);
        insert into public.coin_ledger(user_id, delta, reason, ref_key, meta)
        values (me, -cost, 'spend:name_change', 'name:' || p_pay_nonce,
                jsonb_build_object('from', prof.display_name, 'to', nm, 'before', bal));
        insert into zp_private.name_payments(nonce, user_id, cost, old_name, new_name, balance_after)
        values (p_pay_nonce, me, cost, prof.display_name, nm, after_);
        charged := cost;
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
  return (zp_private.profile_json(prof)::jsonb || jsonb_build_object('charged', charged, 'name_cost', cost)
          || case when charged > 0 then jsonb_build_object('coins', after_, 'nonce', p_pay_nonce) else '{}'::jsonb end)::json;
exception when unique_violation then
  -- the whole block (charge included) is rolled back
  return json_build_object('ok', false, 'error', 'taken');
end $$;

revoke all on function public.zp_set_profile(text, text, bigint, text) from public, anon;
grant execute on function public.zp_set_profile(text, text, bigint, text) to authenticated;
revoke all on function public.zp_get_my_profile() from public, anon;
grant execute on function public.zp_get_my_profile() to authenticated;

commit;
