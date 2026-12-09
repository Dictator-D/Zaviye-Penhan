-- 007_admin_panel.sql — private admin panel backend (see docs/admin-panel.md). Applied live 2026-12-09.
-- Combines zp-admin 005_admin_core + 006 head + 007 views. The admin allowlist row is NOT in git:
--   insert into zp_private.admins(user_id, note) values ('<owner auth uid>', 'owner');
-- 005_admin_core.sql — private admin panel backend («پنل زاویه پنهان»)
-- Everything lives in zp_private (NOT exposed by PostgREST) except ONE gateway function,
-- public.zp_admin_gateway, which is executable ONLY by service_role (the Worker's secret key)
-- and additionally checks the Worker ADMIN_TOKEN hash, the admin allowlist and the
-- admin session epoch. Every call (allowed or denied) is written to zp_private.admin_audit_log.
-- No secrets in this file.

create schema if not exists zp_private;
revoke all on schema zp_private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists zp_private.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  pin_hash text,                       -- bcrypt (pgcrypto crypt/gen_salt('bf'))
  pin_set_at timestamptz,
  failed_count int not null default 0,
  locked_until timestamptz,
  session_epoch int not null default 1,  -- bump = every admin session token is invalid
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists zp_private.admin_audit_log (
  id bigserial primary key,
  admin_id uuid,                       -- caller (verified JWT user id), also for denied calls
  action text not null,
  target text,
  ok boolean not null,
  detail jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_at on zp_private.admin_audit_log(created_at desc);

create table if not exists zp_private.user_flags (
  user_id uuid primary key references auth.users(id) on delete cascade,
  blocked boolean not null default false,
  reason text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- coins the admin removed that the next cloud save of that player must also drop
create table if not exists zp_private.admin_coin_debits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pending int not null default 0 check (pending >= 0),
  updated_at timestamptz not null default now()
);

-- plain text of codes created from the panel (so the admin can copy them again later)
create table if not exists zp_private.gift_code_text (
  code_id bigint primary key references public.gift_codes(id) on delete cascade,
  code text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);

revoke all on all tables in schema zp_private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function zp_private.is_blocked(p_user uuid) returns boolean
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce((select blocked from zp_private.user_flags where user_id = p_user), false)
$$;

create or replace function zp_private.adm_uuid(p jsonb, k text) returns uuid
language plpgsql immutable as $$
begin
  if coalesce(p->>k, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'bad_%', k using errcode = '22023';
  end if;
  return (p->>k)::uuid;
end $$;

create or replace function zp_private.adm_int(p jsonb, k text, lo bigint, hi bigint) returns int
language plpgsql immutable as $$
begin
  if coalesce(p->>k, '') !~ '^-?[0-9]{1,10}$' or (p->>k)::bigint < lo or (p->>k)::bigint > hi then
    raise exception 'bad_%', k using errcode = '22023';
  end if;
  return (p->>k)::int;
end $$;

create or replace function zp_private.adm_text(p jsonb, k text, minlen int, maxlen int) returns text
language plpgsql immutable as $$
declare v text := btrim(coalesce(p->>k, ''));
begin
  if length(v) < minlen or length(v) > maxlen then
    raise exception 'bad_%', k using errcode = '22023';
  end if;
  return nullif(v, '');
end $$;

create or replace function zp_private.pin_ok(p_pin text) returns boolean
language sql immutable as $$
  select p_pin ~ '^[0-9]{6,12}$'
     and p_pin !~ '^(.)\1+$'
     and position(p_pin in '01234567890123456789') = 0
     and position(p_pin in '98765432109876543210') = 0
$$;

-- ---------------------------------------------------------------------------
-- Auth actions
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_auth_status(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'admin', true, 'pinSet', pin_hash is not null,
    'lockedUntil', case when locked_until > now() then locked_until end,
    'email', (select email from auth.users where id = a))
  from zp_private.admins where user_id = a
$$;

create or replace function zp_private.adm_pin_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private, extensions as $$
declare r zp_private.admins; pin text := coalesce(p->>'pin', '');
begin
  select * into r from zp_private.admins where user_id = a for update;
  if r.pin_hash is not null then return jsonb_build_object('ok', false, 'error', 'pin_already_set'); end if;
  if not zp_private.pin_ok(pin) then return jsonb_build_object('ok', false, 'error', 'weak_pin'); end if;
  update zp_private.admins set pin_hash = extensions.crypt(pin, extensions.gen_salt('bf', 10)), pin_set_at = now(),
         failed_count = 0, locked_until = null, session_epoch = session_epoch + 1, last_login_at = now()
   where user_id = a returning * into r;
  return jsonb_build_object('ok', true, 'epoch', r.session_epoch);
end $$;

create or replace function zp_private.adm_pin_verify(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private, extensions as $$
declare r zp_private.admins; pin text := coalesce(p->>'pin', ''); lock_min int;
begin
  select * into r from zp_private.admins where user_id = a for update;
  if r.pin_hash is null then return jsonb_build_object('ok', false, 'error', 'pin_not_set'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'lockedUntil', r.locked_until);
  end if;
  if pin ~ '^[0-9]{6,12}$' and extensions.crypt(pin, r.pin_hash) = r.pin_hash then
    update zp_private.admins set failed_count = 0, locked_until = null, last_login_at = now() where user_id = a;
    return jsonb_build_object('ok', true, 'epoch', r.session_epoch);
  end if;
  r.failed_count := r.failed_count + 1;
  if r.failed_count % 5 = 0 then
    -- 5 wrong PINs: 15 min, 10: 30 min, 15: 60 min ... capped at 24 h
    lock_min := least(1440, 15 * power(2, (r.failed_count / 5) - 1)::int);
    r.locked_until := now() + make_interval(mins => lock_min);
  end if;
  update zp_private.admins set failed_count = r.failed_count, locked_until = r.locked_until where user_id = a;
  return jsonb_build_object('ok', false, 'error', case when r.locked_until > now() then 'locked' else 'wrong_pin' end,
    'remaining', 5 - (r.failed_count % 5), 'lockedUntil', case when r.locked_until > now() then r.locked_until end);
end $$;

create or replace function zp_private.adm_pin_change(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private, extensions as $$
declare v jsonb; r zp_private.admins;
begin
  v := zp_private.adm_pin_verify(a, jsonb_build_object('pin', p->>'oldPin'));
  if not (v->>'ok')::boolean then return v; end if;
  if not zp_private.pin_ok(coalesce(p->>'newPin', '')) then return jsonb_build_object('ok', false, 'error', 'weak_pin'); end if;
  update zp_private.admins set pin_hash = extensions.crypt(p->>'newPin', extensions.gen_salt('bf', 10)), pin_set_at = now(),
         session_epoch = session_epoch + 1 where user_id = a returning * into r;
  return jsonb_build_object('ok', true, 'epoch', r.session_epoch);
end $$;

create or replace function zp_private.adm_logout(a uuid, p jsonb) returns jsonb
language sql security definer set search_path = public, zp_private as $$
  update zp_private.admins set session_epoch = session_epoch + 1 where user_id = a
  returning jsonb_build_object('ok', true)
$$;

-- used by Worker-side actions (app config, telegram): only the gate + audit row
create or replace function zp_private.adm_authz(a uuid, p jsonb) returns jsonb
language sql stable as $$ select jsonb_build_object('ok', true) $$;

-- ---------------------------------------------------------------------------
-- Dashboard
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_dashboard(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true,
    'users', (select count(*) from auth.users),
    'profiles', (select count(*) from public.profiles),
    'newToday', (select count(*) from auth.users where zp_private.tehran_day(created_at) = zp_private.tehran_day()),
    'activeToday', (select count(*) from zp_private.active_days where day = zp_private.tehran_day()),
    'active7d', (select count(distinct user_id) from zp_private.active_days where day > zp_private.tehran_day() - 7),
    'saves', (select count(*) from public.game_saves),
    'redemptions', (select count(*) from public.gift_redemptions),
    'redemptionsToday', (select count(*) from public.gift_redemptions where zp_private.tehran_day(created_at) = zp_private.tehran_day()),
    'failedRedeemsToday', (select count(*) from zp_private.redeem_attempts where not ok and zp_private.tehran_day(created_at) = zp_private.tehran_day()),
    'activeCodes', (select count(*) from public.gift_codes where active and (expires_at is null or expires_at > now()) and uses < max_uses),
    'purchases', (select count(*) from public.myket_purchases),
    'purchaseCoins', (select coalesce(sum(coins), 0) from public.myket_purchases),
    'pendingGrants', (select count(*) from public.coin_grants where claimed_at is null),
    'blocked', (select count(*) from zp_private.user_flags where blocked),
    'clampsToday', (select count(*) from zp_private.ac_events where kind = 'clamped' and zp_private.tehran_day(created_at) = zp_private.tehran_day()),
    'notifications', (select count(*) from public.notifications where deleted_at is null),
    'telegram', zp_private.cfg('telegram'),
    'serverTime', now())
$$;

-- ---------------------------------------------------------------------------
-- Gift codes
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_gc_list(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb))
  from (
    select g.id, g.label, g.coins, g.max_uses as "maxUses", g.uses, g.expires_at as "expiresAt", g.active, g.note,
           g.created_at as "createdAt", t.code,
           case when not g.active then 'inactive'
                when g.expires_at is not null and g.expires_at <= now() then 'expired'
                when g.uses >= g.max_uses then 'used_up' else 'live' end as status
    from public.gift_codes g left join zp_private.gift_code_text t on t.code_id = g.id
    order by g.id desc limit 300
  ) x
$$;

create or replace function zp_private.adm_gc_remember(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private, extensions as $$
declare cid bigint := zp_private.adm_int(p, 'id', 1, 2000000000); code text := upper(coalesce(p->>'code', ''));
begin
  -- only store when the text really hashes to that code (normalised like redeem does)
  if not exists (select 1 from public.gift_codes where id = cid
                 and code_hash = encode(extensions.digest(zp_private.normalise_code(code), 'sha256'), 'hex')) then
    return jsonb_build_object('ok', false, 'error', 'mismatch');
  end if;
  insert into zp_private.gift_code_text(code_id, code, created_by) values (cid, left(code, 64), a)
  on conflict (code_id) do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function zp_private.adm_gc_set_active(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cid bigint := zp_private.adm_int(p, 'id', 1, 2000000000); n int;
begin
  update public.gift_codes set active = coalesce((p->>'active')::boolean, false) where id = cid;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n = 1);
end $$;

create or replace function zp_private.adm_gc_update(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cid bigint := zp_private.adm_int(p, 'id', 1, 2000000000); g public.gift_codes;
begin
  select * into g from public.gift_codes where id = cid for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p ? 'maxUses' then
    g.max_uses := zp_private.adm_int(p, 'maxUses', greatest(g.uses, 1), 1000000);
  end if;
  if p ? 'expiresAt' then
    g.expires_at := case when coalesce(p->>'expiresAt', '') = '' then null else (p->>'expiresAt')::timestamptz end;
  end if;
  if p ? 'label' then g.label := coalesce(zp_private.adm_text(p, 'label', 1, 60), g.label); end if;
  if p ? 'note' then g.note := zp_private.adm_text(p, 'note', 0, 200); end if;
  update public.gift_codes set max_uses = g.max_uses, expires_at = g.expires_at, label = g.label, note = g.note where id = cid;
  return jsonb_build_object('ok', true);
end $$;

create or replace function zp_private.adm_gc_redemptions(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb))
  from (
    select r.user_id as "userId", u.email, coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name') as name,
           r.created_at as at, g.id as "codeId", g.label, g.coins
    from public.gift_redemptions r join public.gift_codes g on g.id = r.code_id
    left join auth.users u on u.id = r.user_id
    where (p->>'id') is null or r.code_id = (p->>'id')::bigint
    order by r.created_at desc limit 300
  ) x
$$;

create or replace function zp_private.adm_gc_failed(a uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, zp_private as $$
declare res jsonb;
begin
  -- redeem_attempts columns beyond (user_id, ok, created_at) are optional (to_jsonb keeps whatever exists)
  select coalesce(jsonb_agg(to_jsonb(ra) - 'user_id' || jsonb_build_object('userId', ra.user_id, 'email', u.email)
                            order by ra.created_at desc), '[]'::jsonb)
    into res
    from (select * from zp_private.redeem_attempts where not ok order by created_at desc limit 300) ra
    left join auth.users u on u.id = ra.user_id;
  return jsonb_build_object('ok', true, 'items', res,
    'rateLimited', (select coalesce(jsonb_agg(jsonb_build_object('userId', user_id, 'email', (select email from auth.users where id = q.user_id),
                                   'failsHour', f, 'triesDay', t)), '[]'::jsonb)
                    from (select user_id, count(*) filter (where not ok and created_at > now() - interval '1 hour') f,
                                 count(*) filter (where created_at > now() - interval '24 hours') t
                          from zp_private.redeem_attempts group by user_id) q
                    where f >= 8 or t >= 40));
end $$;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_user_search(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with q as (select btrim(coalesce(p->>'q', '')) as q)
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x."createdAt" desc), '[]'::jsonb))
  from (
    select u.id, u.email, coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name') as name,
           u.raw_app_meta_data->>'provider' as provider, u.created_at as "createdAt", u.last_sign_in_at as "lastSignInAt",
           pr.invite_code as "inviteCode", gs.coins, gs.level, gs.solved_count as solved, gs.updated_at as "savedAt",
           zp_private.is_blocked(u.id) as blocked
    from auth.users u cross join q
    left join public.profiles pr on pr.id = u.id
    left join public.game_saves gs on gs.user_id = u.id
    where q.q = ''
       or u.id::text = lower(q.q)
       or u.email ilike '%' || q.q || '%'
       or coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') ilike '%' || q.q || '%'
       or pr.invite_code = upper(q.q)
    order by u.created_at desc limit 50
  ) x
$$;

create or replace function zp_private.adm_user_detail(a uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); u auth.users; gs public.game_saves; res jsonb;
begin
  select * into u from auth.users where id = uid;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into gs from public.game_saves where user_id = uid;
  res := jsonb_build_object('ok', true,
    'user', jsonb_build_object('id', u.id, 'email', u.email,
       'name', coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name'),
       'avatar', u.raw_user_meta_data->>'avatar_url', 'provider', u.raw_app_meta_data->>'provider',
       'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at),
    'profile', (select to_jsonb(pr) from public.profiles pr where id = uid),
    'save', case when gs.user_id is null then null else jsonb_build_object(
       'coins', gs.coins, 'level', gs.level, 'stars', gs.stars_total, 'solved', gs.solved_count, 'updatedAt', gs.updated_at,
       'hearts', gs.save_data->'hearts', 'freeClueVouchers', gs.save_data->'freeClueVouchers',
       'bonusWheelTickets', gs.save_data->'bonusWheelTickets', 'xp', gs.save_data->'xp',
       'activeCaseId', gs.save_data->'activeCaseId', 'acv', gs.save_data->'acv') end,
    'ledgerBalance', (select coalesce(sum(delta), 0) from public.coin_ledger where user_id = uid),
    'ledger', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'delta', delta, 'reason', reason, 'at', created_at, 'meta', meta) order by id desc), '[]'::jsonb)
               from (select * from public.coin_ledger where user_id = uid order by id desc limit 40) l),
    'grants', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'reason', reason, 'claimedAt', claimed_at, 'at', created_at) order by id desc), '[]'::jsonb)
               from (select * from public.coin_grants where user_id = uid order by id desc limit 30) g),
    'redemptions', (select coalesce(jsonb_agg(jsonb_build_object('codeId', r.code_id, 'label', gc.label, 'coins', gc.coins, 'at', r.created_at) order by r.created_at desc), '[]'::jsonb)
               from public.gift_redemptions r join public.gift_codes gc on gc.id = r.code_id where r.user_id = uid),
    'purchases', (select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'coins', coins, 'orderId', order_id, 'at', verified_at) order by verified_at desc), '[]'::jsonb)
               from public.myket_purchases where user_id = uid),
    'flags', (select to_jsonb(f) from zp_private.user_flags f where user_id = uid),
    'pendingDebit', (select pending from zp_private.admin_coin_debits where user_id = uid),
    'anticheat', (select to_jsonb(s) from zp_private.ac_state s where user_id = uid),
    'ceiling', zp_private.coin_ceiling(uid, coalesce(gs.solved_count, 0)),
    'referrals', jsonb_build_object('invited', (select count(*) from public.referrals where referrer_id = uid),
                                    'referredBy', (select referred_by from public.profiles where id = uid)),
    'telegram', (select to_jsonb(t) from public.telegram_links t where user_id = uid),
    'limits', jsonb_build_object(
       'failsHour', (select count(*) from zp_private.redeem_attempts where user_id = uid and not ok and created_at > now() - interval '1 hour'),
       'triesDay', (select count(*) from zp_private.redeem_attempts where user_id = uid and created_at > now() - interval '24 hours'),
       'adsToday', (select count(*) from public.ad_rewards where user_id = uid and day = zp_private.tehran_day())),
    'acEvents', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'detail', detail, 'at', created_at) order by id desc), '[]'::jsonb)
               from (select * from zp_private.ac_events where user_id = uid order by id desc limit 10) e));
  return res;
