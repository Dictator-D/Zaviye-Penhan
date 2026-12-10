-- 009_anti_tamper.sql — server-side anti-tamper, security feed, Lock / Kick / Hard-Block (docs/security-anti-tamper.md)
--
-- Works with the shipped APKs (vc ≤ 5) without a new build:
--   * every gated player write (cloud save, claim, ad reward, gift code, referral, Telegram link, sign-in profile)
--     first runs zp_private.sec_gate_core(): revoked session (kick) → 401, account lock / device lock → 423 (lock JSON)
--     or 503 (network-style) — status set with PostgREST `response.status`, so the refusal + its log row commit
--   * detections (tampered save payload, impossible solve rate, bot-speed questions, bursts, rate limits, replays from
--     the Worker, forged receipts …) are written to zp_private.sec_events and auto-flag users (zp_private.sec_flags)
--   * DEFAULT = SHADOW / LOG-ONLY: strict mode is off everywhere, auto-lock is off. Only admin actions lock.
-- No secrets in this file. Idempotent (safe to re-run).

create schema if not exists zp_private;

-- ---------------------------------------------------------------------------
-- Config (reward_config is not readable by players: RLS on, no policy)
-- ---------------------------------------------------------------------------
insert into public.reward_config(key, value) values ('security', '{
  "strict": {"global": false, "builds": {}},
  "lock_response": "json",
  "lock_message": "حساب شما به دلیل نقض قوانین بازی قفل شده است.",
  "auto_flag": true, "flag_score": 30, "flag_window_days": 7,
  "auto_lock": false, "auto_lock_score": 120, "auto_lock_minutes": 1440,
  "weights": {"low": 2, "medium": 10, "high": 40},
  "solve": {"min_case_seconds": 20, "min_question_gap_ms": 1200, "fast_gap_count": 3, "max_new_solves_per_save": 5,
            "min_seconds_per_new_solve": 45, "max_case_id": 100000, "fresh_max_solved": 15, "xp_per_case": 300, "xp_slack": 2000},
  "rl": {"save_per_min": 40, "rpc_per_min": 30, "claim_per_min": 12, "signin_per_min": 10, "ad_per_min": 10,
         "play_per_min": 30, "session_per_min": 150, "device_per_min": 150, "ip_per_min": 300,
         "device_accounts_per_day": 4, "event_per_kind_hour": 30}
}'::jsonb) on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists zp_private.sec_salt (id int primary key default 1 check (id = 1), salt text not null);
insert into zp_private.sec_salt(id, salt) values (1, encode(extensions.gen_random_bytes(16), 'hex')) on conflict do nothing;

create table if not exists zp_private.sec_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid,
  session_id text,
  device_id text,
  ip_hash text,
  build text,                 -- acv0 (≤1.2) | acv1 (1.3.0 / 1.3.1) | vc<N> (future APK header) | null
  kind text not null,
  severity smallint not null default 1,   -- 1 low, 2 medium, 3 high
  score int not null default 0,
  source text not null default 'db',      -- db | worker | ac (mirror of ac_events)
  route text,
  action text not null default 'logged',  -- logged | refused | locked
  detail jsonb
);
create index if not exists sec_events_at on zp_private.sec_events(at desc);
create index if not exists sec_events_user on zp_private.sec_events(user_id, at desc);
create index if not exists sec_events_device on zp_private.sec_events(device_id, at desc) where device_id is not null;
create index if not exists sec_events_kind on zp_private.sec_events(kind, at desc);

create table if not exists zp_private.sec_flags (
  user_id uuid primary key references auth.users(id) on delete cascade,
  score int not null default 0,
  events int not null default 0,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  last_kind text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'cleared')),
  cleared_at timestamptz,
  note text,
  reviewed_by uuid,
  reviewed_at timestamptz
);

create table if not exists zp_private.account_locks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  level text not null check (level in ('lock', 'block')),
  reason text,
  until timestamptz,                       -- null = until unlocked
  source text not null default 'admin' check (source in ('admin', 'auto', 'device')),
  inherited_from uuid,                     -- device lock: the account whose lock covered this device
  device_id text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists zp_private.device_locks (
  device_id text primary key,
  level text not null check (level in ('lock', 'block')),
  reason text,
  until timestamptz,
  source_user uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists device_locks_source on zp_private.device_locks(source_user);

create table if not exists zp_private.user_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  seen int not null default 1,
  ip_hash text,
  ua_hash text,
  primary key (user_id, device_id)
);
create index if not exists user_devices_device on zp_private.user_devices(device_id, last_at desc);

create table if not exists zp_private.session_kicks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kicked_at timestamptz not null default now(),
  reason text,
  kicked_by uuid
);

create unlogged table if not exists zp_private.rl_counters (
  k text not null, bucket bigint not null, n int not null default 0, exp timestamptz not null,
  primary key (k, bucket)
);

create table if not exists zp_private.sec_save_meta (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_at timestamptz,
  saves bigint not null default 0
);

-- server-side stage/puzzle sessions (future APK: zp_play_start / zp_play_finish)
create table if not exists zp_private.play_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  case_id int not null,
  nonce_hash text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  solved boolean,
  questions int,
  device_id text,
  build text,
  status text not null default 'open' check (status in ('open', 'done', 'rejected', 'abandoned'))
);
create index if not exists play_sessions_user on zp_private.play_sessions(user_id, case_id, started_at desc);

revoke all on all tables in schema zp_private from public, anon, authenticated;

-- backfill known devices (sign-in device, device-bound rewards, referral device)
insert into zp_private.user_devices(user_id, device_id, first_at, last_at)
select id, device_id, created_at, created_at from public.profiles where device_id is not null
on conflict do nothing;
insert into zp_private.user_devices(user_id, device_id, first_at, last_at)
select user_id, device_id, created_at, created_at from public.device_claims
on conflict do nothing;
insert into zp_private.user_devices(user_id, device_id, first_at, last_at)
select referee_id, referee_device, created_at, created_at from public.referrals where referee_device is not null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function zp_private.ip_hash(p_ip text) returns text
language sql stable security definer set search_path = zp_private, extensions as $$
  select case when coalesce(btrim(p_ip), '') in ('', 'unknown') then null
         else left(encode(extensions.digest('zp-ip:' || (select salt from zp_private.sec_salt where id = 1) || ':' || btrim(p_ip), 'sha256'), 'hex'), 12) end
$$;

-- request context from PostgREST: JWT session id + iat, client IP (hashed), optional future headers
create or replace function zp_private.req_ctx() returns jsonb
language plpgsql stable security definer set search_path = public, zp_private as $$
declare h jsonb; c jsonb; ip text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
  begin c := nullif(current_setting('request.jwt.claims', true), '')::jsonb; exception when others then c := null; end;
  ip := nullif(btrim(coalesce(h->>'cf-connecting-ip', split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1), h->>'x-real-ip', '')), '');
  return jsonb_build_object(
    'sid', left(c->>'session_id', 64),
    'iat', case when (c->>'iat') ~ '^[0-9]{9,11}$' then (c->>'iat')::bigint end,
    'ip_hash', zp_private.ip_hash(ip),
    'device', case when (h->>'x-zp-device') ~ '^[A-Za-z0-9_.:-]{6,128}$' then h->>'x-zp-device' end,
    'build', case when (h->>'x-zp-build') ~ '^[0-9]{1,6}$' then 'vc' || (h->>'x-zp-build') end,
    'ua', case when h ? 'user-agent' then left(md5(h->>'user-agent'), 10) end);
