-- «زاویه پنهان» 014 — server-side daily chest + lucky wheel claims (2026-12-10)
--
-- The server picks the prize and enforces the cooldowns on SERVER time. Used by APK 1.3.2+ (versionCode 6)
-- when the player is signed in and online. Older APKs (1.2.0 / 1.3.0 / 1.3.1) never call these functions:
-- for them nothing changes (their chest / wheel coins stay bounded by the 006 balance budget + 013 caps).
--
--   public.zp_claim_daily_chest(p_key, p_day)   once per Tehran day; 7-day cycle (20,30,40,50,60,80,150);
--                                                the day is the server's (the client's p_day is only used for
--                                                the very first server claim, clamped 1..7, so a running streak
--                                                carries over)
--   public.zp_spin_wheel(p_key, p_mode)          p_mode free | video_bonus | ticket | coins
--        free         one per 6 h (server time); refused with error 'cooldown' + next_free_at otherwise
--        video_bonus  at most one per free-spin window; ad-cap per day (reward_config.ads.caps) for credit
--        ticket       allowed; coins credited for at most ticket_credit_per_day spins per Tehran day
--        coins        allowed; never credited (the 150-coin price was paid from the balance already, and no
--                     slice is worth more than the price)
--   Same 12 slices and weights as the app (src/logic/luckyWheel.ts).
--
-- Credited coins go to public.coin_ledger (reason chest:* / wheel:*, ref_key rw:<claim id>), so the cloud-save
-- guard (006) lets the balance grow by them outside the 1000/day gameplay budget. Hearts / clue prizes are
-- applied by the app (013 consumable caps still apply).
-- Idempotent: the same p_key returns the stored result (duplicate = true). Every claim is logged in
-- zp_private.reward_claims; refusals are logged as ac_events (reward_refused) → security feed.
-- Kill switch: reward_config.srv_rewards.enabled = false → functions answer {ok:false, error:'disabled'} and the
-- app falls back to its local behaviour. Rollback: 014_rollback.sql.

begin;

insert into public.reward_config(key, value) values ('srv_rewards', '{
  "enabled": true,
  "chest_rewards": [20, 30, 40, 50, 60, 80, 150],
  "chest_first_day_hint": true,
  "wheel_cooldown_s": 21600,
  "ticket_credit_per_day": 5,
  "coin_spins_per_day": 60,
  "wheel_slices": [
    {"i": 0, "kind": "coins", "amount": 20, "w": 16},
    {"i": 1, "kind": "hearts", "amount": 1, "w": 10},
    {"i": 2, "kind": "coins", "amount": 50, "w": 11},
    {"i": 3, "kind": "empty", "amount": 0, "w": 8},
    {"i": 4, "kind": "clue", "amount": 1, "w": 10},
    {"i": 5, "kind": "coins", "amount": 35, "w": 14},
    {"i": 6, "kind": "coins", "amount": 100, "w": 5},
    {"i": 7, "kind": "hearts", "amount": 2, "w": 6},
    {"i": 8, "kind": "coins", "amount": 25, "w": 13},
    {"i": 9, "kind": "empty", "amount": 0, "w": 8},
    {"i": 10, "kind": "coins", "amount": 75, "w": 6},
    {"i": 11, "kind": "jackpot", "amount": 150, "w": 3}
  ]
}'::jsonb)
on conflict (key) do nothing;

create table if not exists zp_private.reward_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chest_day integer,            -- day (1..7) of the last server chest claim
  chest_last date,              -- Tehran day of the last server chest claim
  wheel_free_at timestamptz,    -- server time of the last free spin
  wheel_bonus_for timestamptz,  -- wheel_free_at of the window whose video bonus was used
  updated_at timestamptz not null default now()
);
revoke all on zp_private.reward_state from public, anon, authenticated;

create table if not exists zp_private.reward_claims (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,           -- chest | wheel
  mode text not null,           -- chest: day<N>; wheel: free | video_bonus | ticket | coins
  claim_key text not null,
  day date not null,            -- Tehran day
  result jsonb not null,
  coins integer not null default 0,
  credited integer not null default 0,
  device text,
  build text,
  created_at timestamptz not null default now(),
  unique (user_id, claim_key)
);
create index if not exists reward_claims_user_day on zp_private.reward_claims(user_id, kind, day);
revoke all on zp_private.reward_claims from public, anon, authenticated;

create or replace function zp_private.next_tehran_midnight_ms() returns bigint
language sql stable set search_path = public, zp_private as $$
  select (extract(epoch from ((zp_private.tehran_day() + 1)::timestamp at time zone 'Asia/Tehran')) * 1000)::bigint
$$;