end $$;

-- direct reward (coin_grants → the player is notified by trigger and collects it on next sync)
create or replace function zp_private.grant_chunks(p_user uuid, p_amount int, p_reason text, p_batch text) returns int
language plpgsql security definer set search_path = public, zp_private as $$
declare left_ int := p_amount; part int; i int := 0;
begin
  while left_ > 0 loop
    part := least(1000, left_);
    i := i + 1;
    insert into public.coin_grants(user_id, amount, reason, ref_key)
    values (p_user, part, p_reason, 'adm:' || p_batch || ':' || p_user || ':' || i)
    on conflict (ref_key) do nothing;
    left_ := left_ - part;
  end loop;
  return i;
end $$;

create or replace function zp_private.adm_user_grant(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare amt int := zp_private.adm_int(p, 'amount', 1, 10000);
        reason text := coalesce(zp_private.adm_text(p, 'reason', 0, 40), 'admin_gift');
        batch text := coalesce(nullif(p->>'batch', ''), replace(gen_random_uuid()::text, '-', ''));
        n int := 0; uid uuid;
begin
  if reason !~ '^[a-z0-9_]{3,40}$' then reason := 'admin_gift'; end if;
  if coalesce(p->>'all', 'false')::boolean then
    for uid in select id from public.profiles where not zp_private.is_blocked(id) loop
      perform zp_private.grant_chunks(uid, amt, reason, batch);
      n := n + 1;
    end loop;
  else
    uid := zp_private.adm_uuid(p, 'id');
    if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    perform zp_private.grant_chunks(uid, amt, reason, batch);
    n := 1;
  end if;
  return jsonb_build_object('ok', true, 'users', n, 'batch', batch);
end $$;

-- balance edit: + → coin grant(s); − → ledger debit + cloud save cut now + same cut on the next upload
create or replace function zp_private.adm_user_adjust(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id');
        delta int := zp_private.adm_int(p, 'delta', -1000000, 10000);
        why text := zp_private.adm_text(p, 'reason', 3, 200);
        ref text := 'adm_adj:' || replace(gen_random_uuid()::text, '-', '');
        cur int; cut int;
begin
  if delta = 0 then return jsonb_build_object('ok', false, 'error', 'bad_delta'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if delta > 0 then
    perform zp_private.grant_chunks(uid, delta, 'admin_adjust', ref);
    return jsonb_build_object('ok', true, 'mode', 'grant', 'amount', delta);
  end if;
  select coins into cur from public.game_saves where user_id = uid for update;
  cut := least(-delta, greatest(coalesce(cur, 0), 0));
  insert into public.coin_ledger(user_id, delta, reason, ref_key, meta)
  values (uid, delta, 'spend:admin_adjust', ref, jsonb_build_object('reason', why, 'admin', a));
  if cur is not null then
    perform set_config('zp.admin_edit', '1', true);
    update public.game_saves set coins = greatest(0, coins + delta),
           save_data = jsonb_set(save_data, '{coins}', to_jsonb(greatest(0, coins + delta)), true)
     where user_id = uid;
    perform set_config('zp.admin_edit', '', true);
  end if;
  insert into zp_private.admin_coin_debits(user_id, pending) values (uid, -delta)
  on conflict (user_id) do update set pending = least(2000000000, zp_private.admin_coin_debits.pending - delta), updated_at = now();
  return jsonb_build_object('ok', true, 'mode', 'debit', 'amount', delta, 'cloudBefore', cur,
                            'cloudAfter', case when cur is null then null else greatest(0, cur + delta) end);
end $$;

-- safe edit of a few save fields (cloud copy; the game adopts it on the next sign-in restore)
create or replace function zp_private.adm_user_save_patch(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); sd jsonb; f jsonb := coalesce(p->'fields', '{}'::jsonb); k text;
begin
  select save_data into sd from public.game_saves where user_id = uid for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_save'); end if;
  for k in select jsonb_object_keys(f) loop
    if k = 'hearts' then sd := jsonb_set(sd, '{hearts}', to_jsonb(zp_private.adm_int(f, k, 0, 5)));
    elsif k = 'freeClueVouchers' then sd := jsonb_set(sd, '{freeClueVouchers}', to_jsonb(zp_private.adm_int(f, k, 0, 999)));
    elsif k = 'bonusWheelTickets' then sd := jsonb_set(sd, '{bonusWheelTickets}', to_jsonb(zp_private.adm_int(f, k, 0, 999)));
    elsif k = 'xp' then sd := jsonb_set(sd, '{xp}', to_jsonb(zp_private.adm_int(f, k, 0, 10000000)));
    else raise exception 'bad_field_%', k using errcode = '22023';
    end if;
  end loop;
  perform set_config('zp.admin_edit', '1', true);
  update public.game_saves set save_data = sd, updated_at = now() where user_id = uid;
  perform set_config('zp.admin_edit', '', true);
  return jsonb_build_object('ok', true);
end $$;

create or replace function zp_private.adm_user_block(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); b boolean := coalesce((p->>'blocked')::boolean, false);
begin
  if uid = a then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into zp_private.user_flags(user_id, blocked, reason, updated_by, updated_at)
  values (uid, b, zp_private.adm_text(p, 'reason', 0, 200), a, now())
  on conflict (user_id) do update set blocked = excluded.blocked, reason = excluded.reason,
     updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true, 'blocked', b);
end $$;

create or replace function zp_private.adm_user_reset_limits(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); n1 int; n2 int;
begin
  delete from zp_private.redeem_attempts where user_id = uid; get diagnostics n1 = row_count;
  delete from zp_private.telegram_link_codes where user_id = uid and used_at is null; get diagnostics n2 = row_count;
  return jsonb_build_object('ok', true, 'redeemAttempts', n1, 'linkCodes', n2);
end $$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_notif_send(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid; k text := coalesce(p->>'kind', 'system'); nid bigint;
begin
  if coalesce(p->>'userId', '') <> '' then
    uid := zp_private.adm_uuid(p, 'userId');
    if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  if k not in ('coin', 'case', 'system', 'event', 'message') then k := 'system'; end if;
  insert into public.notifications(user_id, kind, title, body, payload, ref_key, starts_at, expires_at)
  values (uid, k, zp_private.adm_text(p, 'title', 1, 120), zp_private.adm_text(p, 'body', 0, 1000),
          coalesce(p->'payload', '{}'::jsonb), nullif(p->>'refKey', ''),
          coalesce(nullif(p->>'startsAt', '')::timestamptz, now()), nullif(p->>'expiresAt', '')::timestamptz)
  on conflict do nothing
  returning id into nid;
  return jsonb_build_object('ok', nid is not null, 'id', nid, 'error', case when nid is null then 'duplicate' end);
end $$;

create or replace function zp_private.adm_notif_list(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb))
  from (select n.id, n.user_id as "userId", u.email, n.kind, n.title, n.body, n.starts_at as "startsAt", n.expires_at as "expiresAt",
               n.created_at as "createdAt", n.deleted_at as "deletedAt",
               case when n.user_id is null then (select count(*) from public.notification_reads r where r.notification_id = n.id)
                    else (case when n.read_at is not null then 1 else 0 end) end as reads
        from public.notifications n left join auth.users u on u.id = n.user_id
        where coalesce(p->>'scope', 'all') = 'all' or (p->>'scope' = 'broadcast' and n.user_id is null)
        order by n.id desc limit 100) x
$$;

create or replace function zp_private.adm_notif_delete(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare n int;
begin
  update public.notifications set deleted_at = now() where id = zp_private.adm_int(p, 'id', 1, 2000000000) and deleted_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n = 1);
end $$;

-- ---------------------------------------------------------------------------
-- Live config (Telegram reward); app config lives in Worker KV
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_telegram_get(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'config', zp_private.cfg('telegram'),
    'rewarded', (select count(*) from public.channel_rewards), 'linked', (select count(*) from public.telegram_links))
$$;

-- channel / reward / disable (enabling goes through the Worker, which checks the bot first)
create or replace function zp_private.adm_telegram_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := coalesce(zp_private.cfg('telegram'), '{}'::jsonb); ch text;
begin
  if p ? 'channel' then
    ch := regexp_replace(regexp_replace(coalesce(p->>'channel', ''), '^https?://t\.me/', '', 'i'), '^@', '');
    if ch <> '' and ch !~ '^[A-Za-z][A-Za-z0-9_]{4,31}$' then return jsonb_build_object('ok', false, 'error', 'bad_channel'); end if;
    cur := cur || jsonb_build_object('channel', ch);
  end if;
  if p ? 'reward' then cur := cur || jsonb_build_object('reward', zp_private.adm_int(p, 'reward', 1, 1000)); end if;
  if p ? 'enabled' then
    if (p->>'enabled')::boolean and not coalesce((p->>'_verified')::boolean, false) then
      return jsonb_build_object('ok', false, 'error', 'enable_via_worker');
    end if;
    cur := cur || jsonb_build_object('enabled', (p->>'enabled')::boolean);
  end if;
  update public.reward_config set value = cur, updated_at = now() where key = 'telegram';
  return jsonb_build_object('ok', true, 'config', cur);
end $$;

create or replace function zp_private.adm_audit_list(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb))
  from (select l.id, l.admin_id as "adminId", u.email, l.action, l.target, l.ok, l.detail, l.ip, l.created_at as at
        from zp_private.admin_audit_log l left join auth.users u on u.id = l.admin_id
        where coalesce((p->>'deniedOnly')::boolean, false) = false or not l.ok
        order by l.id desc limit 150) x
$$;

-- ---------------------------------------------------------------------------
-- Gateway (the only entry point; service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.zp_admin_gateway(
  p_token text, p_admin uuid, p_epoch int, p_action text, p_args jsonb default '{}'::jsonb, p_ip text default null
) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare
  adm zp_private.admins;
  res jsonb;
  args jsonb := coalesce(p_args, '{}'::jsonb);
  safe_args jsonb;
  target text;
  auth_action boolean := p_action in ('auth_status', 'pin_set', 'pin_verify');
begin
  safe_args := args - 'pin' - 'oldPin' - 'newPin' - '_verified';
  if length(safe_args::text) > 4000 then safe_args := jsonb_build_object('truncated', true); end if;
  target := coalesce(args->>'id', args->>'userId');

  if not zp_private.check_admin(p_token) or p_admin is null or coalesce(p_action, '') !~ '^[a-z_]{2,40}$' then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || left(coalesce(p_action, '?'), 40), target, false, jsonb_build_object('why', 'gateway'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into adm from zp_private.admins where user_id = p_admin;
  if not found then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || p_action, target, false, jsonb_build_object('why', 'not_admin'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if not auth_action and (adm.pin_hash is null or p_epoch is distinct from adm.session_epoch) then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || p_action, target, false, jsonb_build_object('why', 'session'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'session_expired');
  end if;

  if not exists (select 1 from pg_proc where proname = 'adm_' || p_action and pronamespace = 'zp_private'::regnamespace) then
    return jsonb_build_object('ok', false, 'error', 'unknown_action');
  end if;

  begin
    execute format('select zp_private.%I($1, $2)', 'adm_' || p_action) into res using p_admin, args;
  exception when others then
    res := jsonb_build_object('ok', false, 'error', case when sqlstate = '22023' then sqlerrm else 'server_error' end,
                              'detail', left(sqlerrm, 200));
  end;

  if p_action <> 'auth_status' then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, p_action, target, coalesce((res->>'ok')::boolean, false),
            safe_args || jsonb_build_object('result', left(coalesce(res->>'error', res->>'mode', ''), 60)), left(p_ip, 64));
  end if;
  return coalesce(res, jsonb_build_object('ok', false, 'error', 'forbidden'));
end $$;

revoke all on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) to service_role;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'zp_private'::regnamespace
           and (proname like 'adm\_%' or proname in ('grant_chunks', 'is_blocked', 'pin_ok')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
-- temporary restriction (auto-lifts at blocked_until; null = permanent while blocked)
alter table zp_private.user_flags add column if not exists blocked_until timestamptz;

create or replace function zp_private.is_blocked(p_user uuid) returns boolean
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce((select blocked and (blocked_until is null or blocked_until > now())
                   from zp_private.user_flags where user_id = p_user), false)
$$;
revoke all on function zp_private.is_blocked(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Server error / abuse log (written by the Worker; no PII beyond the user id;
-- the client IP is stored only as a salted hash prefix so one source can be grouped)
-- ---------------------------------------------------------------------------
create table if not exists zp_private.error_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  source text not null,        -- worker | rpc
  route text,
  status int,
  code text,                   -- error code from the response body (invalid_code, rate_limited, internal …)
  user_id uuid,
  ip_hash text,
  detail jsonb
);
create index if not exists error_log_at on zp_private.error_log(at desc);
create index if not exists error_log_user on zp_private.error_log(user_id, at desc);
revoke all on table zp_private.error_log from public, anon, authenticated;

create or replace function public.zp_srv_log(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare n int;
begin
  if not zp_private.check_admin(p_token) or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  insert into zp_private.error_log(source, route, status, code, user_id, ip_hash, detail)
  select left(coalesce(r->>'source', 'worker'), 16), left(r->>'route', 80),
         case when (r->>'status') ~ '^[0-9]{1,3}$' then (r->>'status')::int end,
         left(r->>'code', 60),
         case when (r->>'userId') ~* '^[0-9a-f-]{36}$' then (r->>'userId')::uuid end,
         left(r->>'ipHash', 16),
         case when jsonb_typeof(r->'detail') = 'object' and length((r->'detail')::text) < 2000 then r->'detail' end
  from jsonb_array_elements(p_rows) with ordinality as t(r, i) where i <= 20;
  get diagnostics n = row_count;
  if random() < 0.02 then delete from zp_private.error_log where at < now() - interval '45 days'; end if;
  return jsonb_build_object('ok', true, 'n', n);
end $$;
revoke all on function public.zp_srv_log(text, jsonb) from public, anon, authenticated;
grant execute on function public.zp_srv_log(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- More admin actions
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_user_block(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); b boolean := coalesce((p->>'blocked')::boolean, false);
        until_ timestamptz := case when b and coalesce(p->>'minutes', '') ~ '^[0-9]{1,6}$' and (p->>'minutes')::int > 0
                                   then now() + make_interval(mins => (p->>'minutes')::int) end;
begin
  if uid = a then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into zp_private.user_flags(user_id, blocked, blocked_until, reason, updated_by, updated_at)
  values (uid, b, until_, zp_private.adm_text(p, 'reason', 0, 200), a, now())
  on conflict (user_id) do update set blocked = excluded.blocked, blocked_until = excluded.blocked_until,
     reason = excluded.reason, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('ok', true, 'blocked', b, 'until', until_);
end $$;

-- reset ONE case (its progress, solved flag and stars); nothing else in the save changes
create or replace function zp_private.adm_user_case_reset(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare uid uuid := zp_private.adm_uuid(p, 'id'); cid int := zp_private.adm_int(p, 'caseId', 1, 100000);
        sd jsonb; solved jsonb; stars jsonb;
begin
  select save_data into sd from public.game_saves where user_id = uid for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_save'); end if;
  if not (coalesce(sd->'cases', '{}'::jsonb) ? cid::text) and not coalesce(sd->'solvedStages', '[]'::jsonb) @> to_jsonb(cid) then
    return jsonb_build_object('ok', false, 'error', 'case_not_in_save');
  end if;
  sd := jsonb_set(sd, '{cases}', coalesce(sd->'cases', '{}'::jsonb) - cid::text, true);
  select coalesce(jsonb_agg(v), '[]'::jsonb) into solved from jsonb_array_elements(coalesce(sd->'solvedStages', '[]'::jsonb)) v where v <> to_jsonb(cid);
  sd := jsonb_set(sd, '{solvedStages}', solved, true);
  stars := coalesce(sd->'stars', '{}'::jsonb) - cid::text;
  sd := jsonb_set(sd, '{stars}', stars, true);
  if (sd->>'activeCaseId') = cid::text then sd := jsonb_set(sd, '{activeCaseId}', 'null'::jsonb); end if;
  perform set_config('zp.admin_edit', '1', true);
  update public.game_saves set save_data = sd, solved_count = jsonb_array_length(solved),
         stars_total = (select coalesce(sum((value)::int), 0) from jsonb_each_text(stars) where value ~ '^[0-9]+$'),
         updated_at = now()
   where user_id = uid;
  perform set_config('zp.admin_edit', '', true);
  return jsonb_build_object('ok', true, 'caseId', cid, 'solved', jsonb_array_length(solved));
end $$;

-- sync / support status of one player
create or replace function zp_private.adm_user_sync(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true,
    'lastSaveAt', (select updated_at from public.game_saves where user_id = u.id),
    'acv', (select save_data->'acv' from public.game_saves where user_id = u.id),
    'clientUpdatedAt', (select save_data->'updatedAt' from public.game_saves where user_id = u.id),
    'lastSignInAt', u.last_sign_in_at,
    'lastClaimAt', (select max(claimed_at) from public.coin_grants where user_id = u.id),
    'pendingGrants', (select count(*) from public.coin_grants where user_id = u.id and claimed_at is null),
    'lastActiveDay', (select max(day) from zp_private.active_days where user_id = u.id),
    'lastRedeemAt', (select max(created_at) from zp_private.redeem_attempts where user_id = u.id),
    'lastPurchaseAt', (select max(verified_at) from public.myket_purchases where user_id = u.id),
    'lastClamp', (select jsonb_build_object('at', created_at, 'detail', detail) from zp_private.ac_events
                  where user_id = u.id and kind in ('clamped', 'restricted_hold') order by id desc limit 1),
    'lastError', (select jsonb_build_object('at', at, 'route', route, 'status', status, 'code', code)
                  from zp_private.error_log where user_id = u.id order by id desc limit 1),
    'errors24h', (select count(*) from zp_private.error_log where user_id = u.id and at > now() - interval '24 hours'),
    'flags', (select jsonb_build_object('blocked', f.blocked, 'until', f.blocked_until, 'reason', f.reason,
                     'active', zp_private.is_blocked(u.id)) from zp_private.user_flags f where f.user_id = u.id))
  from auth.users u where u.id = zp_private.adm_uuid(p, 'id')
$$;

create or replace function zp_private.adm_tg_rewards(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb))
  from (select c.user_id as "userId", u.email, c.tg_user_id::text as "tgUserId", c.channel, c.amount, c.created_at as at
        from public.channel_rewards c left join auth.users u on u.id = c.user_id
        order by c.created_at desc limit 300) x
$$;

-- server error log, filterable (source, route prefix, code, user, ip hash, hours)
create or replace function zp_private.adm_errors(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'items', coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb))
  from (select e.id, e.at, e.source, e.route, e.status, e.code, e.user_id as "userId", u.email, e.ip_hash as "ipHash", e.detail
        from zp_private.error_log e left join auth.users u on u.id = e.user_id
        where e.at > now() - make_interval(hours => least(24 * 45, greatest(1, coalesce(nullif(p->>'hours', '')::int, 72))))
          and (coalesce(p->>'source', '') = '' or e.source = p->>'source')
          and (coalesce(p->>'route', '') = '' or e.route like (p->>'route') || '%')
          and (coalesce(p->>'code', '') = '' or e.code = p->>'code')
          and (coalesce(p->>'userId', '') = '' or e.user_id::text = lower(p->>'userId'))
          and (coalesce(p->>'ipHash', '') = '' or e.ip_hash = p->>'ipHash')
          and (coalesce((p->>'serverOnly')::boolean, false) = false or e.status >= 500)
        order by e.id desc limit 200) x
$$;

-- abuse view: failed / invalid redeems + rate-limit hits grouped per user and per IP hash
create or replace function zp_private.adm_abuse(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with w as (
    select * from zp_private.error_log
    where at > now() - make_interval(hours => least(24 * 45, greatest(1, coalesce(nullif(p->>'hours', '')::int, 24))))
      and (code in ('invalid_code', 'rate_limited', 'replayed_request', 'account_restricted', 'tg_already_used') or status = 429)
      and (coalesce(p->>'code', '') = '' or code = p->>'code')
  )
  select jsonb_build_object('ok', true,
    'byUser', (select coalesce(jsonb_agg(x order by x.n desc), '[]'::jsonb) from (
        select w.user_id as "userId", u.email, count(*) n,
               count(*) filter (where w.code = 'invalid_code') invalid, count(*) filter (where w.status = 429 or w.code = 'rate_limited') limited,
               max(w.at) last, count(distinct w.ip_hash) ips
        from w left join auth.users u on u.id = w.user_id where w.user_id is not null
        group by w.user_id, u.email order by count(*) desc limit 50) x),
    'byIp', (select coalesce(jsonb_agg(x order by x.n desc), '[]'::jsonb) from (
        select ip_hash as "ipHash", count(*) n, count(distinct user_id) users,
               count(*) filter (where code = 'invalid_code') invalid, count(*) filter (where status = 429 or code = 'rate_limited') limited, max(at) last
        from w where ip_hash is not null group by ip_hash order by count(*) desc limit 50) x),
    'sqlFailed', (select count(*) from zp_private.redeem_attempts where not ok
                   and created_at > now() - make_interval(hours => least(48, greatest(1, coalesce(nullif(p->>'hours', '')::int, 24)))))
  )
$$;

-- ---------------------------------------------------------------------------
-- Gateway v2: same checks as 005 + a reason (≥3 chars) is required for every account change
-- ---------------------------------------------------------------------------
create or replace function public.zp_admin_gateway(
  p_token text, p_admin uuid, p_epoch int, p_action text, p_args jsonb default '{}'::jsonb, p_ip text default null
) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare
  adm zp_private.admins;
  res jsonb;
  args jsonb := coalesce(p_args, '{}'::jsonb);
  safe_args jsonb;
  target text;
  auth_action boolean := p_action in ('auth_status', 'pin_set', 'pin_verify');
begin
  safe_args := args - 'pin' - 'oldPin' - 'newPin' - '_verified';
  if length(safe_args::text) > 4000 then safe_args := jsonb_build_object('truncated', true); end if;
  target := coalesce(args->>'id', args->>'userId');

  if not zp_private.check_admin(p_token) or p_admin is null or coalesce(p_action, '') !~ '^[a-z_]{2,40}$' then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || left(coalesce(p_action, '?'), 40), target, false, jsonb_build_object('why', 'gateway'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into adm from zp_private.admins where user_id = p_admin;
  if not found then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || p_action, target, false, jsonb_build_object('why', 'not_admin'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if not auth_action and (adm.pin_hash is null or p_epoch is distinct from adm.session_epoch) then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, 'denied:' || p_action, target, false, jsonb_build_object('why', 'session'), left(p_ip, 64));
    return jsonb_build_object('ok', false, 'error', 'session_expired');
  end if;

  if not exists (select 1 from pg_proc where proname = 'adm_' || p_action and pronamespace = 'zp_private'::regnamespace) then
    return jsonb_build_object('ok', false, 'error', 'unknown_action');
  end if;

  if p_action in ('user_grant', 'user_adjust', 'user_save_patch', 'user_block', 'user_reset_limits', 'user_case_reset')
     and length(btrim(coalesce(args->>'reason', ''))) < 3 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;

  begin
    execute format('select zp_private.%I($1, $2)', 'adm_' || p_action) into res using p_admin, args;
  exception when others then
    res := jsonb_build_object('ok', false, 'error', case when sqlstate = '22023' then sqlerrm else 'server_error' end,
                              'detail', left(sqlerrm, 200));
  end;

  if p_action <> 'auth_status' then
    insert into zp_private.admin_audit_log(admin_id, action, target, ok, detail, ip)
    values (p_admin, p_action, target, coalesce((res->>'ok')::boolean, false),
            safe_args || jsonb_build_object('result', left(coalesce(res->>'error', res->>'mode', ''), 60)), left(p_ip, 64));
  end if;
  return coalesce(res, jsonb_build_object('ok', false, 'error', 'forbidden'));
end $$;
revoke all on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) to service_role;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'zp_private'::regnamespace and proname like 'adm\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- ===========================================================================
-- Live functions with the restriction checks added
-- 007_admin_iap_views.sql — admin panel views over the IAP hardening (006_iap_hardening) data
-- and live anti-cheat switches. Read-only over forged_receipts / ac_events / myket_purchases;
-- anticheat_set only touches reward_config.anticheat keys budget_daily, penalize_forged, enforce_legacy.

create or replace function zp_private.adm_iap(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  with h as (select least(24 * 90, greatest(1, coalesce(nullif(p->>'hours', '')::int, 168))) as hours,
                    nullif(p->>'userId', '') as uid)
  select jsonb_build_object('ok', true,
    'forged', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
        select f.user_id as "userId", u.email, f.sku, f.coins, f.reason, f.applied_at as "appliedAt", f.created_at as at,
               left(f.receipt_hash, 12) as "receiptHash"
        from zp_private.forged_receipts f left join auth.users u on u.id = f.user_id, h
        where f.created_at > now() - make_interval(hours => h.hours) and (h.uid is null or f.user_id::text = lower(h.uid))
        order by f.created_at desc limit 200) x),
    'events', (select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) from (
        select e.id, e.user_id as "userId", u.email, e.kind, e.detail, e.created_at as at
        from zp_private.ac_events e left join auth.users u on u.id = e.user_id, h
        where e.created_at > now() - make_interval(hours => h.hours)
          and (coalesce(p->>'kind', '') = '' or e.kind = p->>'kind')
          and (h.uid is null or e.user_id::text = lower(h.uid))
        order by e.id desc limit 200) x),
    'kinds', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (
        select kind, count(*) n from zp_private.ac_events, h where created_at > now() - make_interval(hours => h.hours) group by kind) k),
    'purchases', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
        select m.user_id as "userId", u.email, m.sku, m.coins, m.order_id as "orderId", m.purchase_time as "purchaseTime", m.verified_at as at
        from public.myket_purchases m left join auth.users u on u.id = m.user_id, h
        where m.verified_at > now() - make_interval(hours => h.hours) and (h.uid is null or m.user_id::text = lower(h.uid))
        order by m.verified_at desc limit 200) x))