end $$;

create or replace function zp_private.is_protected(p_user uuid) returns boolean
language sql stable security definer set search_path = zp_private as $$
  select exists (select 1 from zp_private.admins where user_id = p_user)
$$;

create or replace function zp_private.rl_hit(p_key text, p_window int, p_limit int) returns boolean
language plpgsql security definer set search_path = zp_private as $$
declare b bigint := floor(extract(epoch from clock_timestamp()) / greatest(p_window, 1)); n_ int;
begin
  if p_limit is null or p_limit <= 0 or p_key is null then return false; end if;
  insert into zp_private.rl_counters(k, bucket, n, exp)
  values (left(p_key, 200), b, 1, now() + make_interval(secs => greatest(p_window, 1) * 2))
  on conflict (k, bucket) do update set n = zp_private.rl_counters.n + 1
  returning n into n_;
  if random() < 0.005 then delete from zp_private.rl_counters where exp < now(); end if;
  return n_ > p_limit;
end $$;

-- strict (enforcing) mode for a build key: global switch or per build (acv0 / acv1 / vcN / unknown)
create or replace function zp_private.sec_strict(p_build text) returns boolean
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce((zp_private.cfg('security')->'strict'->>'global')::boolean, false)
      or coalesce((zp_private.cfg('security')->'strict'->'builds'->>coalesce(p_build, 'unknown'))::boolean, false)
$$;

create or replace function zp_private.sec_score(p_user uuid) returns int
language sql stable security definer set search_path = zp_private as $$
  select coalesce(sum(e.score), 0)::int from zp_private.sec_events e
  where e.user_id = p_user
    and e.at > greatest(now() - make_interval(days => coalesce((zp_private.cfg('security')->>'flag_window_days')::int, 7)),
                        coalesce((select cleared_at from zp_private.sec_flags f where f.user_id = p_user), '-infinity'::timestamptz))
$$;

-- one security event (+ auto-flag, + optional auto-lock); never raises
create or replace function zp_private.sec_log(
  p_user uuid, p_kind text, p_sev int, p_detail jsonb default null, p_route text default null,
  p_action text default 'logged', p_ctx jsonb default null, p_source text default 'db'
) returns void language plpgsql security definer set search_path = public, zp_private as $$
declare
  c jsonb := zp_private.cfg('security');
  x jsonb := coalesce(p_ctx, zp_private.req_ctx());
  sev int := least(greatest(coalesce(p_sev, 1), 1), 3);
  sc int;
  who text;
  tot int; ev int;
begin
  sc := coalesce((c->'weights'->>(case sev when 1 then 'low' when 2 then 'medium' else 'high' end))::int,
                 case sev when 1 then 2 when 2 then 10 else 40 end);
  who := coalesce(p_user::text, x->>'ip_hash', 'anon');
  if zp_private.rl_hit('ev:' || who || ':' || p_kind, 3600, coalesce((c->'rl'->>'event_per_kind_hour')::int, 30)) then return; end if;
  if p_user is not null and not exists (select 1 from auth.users where id = p_user) then p_user := null; end if;
  insert into zp_private.sec_events(user_id, session_id, device_id, ip_hash, build, kind, severity, score, source, route, action, detail)
  values (p_user, x->>'sid', left(x->>'device', 128), x->>'ip_hash', left(x->>'build', 12), left(p_kind, 40), sev, sc,
          left(coalesce(p_source, 'db'), 12), left(p_route, 60), left(coalesce(p_action, 'logged'), 20),
          case when p_detail is not null and length(p_detail::text) < 4000 then p_detail end);
  if random() < 0.01 then delete from zp_private.sec_events where at < now() - interval '90 days'; end if;
  if p_user is null or sc <= 0 then return; end if;

  tot := zp_private.sec_score(p_user);
  select count(*) into ev from zp_private.sec_events where user_id = p_user and at > now() - interval '7 days';
  if coalesce((c->>'auto_flag')::boolean, true) and tot >= coalesce((c->>'flag_score')::int, 30) then
    insert into zp_private.sec_flags(user_id, score, events, last_kind, status)
    values (p_user, tot, ev, p_kind, 'open')
    on conflict (user_id) do update set score = excluded.score, events = excluded.events, last_at = now(),
      last_kind = excluded.last_kind,
      status = case when zp_private.sec_flags.status = 'cleared' then 'open' else zp_private.sec_flags.status end;
  else
    update zp_private.sec_flags set score = tot, events = ev, last_at = now(), last_kind = p_kind where user_id = p_user;
  end if;

  if coalesce((c->>'auto_lock')::boolean, false) and tot >= coalesce((c->>'auto_lock_score')::int, 120)
     and not zp_private.is_protected(p_user)
     and not exists (select 1 from zp_private.account_locks where user_id = p_user and (until is null or until > now())) then
    insert into zp_private.account_locks(user_id, level, reason, until, source)
    values (p_user, 'lock', 'auto: score ' || tot, now() + make_interval(mins => greatest(10, coalesce((c->>'auto_lock_minutes')::int, 1440))), 'auto')
    on conflict (user_id) do update set level = 'lock', reason = excluded.reason, until = excluded.until, source = 'auto',
      inherited_from = null, device_id = null, updated_at = now();
    insert into zp_private.sec_events(user_id, kind, severity, score, source, action, detail)
    values (p_user, 'auto_locked', 3, 0, 'db', 'locked', jsonb_build_object('score', tot));
  end if;
exception when others then
  null; -- logging must never break a player request
end $$;

-- active account lock, or a lock inherited from a locked device of this account (written once, then sticky)
create or replace function zp_private.lock_state(p_user uuid, p_device text default null) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare l zp_private.account_locks; d zp_private.device_locks;
begin
  if p_user is null then return null; end if;
  select * into l from zp_private.account_locks where user_id = p_user and (until is null or until > now());
  if found then return jsonb_build_object('level', l.level, 'until', l.until, 'source', l.source); end if;
  if zp_private.is_protected(p_user) then return null; end if;
  select dl.* into d from zp_private.device_locks dl
   where (dl.until is null or dl.until > now())
     and (dl.device_id = p_device or dl.device_id in (select device_id from zp_private.user_devices where user_id = p_user))
   order by (dl.level = 'block') desc, dl.created_at desc limit 1;
  if not found then return null; end if;
  insert into zp_private.account_locks(user_id, level, reason, until, source, inherited_from, device_id)
  values (p_user, d.level, left('device: ' || coalesce(d.reason, ''), 200), d.until, 'device', d.source_user, d.device_id)
  on conflict (user_id) do update set level = excluded.level, reason = excluded.reason, until = excluded.until, source = 'device',
    inherited_from = excluded.inherited_from, device_id = excluded.device_id, updated_at = now();
  perform zp_private.sec_log(p_user, 'device_lock_inherited', 3,
    jsonb_build_object('device', left(d.device_id, 16), 'from', d.source_user, 'level', d.level), 'gate', 'locked');
  return jsonb_build_object('level', d.level, 'until', d.until, 'source', 'device');
end $$;