create or replace function public.zp_claim_daily_chest(p_key text, p_day integer default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := zp_private.cfg('srv_rewards');
  d date := zp_private.tehran_day();
  x jsonb := zp_private.req_ctx();
  rs zp_private.reward_state;
  prev zp_private.reward_claims;
  rewards jsonb;
  dayn int;
  amt int;
  cid bigint;
  res jsonb;
  nxt bigint := zp_private.next_tehran_midnight_ms();
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('reward', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if not coalesce((c->>'enabled')::boolean, false) then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if coalesce(p_key, '') !~ '^[A-Za-z0-9_-]{8,64}$' then return json_build_object('ok', false, 'error', 'bad_key'); end if;
  if zp_private.is_blocked(me) then return json_build_object('ok', false, 'error', 'restricted'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_rewards:' || me::text, 0));

  select * into prev from zp_private.reward_claims where user_id = me and claim_key = p_key;
  if found then
    if prev.kind <> 'chest' then return json_build_object('ok', false, 'error', 'bad_key'); end if;
    return (prev.result || jsonb_build_object('duplicate', true))::json;
  end if;

  rewards := case when jsonb_typeof(c->'chest_rewards') = 'array' and jsonb_array_length(c->'chest_rewards') = 7
                  then c->'chest_rewards' else '[20,30,40,50,60,80,150]'::jsonb end;
  select * into rs from zp_private.reward_state where user_id = me for update;
  if found and rs.chest_last = d then
    insert into zp_private.ac_events(user_id, kind, detail)
    values (me, 'reward_refused', jsonb_build_object('kind', 'chest', 'why', 'already_claimed', 'day', rs.chest_day));
    return json_build_object('ok', false, 'error', 'already_claimed', 'day', rs.chest_day,
                             'coins', (rewards->>(rs.chest_day - 1))::int, 'next_reset_at', nxt);
  end if;
  if found and rs.chest_day between 1 and 7 then
    dayn := case when rs.chest_day >= 7 then 1 else rs.chest_day + 1 end;
  elsif coalesce((c->>'chest_first_day_hint')::boolean, true) and p_day between 1 and 7 then
    dayn := p_day;
  else
    dayn := 1;
  end if;
  amt := greatest(0, least(coalesce((rewards->>(dayn - 1))::int, 0), 1000));

  insert into zp_private.reward_state(user_id, chest_day, chest_last, updated_at) values (me, dayn, d, now())
  on conflict (user_id) do update set chest_day = excluded.chest_day, chest_last = excluded.chest_last, updated_at = now();

  insert into zp_private.reward_claims(user_id, kind, mode, claim_key, day, result, coins, credited, device, build)
  values (me, 'chest', 'day' || dayn, p_key, d, '{}'::jsonb, amt, amt, left(x->>'device', 64), left(x->>'build', 24))
  returning id into cid;
  if amt > 0 then
    insert into coin_ledger(user_id, delta, reason, ref_key, meta)
    values (me, amt, 'chest:day' || dayn, 'rw:' || cid, jsonb_build_object('day', dayn))
    on conflict (ref_key) do nothing;
  end if;
  res := jsonb_build_object('ok', true, 'day', dayn, 'coins', amt, 'credited', amt, 'next_reset_at', nxt,
                            'next_day', case when dayn >= 7 then 1 else dayn + 1 end);
  update zp_private.reward_claims set result = res where id = cid;
  return res::json;
end $$;

create or replace function public.zp_spin_wheel(p_key text, p_mode text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := zp_private.cfg('srv_rewards');
  d date := zp_private.tehran_day();
  x jsonb := zp_private.req_ctx();
  cd interval := make_interval(secs => greatest(60, coalesce((c->>'wheel_cooldown_s')::int, 21600)));
  rs zp_private.reward_state;
  prev zp_private.reward_claims;
  slices jsonb;
  total int;
  roll numeric;
  s jsonb;
  pick jsonb;
  amt int; pk text;
  credit int := 0;
  n int;
  cap int;
  cid bigint;
  res jsonb;
  next_free bigint;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('reward', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if not coalesce((c->>'enabled')::boolean, false) then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if coalesce(p_key, '') !~ '^[A-Za-z0-9_-]{8,64}$' then return json_build_object('ok', false, 'error', 'bad_key'); end if;
  if p_mode is null or p_mode not in ('free', 'video_bonus', 'ticket', 'coins') then
    return json_build_object('ok', false, 'error', 'bad_mode');
  end if;
  if zp_private.is_blocked(me) then return json_build_object('ok', false, 'error', 'restricted'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_rewards:' || me::text, 0));

  select * into prev from zp_private.reward_claims where user_id = me and claim_key = p_key;
  if found then
    if prev.kind <> 'wheel' then return json_build_object('ok', false, 'error', 'bad_key'); end if;
    return (prev.result || jsonb_build_object('duplicate', true))::json;
  end if;

  insert into zp_private.reward_state(user_id) values (me) on conflict (user_id) do nothing;
  select * into rs from zp_private.reward_state where user_id = me for update;
  next_free := case when rs.wheel_free_at is null then 0
                    else (extract(epoch from rs.wheel_free_at + cd) * 1000)::bigint end;

  if p_mode = 'free' then
    if rs.wheel_free_at is not null and rs.wheel_free_at + cd > now() then
      insert into zp_private.ac_events(user_id, kind, detail)
      values (me, 'reward_refused', jsonb_build_object('kind', 'wheel', 'mode', p_mode, 'why', 'cooldown',
              'left_s', extract(epoch from rs.wheel_free_at + cd - now())::int));
      return json_build_object('ok', false, 'error', 'cooldown', 'next_free_at', next_free);
    end if;
    update zp_private.reward_state set wheel_free_at = now(), updated_at = now() where user_id = me
    returning * into rs;
    next_free := (extract(epoch from rs.wheel_free_at + cd) * 1000)::bigint;
  elsif p_mode = 'video_bonus' then
    -- one bonus per free-spin window (only checked while the server knows the current window)
    if rs.wheel_free_at is not null and rs.wheel_free_at + cd > now() and rs.wheel_bonus_for = rs.wheel_free_at then
      insert into zp_private.ac_events(user_id, kind, detail)
      values (me, 'reward_refused', jsonb_build_object('kind', 'wheel', 'mode', p_mode, 'why', 'bonus_used'));
      return json_build_object('ok', false, 'error', 'bonus_used', 'next_free_at', next_free);
    end if;
    if rs.wheel_free_at is not null and rs.wheel_free_at + cd > now() then
      update zp_private.reward_state set wheel_bonus_for = rs.wheel_free_at, updated_at = now() where user_id = me;
    end if;
  end if;

  -- weighted pick (same table as the app)
  slices := case when jsonb_typeof(c->'wheel_slices') = 'array' and jsonb_array_length(c->'wheel_slices') = 12
                 then c->'wheel_slices' else null end;
  if slices is null then return json_build_object('ok', false, 'error', 'disabled'); end if;
  select coalesce(sum((e->>'w')::int), 0) into total from jsonb_array_elements(slices) e;
  roll := random() * total;
  for s in select e from jsonb_array_elements(slices) e loop
    roll := roll - (s->>'w')::int;
    if roll <= 0 then pick := s; exit; end if;
  end loop;
  pick := coalesce(pick, slices->0);
  pk := pick->>'kind';
  amt := greatest(0, least(coalesce((pick->>'amount')::int, 0), 1000));

  if pk in ('coins', 'jackpot') and amt > 0 then
    if p_mode = 'free' then
      credit := amt;
    elsif p_mode = 'video_bonus' then
      select count(*) into n from zp_private.reward_claims
       where user_id = me and kind = 'wheel' and mode = 'video_bonus' and day = d and credited > 0;
      cap := coalesce((zp_private.cfg('ads')->'caps'->>'rewarded_wheel_bonus_spin')::int, 6);
      if n < cap then credit := amt; end if;
    elsif p_mode = 'ticket' then
      select count(*) into n from zp_private.reward_claims
       where user_id = me and kind = 'wheel' and mode = 'ticket' and day = d and credited > 0;
      if n < coalesce((c->>'ticket_credit_per_day')::int, 5) then credit := amt; end if;
    end if; -- coins: never credited
  end if;
  if p_mode = 'coins' then
    select count(*) into n from zp_private.reward_claims
     where user_id = me and kind = 'wheel' and mode = 'coins' and day = d;
    if n >= coalesce((c->>'coin_spins_per_day')::int, 60) then
      insert into zp_private.ac_events(user_id, kind, detail)
      values (me, 'reward_refused', jsonb_build_object('kind', 'wheel', 'mode', p_mode, 'why', 'daily_limit', 'n', n));
      return json_build_object('ok', false, 'error', 'daily_limit', 'next_free_at', next_free);
    end if;
  end if;

  insert into zp_private.reward_claims(user_id, kind, mode, claim_key, day, result, coins, credited, device, build)
  values (me, 'wheel', p_mode, p_key, d, '{}'::jsonb,
          case when pk in ('coins', 'jackpot') then amt else 0 end, credit, left(x->>'device', 64), left(x->>'build', 24))
  returning id into cid;
  if credit > 0 then
    insert into coin_ledger(user_id, delta, reason, ref_key, meta)
    values (me, credit, 'wheel:' || p_mode, 'rw:' || cid, jsonb_build_object('slice', (pick->>'i')::int))
    on conflict (ref_key) do nothing;
  end if;
  res := jsonb_build_object('ok', true, 'mode', p_mode, 'slice', (pick->>'i')::int, 'kind', pk, 'amount', amt,
                            'credited', credit, 'next_free_at', next_free);
  update zp_private.reward_claims set result = res where id = cid;
  return res::json;
end $$;

revoke all on function public.zp_claim_daily_chest(text, integer) from public, anon;
revoke all on function public.zp_spin_wheel(text, text) from public, anon;
revoke all on function zp_private.next_tehran_midnight_ms() from public, anon, authenticated;
grant execute on function public.zp_claim_daily_chest(text, integer) to authenticated;
grant execute on function public.zp_spin_wheel(text, text) to authenticated;

commit;
-- end of 014