$$;

create or replace function zp_private.adm_anticheat_get(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'config', zp_private.cfg('anticheat'),
    'updatedAt', (select updated_at from public.reward_config where key = 'anticheat'))
$$;

create or replace function zp_private.adm_anticheat_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := coalesce(zp_private.cfg('anticheat'), '{}'::jsonb);
begin
  if p ? 'budget_daily' then cur := cur || jsonb_build_object('budget_daily', zp_private.adm_int(p, 'budget_daily', 100, 100000)); end if;
  if p ? 'penalize_forged' then cur := cur || jsonb_build_object('penalize_forged', coalesce((p->>'penalize_forged')::boolean, true)); end if;
  if p ? 'enforce_legacy' then cur := cur || jsonb_build_object('enforce_legacy', coalesce((p->>'enforce_legacy')::boolean, false)); end if;
  update public.reward_config set value = cur, updated_at = now() where key = 'anticheat';
  return jsonb_build_object('ok', true, 'config', cur);
end $$;

-- the switches change every player's economy: a reason is required (gateway v3 = v2 + anticheat_set)
do $$
declare d text;
begin
  select pg_get_functiondef('public.zp_admin_gateway(text,uuid,int,text,jsonb,text)'::regprocedure) into d;
  if position('''anticheat_set''' in d) = 0 then
    d := replace(d, '''user_reset_limits'', ''user_case_reset'')', '''user_reset_limits'', ''user_case_reset'', ''anticheat_set'')');
    if position('''anticheat_set''' in d) = 0 then raise exception 'gateway anchor not found'; end if;
    execute d;
  end if;
end $$;

revoke all on function zp_private.adm_iap(uuid, jsonb), zp_private.adm_anticheat_get(uuid, jsonb), zp_private.adm_anticheat_set(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.zp_admin_gateway(text, uuid, int, text, jsonb, text) to service_role;