-- restriction (007) OR any active security lock → every existing is_blocked() check also refuses rewards
create or replace function zp_private.is_blocked(p_user uuid) returns boolean
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce((select blocked and (blocked_until is null or blocked_until > now())
                   from zp_private.user_flags where user_id = p_user), false)
      or exists (select 1 from zp_private.account_locks where user_id = p_user and (until is null or until > now()))
$$;

/*
 * Core gate for a signed-in player request. Returns null (go on) or
 * {code, status, lock?}: session_revoked 401 | account_locked 423/503 | rate_limited 429 (strict only).
 * Records the device first (also for refused requests) so another Google account on the same install inherits the lock.
 */
create or replace function zp_private.sec_gate_core(p_user uuid, p_route text, p_device text default null, p_opts jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, zp_private as $$
declare
  c jsonb := zp_private.cfg('security');
  x jsonb := zp_private.req_ctx();
  dev text := coalesce(case when p_device ~ '^[A-Za-z0-9_.:-]{6,128}$' then p_device end, x->>'device');
  k zp_private.session_kicks;
  l jsonb;
  net boolean := (c->>'lock_response') = 'network';
  is_strict boolean;
  over text := null;
  build text := coalesce(p_opts->>'build', x->>'build');
begin
  if p_user is null then return null; end if;
  if dev is not null then
    x := x || jsonb_build_object('device', dev);
    insert into zp_private.user_devices(user_id, device_id, ip_hash, ua_hash)
    values (p_user, dev, x->>'ip_hash', x->>'ua')
    on conflict (user_id, device_id) do update set last_at = now(), seen = zp_private.user_devices.seen + 1,
      ip_hash = coalesce(excluded.ip_hash, zp_private.user_devices.ip_hash), ua_hash = coalesce(excluded.ua_hash, zp_private.user_devices.ua_hash);
  end if;
  if build is not null then x := x || jsonb_build_object('build', build); end if;

  select * into k from zp_private.session_kicks where user_id = p_user;
  if found and (x->>'iat') is not null and to_timestamp((x->>'iat')::bigint) < k.kicked_at then
    perform zp_private.sec_log(p_user, 'revoked_session_use', 2, null, p_route, 'refused', x);
    return jsonb_build_object('code', 'session_revoked', 'status', 401);
  end if;

  l := zp_private.lock_state(p_user, dev);
  if l is not null then
    if l->>'level' = 'block' and dev is not null then
      insert into zp_private.device_locks(device_id, level, reason, source_user)
      values (dev, 'block', 'seen on hard-blocked account', coalesce((select inherited_from from zp_private.account_locks where user_id = p_user), p_user))
      on conflict (device_id) do nothing;
    end if;
    perform zp_private.sec_log(p_user, 'locked_activity', 1, jsonb_build_object('level', l->>'level'), p_route, 'refused', x);
    return jsonb_build_object('code', 'account_locked', 'status', case when net or l->>'level' = 'block' then 503 else 423 end, 'lock', l);
  end if;

  is_strict := zp_private.sec_strict(build);
  if zp_private.rl_hit('u:' || p_route || ':' || p_user, 60,
       coalesce((c->'rl'->>(p_route || '_per_min'))::int, (c->'rl'->>'rpc_per_min')::int, 30)) then over := 'user';
  elsif (x->>'sid') is not null and zp_private.rl_hit('s:' || (x->>'sid'), 60, coalesce((c->'rl'->>'session_per_min')::int, 150)) then over := 'session';
  elsif dev is not null and zp_private.rl_hit('d:' || dev, 60, coalesce((c->'rl'->>'device_per_min')::int, 150)) then over := 'device';
  elsif coalesce((p_opts->>'ip')::boolean, true) and (x->>'ip_hash') is not null
        and zp_private.rl_hit('i:' || (x->>'ip_hash'), 60, coalesce((c->'rl'->>'ip_per_min')::int, 300)) then over := 'ip';
  end if;
  if over is not null then
    perform zp_private.sec_log(p_user, 'rate_limit', 1, jsonb_build_object('route', p_route, 'by', over), p_route,
                               case when is_strict then 'refused' else 'logged' end, x);
    if is_strict then return jsonb_build_object('code', 'rate_limited', 'status', 429); end if;
  end if;

  if p_route = 'signin' and dev is not null
     and (select count(*) from zp_private.user_devices where device_id = dev and last_at > now() - interval '24 hours')
         > coalesce((c->'rl'->>'device_accounts_per_day')::int, 4) then
    perform zp_private.sec_log(p_user, 'multi_account_device', 2, jsonb_build_object('device', left(dev, 16)), p_route, 'logged', x);
  end if;
  return null;
end $$;

-- body + HTTP status for a refused RPC (supabase-js reads a non-2xx body as `error`)
create or replace function zp_private.sec_respond(g jsonb) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare st int := coalesce((g->>'status')::int, 503);
begin
  perform set_config('response.status', st::text, true);
  if st = 503 then
    return json_build_object('code', 'PGRST000', 'message', 'Service temporarily unavailable', 'details', null, 'hint', null);
  end if;
  return json_build_object('code', 'ZP' || st, 'message', g->>'code',
    'details', case when g ? 'lock' then (g->'lock' || jsonb_build_object('message', zp_private.cfg('security')->>'lock_message'))::text end,
    'hint', 'zp_security');
end $$;

-- injected at the top of each gated player RPC: null = continue
create or replace function zp_private.sec_guard_rpc(p_route text, p_device text default null, p_opts jsonb default '{}'::jsonb) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare g jsonb;
begin
  g := zp_private.sec_gate_core(auth.uid(), p_route, p_device, p_opts);
  if g is null then return null; end if;
  return zp_private.sec_respond(g);
exception when others then
  return null; -- fail open: never lock out players because of a bug in the gate
end $$;

-- ---------------------------------------------------------------------------
-- Cloud save: gate + payload normalisation + detections (runs BEFORE game_saves_guard: trigger names sort a < g)
-- ---------------------------------------------------------------------------
create or replace function zp_private.game_saves_sec() returns trigger
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := zp_private.cfg('security');
  s jsonb := coalesce(zp_private.cfg('security')->'solve', '{}'::jsonb);
  acv int := case when (new.save_data->>'acv') ~ '^[0-9]{1,3}$' then (new.save_data->>'acv')::int else 0 end;
  x jsonb := zp_private.req_ctx();
  build text;
  g jsonb;
  main_pass boolean;
  maxid int := coalesce((s->>'max_case_id')::int, 100000);
  cases jsonb := case when jsonb_typeof(new.save_data->'cases') = 'object' then new.save_data->'cases' end;
  stages jsonb := case when jsonb_typeof(new.save_data->'solvedStages') = 'array' then new.save_data->'solvedStages' else '[]'::jsonb end;
  valid int[];
  bad_ids int; not_solved int;
  incoming_solved int := new.solved_count;
  incoming_stars int := new.stars_total;
  stars_sum int; stars_bad int;
  old_ids int[];
  new_ids int[] := '{}';
  n_new int := 0; n_play int := 0;
  m zp_private.sec_save_meta;
  since numeric;
  cid int; fast int; ahead int := 0; span numeric; qn int;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  hits jsonb := '[]'::jsonb;
  hi boolean := false;
  is_strict boolean;
  xp_new bigint; xp_old bigint;
  uses_sessions boolean;
  missing int;
begin
  if coalesce(current_setting('zp.admin_edit', true), '') = '1' or me is null then return new; end if;
  build := coalesce(x->>'build', 'acv' || acv);
  main_pass := tg_op = 'UPDATE' or not exists (select 1 from public.game_saves where user_id = new.user_id);

  -- 1) gate once per request (upsert = INSERT pass then UPDATE pass)
  if coalesce(current_setting('zp.sec_gated', true), '') <> new.user_id::text then
    perform set_config('zp.sec_gated', new.user_id::text, true);
    g := zp_private.sec_gate_core(new.user_id, 'save', null, jsonb_build_object('build', build));
    if g is not null then
      perform set_config('response.status', case when (g->>'status')::int = 423 then '423' else (g->>'status') end, true);
      return null; -- row skipped: nothing stored, the app reports a sync failure
    end if;
  end if;

  -- 2) normalise derived columns from the payload (the honest client computes exactly these)
  select coalesce(array_agg(distinct v::int order by v::int), '{}') into valid
    from jsonb_array_elements_text(stages) v
   where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid
     and (cases is null or cases->v->>'solved' = 'true');
  select count(*) filter (where coalesce((case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid, false) = false),
         count(*) filter (where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid and cases is not null and coalesce(cases->v->>'solved', '') <> 'true')
    into bad_ids, not_solved
    from jsonb_array_elements_text(stages) v;
  new.solved_count := coalesce(array_length(valid, 1), 0);
  select coalesce(sum(least(greatest((case when value ~ '^-?[0-9]{1,6}$' then value::int end), 0), 3)), 0),
         count(*) filter (where (case when value ~ '^-?[0-9]{1,6}$' then value::int end) not between 0 and 3)
    into stars_sum, stars_bad
    from jsonb_each_text(case when jsonb_typeof(new.save_data->'stars') = 'object' then new.save_data->'stars' else '{}'::jsonb end)
   where value ~ '^-?[0-9]{1,6}$';
  new.stars_total := stars_sum;

  if not main_pass then
    -- upsert: the UPDATE pass sees EXCLUDED (already normalised), so hand the raw client values over
    perform set_config('zp.sec_pre', jsonb_build_object('solved', incoming_solved, 'stars', incoming_stars)::text, true);
    return new;
  end if;
  if coalesce(current_setting('zp.sec_pre', true), '') <> '' then
    incoming_solved := (current_setting('zp.sec_pre', true)::jsonb->>'solved')::int;
    perform set_config('zp.sec_pre', '', true);
  end if;

  -- 3) detections (log; enforce only in strict mode)
  if incoming_solved is distinct from new.solved_count then
    hits := hits || jsonb_build_object('k', 'tamper_solved_count', 's', 3, 'd', jsonb_build_object('incoming', incoming_solved, 'actual', new.solved_count));
  end if;
  if bad_ids > 0 then hits := hits || jsonb_build_object('k', 'tamper_case_ids', 's', 2, 'd', jsonb_build_object('bad', bad_ids)); end if;
  if not_solved > 0 then hits := hits || jsonb_build_object('k', 'tamper_case_state', 's', 2, 'd', jsonb_build_object('n', not_solved)); end if;
  if stars_bad > 0 then hits := hits || jsonb_build_object('k', 'tamper_stars', 's', 2, 'd', jsonb_build_object('n', stars_bad)); end if;
  if (new.save_data->>'hearts') ~ '^-?[0-9]+$' and ((new.save_data->>'hearts')::numeric > 20 or (new.save_data->>'hearts')::numeric < 0)
     or (new.save_data->>'freeClueVouchers') ~ '^[0-9]+$' and (new.save_data->>'freeClueVouchers')::numeric > 999
     or (new.save_data->>'bonusWheelTickets') ~ '^[0-9]+$' and (new.save_data->>'bonusWheelTickets')::numeric > 999 then
    hits := hits || jsonb_build_object('k', 'tamper_items', 's', 1, 'd', jsonb_build_object('hearts', new.save_data->'hearts',
              'vouchers', new.save_data->'freeClueVouchers', 'tickets', new.save_data->'bonusWheelTickets'));
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(distinct v::int), '{}') into old_ids
      from jsonb_array_elements_text(case when jsonb_typeof(old.save_data->'solvedStages') = 'array' then old.save_data->'solvedStages' else '[]'::jsonb end) v
     where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid;
    select coalesce(array_agg(i), '{}') into new_ids from unnest(valid) i where not (i = any(old_ids));
  elsif new.solved_count > coalesce((s->>'fresh_max_solved')::int, 15) then
    hits := hits || jsonb_build_object('k', 'fresh_high_progress', 's', 2, 'd', jsonb_build_object('solved', new.solved_count));
  end if;
  n_new := coalesce(array_length(new_ids, 1), 0);

  if n_new > 0 then
    select count(*) into n_play from unnest(new_ids) i where coalesce(cases->(i::text)->>'clearedViaSolution', '') <> 'true';
    select * into m from zp_private.sec_save_meta where user_id = new.user_id;
    since := extract(epoch from now() - m.last_at);
    if since is not null and n_play >= 3 and since < n_play * coalesce((s->>'min_seconds_per_new_solve')::int, 45) then
      hits := hits || jsonb_build_object('k', 'impossible_solve_rate', 's', 3, 'd', jsonb_build_object('new', n_play, 'seconds', round(since)));
    elsif since is not null and n_play > coalesce((s->>'max_new_solves_per_save')::int, 5) and since < 600 then
      hits := hits || jsonb_build_object('k', 'solve_burst', 's', 2, 'd', jsonb_build_object('new', n_play, 'seconds', round(since)));
    end if;
    foreach cid in array new_ids[1:25] loop
      continue when coalesce(cases->(cid::text)->>'clearedViaSolution', '') = 'true';
      with q as (
        select (case when (f->>'createdAt') ~ '^[0-9]{12,14}$' then (f->>'createdAt')::bigint end) t from jsonb_array_elements(
          case when jsonb_typeof(cases->(cid::text)->'feed') = 'array' then cases->(cid::text)->'feed' else '[]'::jsonb end) f
        where f->>'kind' in ('qa', 'wrong_answer') and (f->>'createdAt') ~ '^[0-9]{12,14}$'
      ), g2 as (select t, t - lag(t) over (order by t) gap from q)
      select count(*) filter (where gap is not null and gap < coalesce((s->>'min_question_gap_ms')::int, 1200)),
             count(*) filter (where t > now_ms + 600000),
             (max(t) - min(t)) / 1000.0, count(*)
        into fast, ahead, span, qn from g2;
      if fast >= coalesce((s->>'fast_gap_count')::int, 3) then
        hits := hits || jsonb_build_object('k', 'bot_speed', 's', 2, 'd', jsonb_build_object('case', cid, 'fast', fast));
      end if;
      if qn >= 3 and span < coalesce((s->>'min_case_seconds')::int, 20) then
        hits := hits || jsonb_build_object('k', 'impossible_time', 's', 2, 'd', jsonb_build_object('case', cid, 'seconds', round(span, 1), 'items', qn));
      end if;
      if ahead > 0 then hits := hits || jsonb_build_object('k', 'clock_ahead', 's', 1, 'd', jsonb_build_object('case', cid)); end if;
    end loop;
    -- future APK: a solve must have a finished server play session
    uses_sessions := exists (select 1 from zp_private.play_sessions where user_id = new.user_id);
    if uses_sessions then
      select count(*) into missing from unnest(new_ids) i
       where coalesce(cases->(i::text)->>'clearedViaSolution', '') <> 'true'
         and not exists (select 1 from zp_private.play_sessions p where p.user_id = new.user_id and p.case_id = i
                          and p.status = 'done' and p.solved and p.finished_at > now() - interval '48 hours');
      if missing > 0 then hits := hits || jsonb_build_object('k', 'solve_without_session', 's', 2, 'd', jsonb_build_object('n', missing)); end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.save_data->>'xp') ~ '^[0-9]{1,12}$' and (old.save_data->>'xp') ~ '^[0-9]{1,12}$' then
    xp_new := (new.save_data->>'xp')::bigint; xp_old := (old.save_data->>'xp')::bigint;
    if xp_new - xp_old > n_new * coalesce((s->>'xp_per_case')::int, 300) + coalesce((s->>'xp_slack')::int, 2000) then
      hits := hits || jsonb_build_object('k', 'xp_jump', 's', 2, 'd', jsonb_build_object('from', xp_old, 'to', xp_new, 'new', n_new));
    end if;
  end if;

  is_strict := zp_private.sec_strict(build);
  hi := exists (select 1 from jsonb_array_elements(hits) h where (h->>'s')::int >= 3);
  if jsonb_array_length(hits) > 0 then
    perform zp_private.sec_log(new.user_id, h->>'k', (h->>'s')::int, h->'d', 'save',
                               case when is_strict and hi then 'refused' else 'logged' end, x || jsonb_build_object('build', build))
      from jsonb_array_elements(hits) h;
  end if;
  if is_strict and hi then
    perform set_config('response.status', case when (c->>'lock_response') = 'network' then '503' else '409' end, true);
    return null;
  end if;

  insert into zp_private.sec_save_meta(user_id, last_at, saves) values (new.user_id, now(), 1)
  on conflict (user_id) do update set last_at = now(), saves = zp_private.sec_save_meta.saves + 1;
  return new;
exception when others then
  return new; -- detection must never block an honest save
end $$;

revoke all on function zp_private.game_saves_sec() from public, anon, authenticated;
drop trigger if exists game_saves_a_sec on public.game_saves;
create trigger game_saves_a_sec before insert or update on public.game_saves
  for each row execute function zp_private.game_saves_sec();

-- ac_events (coin guard, IAP, ad caps) also land in the security feed
create or replace function zp_private.ac_events_mirror() returns trigger
language plpgsql security definer set search_path = public, zp_private as $$
declare sev int := case new.kind
    when 'forged_receipt' then 3 when 'clamped' then 2 when 'fresh_over_cap' then 2 when 'legacy_clamped' then 2
    when 'legacy_over_ceiling' then 1 when 'unpaid_removed' then 1 when 'ad_cap' then 1 when 'restricted_hold' then 1 else 1 end;
begin
  perform zp_private.sec_log(new.user_id, 'ac:' || new.kind, sev, new.detail, 'ac', 'logged', null, 'ac');
  return null;
exception when others then return null;
end $$;
drop trigger if exists ac_events_mirror on zp_private.ac_events;
create trigger ac_events_mirror after insert on zp_private.ac_events for each row execute function zp_private.ac_events_mirror();

-- ---------------------------------------------------------------------------
-- Inject the gate into the live player RPCs (anchored on the first "begin" line; idempotent)
-- ---------------------------------------------------------------------------
do $$
declare
  r record; d text; inj text; pos int;
begin
  for r in select * from (values
      ('public.zp_ensure_profile(text)', 'signin', 'p_device', 'true'),
      ('public.zp_claim_coin_grants()', 'claim', 'null', 'true'),
      ('public.zp_ad_reward(text,text,integer)', 'ad', 'null', 'true'),
      ('public.zp_redeem_referral(text,text)', 'referral', 'p_device', 'true'),
      ('public.zp_redeem_gift_code(text)', 'redeem', 'null', 'false'),
      ('public.zp_telegram_link_start()', 'tglink', 'null', 'false')) as t(sig, route, dev, ip) loop
    d := pg_get_functiondef(r.sig::regprocedure);
    continue when position('sec_guard_rpc' in d) > 0;
    inj := E'\nbegin\n  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc(''' || r.route || ''', ' || r.dev
        || ', ''{"ip": ' || r.ip || E'}''::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;\n';
    pos := position(E'\nbegin\n' in d);
    if pos = 0 then raise exception 'anchor not found in %', r.sig; end if;
    d := overlay(d placing inj from pos for 7);
    execute d;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Player-callable: lock status (for a future lock screen) + server play sessions (future APK)
-- ---------------------------------------------------------------------------
create or replace function public.zp_my_security_status() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); l jsonb;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  l := zp_private.lock_state(me, null);
  return json_build_object('ok', true, 'locked', l is not null, 'level', l->>'level', 'until', l->>'until',
                           'message', case when l is not null then zp_private.cfg('security')->>'lock_message' end);
end $$;
revoke all on function public.zp_my_security_status() from public, anon;
grant execute on function public.zp_my_security_status() to authenticated;

create or replace function public.zp_play_start(p_case int, p_device text default null, p_build int default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  b text := case when p_build between 1 and 999999 then 'vc' || p_build end;
  g json; nonce text; sid uuid;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  g := zp_private.sec_guard_rpc('play', p_device, jsonb_build_object('ip', true, 'build', b));
  if g is not null then return g; end if;
  if p_case is null or p_case < 1 or p_case > coalesce((zp_private.cfg('security')->'solve'->>'max_case_id')::int, 100000) then
    perform zp_private.sec_log(me, 'tamper_play_case', 2, jsonb_build_object('case', p_case), 'play');
    return json_build_object('ok', false, 'error', 'bad_case');
  end if;
  update zp_private.play_sessions set status = 'abandoned' where user_id = me and case_id = p_case and status = 'open';
  nonce := encode(extensions.gen_random_bytes(16), 'hex');
  insert into zp_private.play_sessions(user_id, case_id, nonce_hash, device_id, build)
  values (me, p_case, encode(extensions.digest(nonce, 'sha256'), 'hex'), left(p_device, 128), b)
  returning id into sid;
  return json_build_object('ok', true, 'session', sid, 'nonce', nonce, 'serverTime', (extract(epoch from now()) * 1000)::bigint);
end $$;

create or replace function public.zp_play_finish(p_session uuid, p_nonce text, p_solved boolean, p_questions int default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); ps zp_private.play_sessions; g json; el numeric;
  min_s int := coalesce((zp_private.cfg('security')->'solve'->>'min_case_seconds')::int, 20);
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  g := zp_private.sec_guard_rpc('play', null, '{"ip": true}'::jsonb);
  if g is not null then return g; end if;
  select * into ps from zp_private.play_sessions where id = p_session and user_id = me for update;
  if not found then
    perform zp_private.sec_log(me, 'bad_session', 2, jsonb_build_object('session', p_session), 'play');
    return json_build_object('ok', false, 'error', 'bad_session');
  end if;
  if ps.finished_at is not null then
    perform zp_private.sec_log(me, 'session_replay', 2, jsonb_build_object('case', ps.case_id), 'play');
    return json_build_object('ok', ps.status = 'done', 'duplicate', true);
  end if;
  if coalesce(p_nonce, '') = '' or encode(extensions.digest(p_nonce, 'sha256'), 'hex') <> ps.nonce_hash then
    perform zp_private.sec_log(me, 'bad_nonce', 3, jsonb_build_object('case', ps.case_id), 'play');
    return json_build_object('ok', false, 'error', 'bad_nonce');
  end if;
  el := extract(epoch from now() - ps.started_at);
  if coalesce(p_solved, false) and el < min_s then
    perform zp_private.sec_log(me, 'impossible_time', 3, jsonb_build_object('case', ps.case_id, 'seconds', round(el, 1)), 'play',
                               case when zp_private.sec_strict(ps.build) then 'refused' else 'logged' end);
    if zp_private.sec_strict(ps.build) then
      update zp_private.play_sessions set finished_at = now(), solved = false, status = 'rejected' where id = ps.id;
      return json_build_object('ok', false, 'error', 'rejected');
    end if;
  end if;
  update zp_private.play_sessions set finished_at = now(), solved = coalesce(p_solved, false),
         questions = least(greatest(coalesce(p_questions, 0), 0), 1000), status = 'done' where id = ps.id;
  return json_build_object('ok', true, 'seconds', round(el));
end $$;
revoke all on function public.zp_play_start(int, text, int), public.zp_play_finish(uuid, text, boolean, int) from public, anon;
grant execute on function public.zp_play_start(int, text, int), public.zp_play_finish(uuid, text, boolean, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Worker → SQL: security events (service_role only) + lock status for a user (purchase path)
-- ---------------------------------------------------------------------------
create or replace function public.zp_srv_sec_log(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare r jsonb; n int := 0; sev int; k text; uid uuid;
begin
  if not zp_private.check_admin(p_token) or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  for r in select value from jsonb_array_elements(p_rows) with ordinality t(value, i) where i <= 20 loop
    k := r->>'kind';
    sev := case k when 'replayed_request' then 3 when 'myket_api_rejected' then 3 when 'bad_nonce' then 2
                  when 'payload_tamper' then 2 when 'purchase_rejected' then 2 when 'stale_request' then 1
                  when 'rate_limited' then 1 when 'myket_api_unverified' then 1 when 'nonce_store_down' then 1
                  when 'purchase_while_locked' then 1 when 'check_invalid_receipt' then 1 else null end;
    continue when sev is null;
    uid := case when (r->>'userId') ~* '^[0-9a-f-]{36}$' then (r->>'userId')::uuid end;
    perform zp_private.sec_log(uid, k, sev,
      case when jsonb_typeof(r->'detail') = 'object' then r->'detail' end, left(r->>'route', 60), 'logged',
      jsonb_build_object('sid', left(r->>'sessionId', 64), 'ip_hash', zp_private.ip_hash(r->>'ip'),
                         'device', case when (r->>'device') ~ '^[A-Za-z0-9_.:-]{6,128}$' then r->>'device' end,
                         'build', case when (r->>'build') ~ '^[0-9]{1,6}$' then 'vc' || (r->>'build') end),
      'worker');
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', n);
end $$;
revoke all on function public.zp_srv_sec_log(text, jsonb) from public, anon, authenticated;
grant execute on function public.zp_srv_sec_log(text, jsonb) to service_role;

create or replace function public.zp_srv_user_gate(p_token text, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare l jsonb; k zp_private.session_kicks;
begin
  if not zp_private.check_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  l := zp_private.lock_state(p_user, null);
  return jsonb_build_object('ok', true, 'locked', l is not null, 'level', l->>'level',
    'mode', case when zp_private.cfg('security')->>'lock_response' = 'network' or l->>'level' = 'block' then 'network' else 'json' end,
    'message', case when l is not null then zp_private.cfg('security')->>'lock_message' end);
end $$;
revoke all on function public.zp_srv_user_gate(text, uuid) from public, anon, authenticated;
grant execute on function public.zp_srv_user_gate(text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Admin actions (through public.zp_admin_gateway: allowlist + PIN session + audit)
-- ---------------------------------------------------------------------------
create or replace function zp_private.sec_lock_devices(p_user uuid, p_level text, p_reason text, p_until timestamptz, p_admin uuid) returns int
language plpgsql security definer set search_path = public, zp_private as $$
declare n int;
begin
  insert into zp_private.device_locks(device_id, level, reason, until, source_user, created_by)
  select distinct device_id, p_level, p_reason, p_until, p_user, p_admin from zp_private.user_devices where user_id = p_user
  on conflict (device_id) do update set level = case when zp_private.device_locks.level = 'block' then 'block' else excluded.level end,
    reason = excluded.reason, until = case when zp_private.device_locks.level = 'block' and excluded.level = 'lock' then zp_private.device_locks.until else excluded.until end,
    source_user = excluded.source_user, created_by = excluded.created_by;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function zp_private.sec_kick(p_user uuid, p_admin uuid, p_reason text) returns int
language plpgsql security definer set search_path = public, zp_private, auth as $$
declare n int := 0;
begin
  insert into zp_private.session_kicks(user_id, kicked_at, reason, kicked_by) values (p_user, now(), p_reason, p_admin)
  on conflict (user_id) do update set kicked_at = now(), reason = excluded.reason, kicked_by = excluded.kicked_by;
  begin
    delete from auth.sessions where user_id = p_user;   -- refresh tokens go with their session
    get diagnostics n = row_count;
  exception when others then n := -1;
  end;
  return n;
end $$;

create or replace function zp_private.adm_user_lock(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); why text := zp_private.adm_text(p, 'reason', 3, 200);
        until_ timestamptz := case when coalesce(p->>'minutes', '') ~ '^[0-9]{1,6}$' and (p->>'minutes')::int > 0
                                   then now() + make_interval(mins => (p->>'minutes')::int) end;
        nd int; ns int;
begin
  if uid = a then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if zp_private.is_protected(uid) then return jsonb_build_object('ok', false, 'error', 'protected'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into zp_private.account_locks(user_id, level, reason, until, source, created_by)
  values (uid, 'lock', why, until_, 'admin', a)
  on conflict (user_id) do update set level = 'lock', reason = excluded.reason, until = excluded.until, source = 'admin',
    inherited_from = null, device_id = null, created_by = a, updated_at = now();
  nd := zp_private.sec_lock_devices(uid, 'lock', why, until_, a);
  ns := zp_private.sec_kick(uid, a, 'lock: ' || why);
  insert into zp_private.sec_events(user_id, kind, severity, score, source, action, detail)
  values (uid, 'admin_lock', 1, 0, 'admin', 'locked', jsonb_build_object('admin', a, 'until', until_, 'devices', nd));
  return jsonb_build_object('ok', true, 'mode', 'lock', 'until', until_, 'devices', nd, 'sessionsRevoked', ns);
end $$;

create or replace function zp_private.adm_user_hardblock(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); why text := zp_private.adm_text(p, 'reason', 3, 200); nd int; ns int;
begin
  if uid = a then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if zp_private.is_protected(uid) then return jsonb_build_object('ok', false, 'error', 'protected'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into zp_private.account_locks(user_id, level, reason, until, source, created_by)
  values (uid, 'block', why, null, 'admin', a)
  on conflict (user_id) do update set level = 'block', reason = excluded.reason, until = null, source = 'admin',
    inherited_from = null, device_id = null, created_by = a, updated_at = now();
  nd := zp_private.sec_lock_devices(uid, 'block', why, null, a);
  ns := zp_private.sec_kick(uid, a, 'block: ' || why);
  insert into zp_private.sec_events(user_id, kind, severity, score, source, action, detail)
  values (uid, 'admin_hardblock', 1, 0, 'admin', 'locked', jsonb_build_object('admin', a, 'devices', nd));
  return jsonb_build_object('ok', true, 'mode', 'block', 'devices', nd, 'sessionsRevoked', ns);
end $$;

create or replace function zp_private.adm_user_kick(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); ns int;
begin
  if uid = a then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if zp_private.is_protected(uid) then return jsonb_build_object('ok', false, 'error', 'protected'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  ns := zp_private.sec_kick(uid, a, zp_private.adm_text(p, 'reason', 3, 200));
  insert into zp_private.sec_events(user_id, kind, severity, score, source, action, detail)
  values (uid, 'admin_kick', 1, 0, 'admin', 'refused', jsonb_build_object('admin', a, 'sessions', ns));
  return jsonb_build_object('ok', true, 'mode', 'kick', 'sessionsRevoked', ns);
end $$;

create or replace function zp_private.adm_user_unlock(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); cascade_ boolean := coalesce((p->>'cascade')::boolean, true);
        na int; nd int; ni int := 0;
begin
  delete from zp_private.account_locks where user_id = uid; get diagnostics na = row_count;
  delete from zp_private.device_locks where source_user = uid
     or device_id in (select device_id from zp_private.user_devices where user_id = uid);
  get diagnostics nd = row_count;
  if cascade_ then
    delete from zp_private.account_locks where inherited_from = uid and source = 'device'; get diagnostics ni = row_count;
  end if;
  insert into zp_private.sec_events(user_id, kind, severity, score, source, action, detail)
  values (uid, 'admin_unlock', 1, 0, 'admin', 'logged', jsonb_build_object('admin', a, 'devices', nd, 'inherited', ni));
  return jsonb_build_object('ok', true, 'mode', 'unlock', 'account', na, 'devices', nd, 'inheritedAccounts', ni);
end $$;

create or replace function zp_private.adm_user_security(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with u as (select zp_private.adm_uuid(p, 'id') as id)
  select jsonb_build_object('ok', true,
    'lock', (select to_jsonb(l) || jsonb_build_object('active', l.until is null or l.until > now()) from zp_private.account_locks l, u where l.user_id = u.id),
    'restricted', (select zp_private.is_blocked(u.id) from u),
    'protected', (select zp_private.is_protected(u.id) from u),
    'kick', (select to_jsonb(k) from zp_private.session_kicks k, u where k.user_id = u.id),
    'activeSessions', (select count(*) from auth.sessions s, u where s.user_id = u.id),
    'score', (select zp_private.sec_score(u.id) from u),
    'flag', (select to_jsonb(f) from zp_private.sec_flags f, u where f.user_id = u.id),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('device', d.device_id, 'firstAt', d.first_at, 'lastAt', d.last_at, 'seen', d.seen,
                   'lock', (select level from zp_private.device_locks dl where dl.device_id = d.device_id and (dl.until is null or dl.until > now())),
                   'otherAccounts', (select count(*) from zp_private.user_devices o where o.device_id = d.device_id and o.user_id <> d.user_id))
                   order by d.last_at desc), '[]'::jsonb) from zp_private.user_devices d, u where d.user_id = u.id),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'kind', e.kind, 'severity', e.severity, 'score', e.score,
                   'action', e.action, 'route', e.route, 'build', e.build, 'detail', e.detail) order by e.id desc), '[]'::jsonb)
               from (select e.* from zp_private.sec_events e, u where e.user_id = u.id order by e.id desc limit 60) e),
    'playSessions', (select count(*) from zp_private.play_sessions ps, u where ps.user_id = u.id))
$$;

create or replace function zp_private.adm_sec_feed(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with w as (
    select e.* from zp_private.sec_events e
    where e.at > now() - make_interval(hours => least(24 * 90, greatest(1, coalesce(nullif(p->>'hours', '')::int, 24))))
      and (coalesce(p->>'kind', '') = '' or e.kind = p->>'kind')
      and e.severity >= coalesce(nullif(p->>'minSeverity', '')::int, 1)
      and (coalesce(p->>'userId', '') = '' or e.user_id::text = lower(p->>'userId'))
      and (coalesce(p->>'deviceId', '') = '' or e.device_id = p->>'deviceId')
      and (coalesce(p->>'ipHash', '') = '' or e.ip_hash = p->>'ipHash')
  )
  select jsonb_build_object('ok', true,
    'items', (select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) from (
       select w.id, w.at, w.user_id as "userId", u.email, w.session_id as "sessionId", left(w.device_id, 16) as device,
              w.ip_hash as "ipHash", w.build, w.kind, w.severity, w.score, w.source, w.route, w.action, w.detail,
              (select level from zp_private.account_locks l where l.user_id = w.user_id and (l.until is null or l.until > now())) as "lock"
       from w left join auth.users u on u.id = w.user_id order by w.id desc limit 300) x),
    'kinds', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) n from w group by kind) k),
    'flaggedOpen', (select count(*) from zp_private.sec_flags where status = 'open'))
$$;

create or replace function zp_private.adm_sec_flags(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.score desc), '[]'::jsonb))
  from (select f.user_id as "userId", u.email, f.score, zp_private.sec_score(f.user_id) as "scoreNow", f.events, f.first_at as "firstAt",
               f.last_at as "lastAt", f.last_kind as "lastKind", f.status, f.note,
               (select level from zp_private.account_locks l where l.user_id = f.user_id and (l.until is null or l.until > now())) as "lock"
        from zp_private.sec_flags f left join auth.users u on u.id = f.user_id
        where coalesce(p->>'status', 'open') = 'all' or f.status = coalesce(p->>'status', 'open')
        order by f.score desc limit 200) x
$$;

create or replace function zp_private.adm_sec_flag_review(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); st text := coalesce(p->>'status', 'reviewed');
begin
  if st not in ('open', 'reviewed', 'cleared') then return jsonb_build_object('ok', false, 'error', 'bad_status'); end if;
  update zp_private.sec_flags set status = st, note = zp_private.adm_text(p, 'reason', 0, 200), reviewed_by = a, reviewed_at = now(),
         cleared_at = case when st = 'cleared' then now() else cleared_at end
   where user_id = uid;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'status', st);
end $$;

create or replace function zp_private.adm_sec_config_get(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'config', zp_private.cfg('security'),
    'updatedAt', (select updated_at from public.reward_config where key = 'security'),
    'locks', (select count(*) from zp_private.account_locks where until is null or until > now()),
    'deviceLocks', (select count(*) from zp_private.device_locks where until is null or until > now()),
    'flagsOpen', (select count(*) from zp_private.sec_flags where status = 'open'))
$$;

-- validated patch: {strict:{global, builds:{acv0|acv1|vcN|unknown: bool}}, lock_response, lock_message, auto_flag, flag_score,
--   flag_window_days, auto_lock, auto_lock_score, auto_lock_minutes, weights{low,medium,high}, solve{…}, rl{…}}
create or replace function zp_private.adm_sec_config_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := coalesce(zp_private.cfg('security'), '{}'::jsonb); x jsonb := coalesce(p->'patch', '{}'::jsonb); k text; v jsonb;
        lim jsonb := '{"min_case_seconds":[0,3600],"min_question_gap_ms":[0,60000],"fast_gap_count":[1,100],"max_new_solves_per_save":[1,100],
                       "min_seconds_per_new_solve":[0,3600],"max_case_id":[100,10000000],"fresh_max_solved":[1,1000],"xp_per_case":[0,100000],"xp_slack":[0,1000000],
                       "save_per_min":[1,10000],"rpc_per_min":[1,10000],"claim_per_min":[1,10000],"signin_per_min":[1,10000],"ad_per_min":[1,10000],
                       "play_per_min":[1,10000],"redeem_per_min":[1,10000],"referral_per_min":[1,10000],"tglink_per_min":[1,10000],
                       "session_per_min":[1,100000],"device_per_min":[1,100000],"ip_per_min":[1,100000],
                       "device_accounts_per_day":[1,1000],"event_per_kind_hour":[1,10000]}'::jsonb;
begin
  if x ? 'strict' then
    if x->'strict' ? 'global' then cur := jsonb_set(cur, '{strict,global}', to_jsonb(coalesce((x->'strict'->>'global')::boolean, false)), true); end if;
    for k, v in select * from jsonb_each(coalesce(x->'strict'->'builds', '{}'::jsonb)) loop
      if k !~ '^(acv[0-9]{1,2}|vc[0-9]{1,6}|unknown)$' then return jsonb_build_object('ok', false, 'error', 'bad_build'); end if;
      cur := jsonb_set(cur, array['strict', 'builds', k], to_jsonb(coalesce((v#>>'{}')::boolean, false)), true);
    end loop;
  end if;
  if x ? 'lock_response' then
    if x->>'lock_response' not in ('json', 'network') then return jsonb_build_object('ok', false, 'error', 'bad_lock_response'); end if;
    cur := cur || jsonb_build_object('lock_response', x->>'lock_response');
  end if;
  if x ? 'lock_message' then cur := cur || jsonb_build_object('lock_message', left(btrim(x->>'lock_message'), 300)); end if;
  if x ? 'auto_flag' then cur := cur || jsonb_build_object('auto_flag', coalesce((x->>'auto_flag')::boolean, true)); end if;
  if x ? 'auto_lock' then cur := cur || jsonb_build_object('auto_lock', coalesce((x->>'auto_lock')::boolean, false)); end if;
  if x ? 'flag_score' then cur := cur || jsonb_build_object('flag_score', zp_private.adm_int(x, 'flag_score', 5, 100000)); end if;
  if x ? 'flag_window_days' then cur := cur || jsonb_build_object('flag_window_days', zp_private.adm_int(x, 'flag_window_days', 1, 90)); end if;
  if x ? 'auto_lock_score' then cur := cur || jsonb_build_object('auto_lock_score', zp_private.adm_int(x, 'auto_lock_score', 20, 1000000)); end if;
  if x ? 'auto_lock_minutes' then cur := cur || jsonb_build_object('auto_lock_minutes', zp_private.adm_int(x, 'auto_lock_minutes', 10, 525600)); end if;
  for k in select jsonb_object_keys(coalesce(x->'weights', '{}'::jsonb)) loop
    if k not in ('low', 'medium', 'high') then return jsonb_build_object('ok', false, 'error', 'bad_weight'); end if;
    cur := jsonb_set(cur, array['weights', k], to_jsonb(zp_private.adm_int(x->'weights', k, 0, 1000)), true);
  end loop;
  for k in select jsonb_object_keys(coalesce(x->'solve', '{}'::jsonb)) loop
    if not lim ? k or k like '%per_min' or k in ('device_accounts_per_day', 'event_per_kind_hour') then return jsonb_build_object('ok', false, 'error', 'bad_solve_key'); end if;
    cur := jsonb_set(cur, array['solve', k], to_jsonb(zp_private.adm_int(x->'solve', k, (lim->k->>0)::bigint, (lim->k->>1)::bigint)), true);
  end loop;
  for k in select jsonb_object_keys(coalesce(x->'rl', '{}'::jsonb)) loop
    if not lim ? k or not (k like '%per_min' or k in ('device_accounts_per_day', 'event_per_kind_hour')) then return jsonb_build_object('ok', false, 'error', 'bad_rl_key'); end if;
    cur := jsonb_set(cur, array['rl', k], to_jsonb(zp_private.adm_int(x->'rl', k, (lim->k->>0)::bigint, (lim->k->>1)::bigint)), true);
  end loop;
  update public.reward_config set value = cur, updated_at = now() where key = 'security';
  return jsonb_build_object('ok', true, 'config', cur);
end $$;

create or replace function zp_private.adm_sec_device(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with d as (select btrim(coalesce(p->>'deviceId', '')) as id)
  select jsonb_build_object('ok', true,
    'lock', (select to_jsonb(l) from zp_private.device_locks l, d where l.device_id = d.id),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('userId', ud.user_id, 'email', u.email, 'firstAt', ud.first_at, 'lastAt', ud.last_at,
                   'lock', (select level from zp_private.account_locks l where l.user_id = ud.user_id and (l.until is null or l.until > now())))
                   order by ud.last_at desc), '[]'::jsonb)
                 from zp_private.user_devices ud join d on ud.device_id = d.id left join auth.users u on u.id = ud.user_id))
$$;

-- user list: show the security lock too
create or replace function zp_private.adm_user_search(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with q as (select btrim(coalesce(p->>'q', '')) as q)
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x."createdAt" desc), '[]'::jsonb))
  from (
    select u.id, u.email, coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name') as name,
           u.raw_app_meta_data->>'provider' as provider, u.created_at as "createdAt", u.last_sign_in_at as "lastSignInAt",
           pr.invite_code as "inviteCode", gs.coins, gs.level, gs.solved_count as solved, gs.updated_at as "savedAt",
           zp_private.is_blocked(u.id) as blocked,
           (select level from zp_private.account_locks l where l.user_id = u.id and (l.until is null or l.until > now())) as "lock",
           (select status from zp_private.sec_flags f where f.user_id = u.id) as "flag"
    from auth.users u cross join q
    left join public.profiles pr on pr.id = u.id
    left join public.game_saves gs on gs.user_id = u.id
    where q.q = ''
       or u.id::text = lower(q.q)
       or u.email ilike '%' || q.q || '%'
       or coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') ilike '%' || q.q || '%'
       or pr.invite_code = upper(q.q)
       or exists (select 1 from zp_private.user_devices ud where ud.user_id = u.id and ud.device_id = q.q)
    order by u.created_at desc limit 50
  ) x
$$;

-- gateway: reason (≥3 chars) required for the new account / config changes
do $$
declare d text;
begin
  select pg_get_functiondef('public.zp_admin_gateway(text,uuid,int,text,jsonb,text)'::regprocedure) into d;
  if position('''user_hardblock''' in d) = 0 then
    d := replace(d, '''anticheat_set'')', '''anticheat_set'', ''user_lock'', ''user_hardblock'', ''user_kick'', ''user_unlock'', ''sec_config_set'', ''sec_flag_review'')');
    if position('''user_hardblock''' in d) = 0 then raise exception 'gateway anchor not found'; end if;
    execute d;
  end if;
end $$;
revoke all on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) to service_role;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'zp_private'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
