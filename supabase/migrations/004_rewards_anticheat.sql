-- «زاویه پنهان» v1.3.0 — gift codes, Telegram channel reward, server coin ledger + anti-cheat.
--
-- Everything here is additive and backward compatible with the v1.2.0 app:
--   * zp_claim_coin_grants() keeps its signature and JSON shape (it now also writes the ledger).
--   * game_saves keeps accepting direct upserts; a BEFORE trigger clamps the coin balance of
--     saves written by v1.3.0+ clients (save_data.acv >= 1) to a server-computed ceiling and
--     only AUDITS legacy (v1.2.0) saves until reward_config.anticheat.enforce_legacy is turned on.
--
-- Objects:
--   public.coin_ledger            server ledger (user, delta, reason, ref_key UNIQUE). Own rows readable.
--   public.gift_codes             gift codes (sha256 hash only), coins, max uses, expiry, active
--   public.gift_redemptions       one redemption per (code, account)
--   public.reward_config          server config (telegram channel reward, anti-cheat constants)
--   public.telegram_links         account <-> telegram user id (both unique)
--   public.channel_rewards        channel reward paid once per account AND once per telegram user
--   public.myket_purchases        verified Myket purchases (purchase token PK, order id unique)
--   public.ad_rewards             rewarded-ad claims (server-side daily caps)
--   zp_private.*                  rate-limit/attempt logs, link codes, anti-cheat state, active days, audit
--
-- Server-only functions (zp_srv_*) are called by the Cloudflare Worker with the anon/publishable key
-- and are guarded by the ADMIN_TOKEN hash stored in zp_private.admin_config (see 002).

create extension if not exists pgcrypto with schema extensions;
create schema if not exists zp_private;
revoke all on schema zp_private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.coin_ledger (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null check (delta <> 0 and delta between -100000 and 100000),
  reason text not null check (char_length(reason) between 1 and 60),
  ref_key text not null unique,            -- idempotency key: every movement exists once
  meta jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),   -- client time for spends, server time otherwise
  created_at timestamptz not null default now()
);
create index if not exists coin_ledger_user on public.coin_ledger(user_id, created_at);

create table if not exists public.gift_codes (
  id bigserial primary key,
  code_hash text not null unique,          -- hex sha256 of the normalised code (A-Z0-9 only)
  label text not null default 'کد هدیه' check (char_length(label) <= 80),
  coins integer not null check (coins between 1 and 1000),
  max_uses integer not null check (max_uses between 1 and 1000000),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.gift_redemptions (
  code_id bigint not null references public.gift_codes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (code_id, user_id)
);

create table if not exists public.reward_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.reward_config(key, value) values
  ('telegram', '{"enabled": false, "channel": "", "bot": "", "reward": 100}'::jsonb),
  ('anticheat', '{"enforce_legacy": false, "per_case": 130, "daily_allowance": 1600,
                  "offline_allowance": 500, "static_codes": 120, "max_cases": 150,
                  "max_cases_per_day": 25, "fresh_base": 2000}'::jsonb),
  ('ads', '{"caps": {"rewarded_shop_coins": 5, "rewarded_double_chest": 1,
                     "rewarded_wheel_bonus_spin": 6, "rewarded_focus_refill": 12},
           "max_coins": {"rewarded_shop_coins": 30, "rewarded_double_chest": 150},
           "daily_total": 24}'::jsonb)
on conflict (key) do nothing;

create table if not exists public.telegram_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tg_user_id bigint not null unique,
  linked_at timestamptz not null default now()
);

create table if not exists public.channel_rewards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tg_user_id bigint not null unique,       -- a telegram user is paid once, whatever account
  channel text not null,
  amount integer not null,
  created_at timestamptz not null default now()
);

create table if not exists public.myket_purchases (
  purchase_token text primary key,
  order_id text unique,
  sku text not null,
  coins integer not null,
  user_id uuid references auth.users(id) on delete set null,
  purchase_time timestamptz,
  verified_at timestamptz not null default now()
);

create table if not exists public.ad_rewards (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  placement text not null,
  nonce text not null unique,
  coins integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ad_rewards_user_day on public.ad_rewards(user_id, day);

create table if not exists zp_private.redeem_attempts (
  id bigserial primary key,
  user_id uuid not null,
  ok boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists redeem_attempts_user on zp_private.redeem_attempts(user_id, created_at);

create table if not exists zp_private.telegram_link_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists telegram_link_codes_user on zp_private.telegram_link_codes(user_id, created_at);

create table if not exists zp_private.ac_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  opening_balance integer not null default 0,
  opening_solved integer not null default 0,
  opening_at timestamptz not null default now(),
  enforced boolean not null default false,
  last_ceiling integer,
  clamp_count integer not null default 0,
  last_clamp_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists zp_private.active_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);

create table if not exists zp_private.ac_events (
  id bigserial primary key,
  user_id uuid,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ac_events_user on zp_private.ac_events(user_id, created_at);

-- RLS: clients may only read their own ledger / links / purchases; nobody writes directly.
alter table public.coin_ledger enable row level security;
alter table public.gift_codes enable row level security;
alter table public.gift_redemptions enable row level security;
alter table public.reward_config enable row level security;
alter table public.telegram_links enable row level security;
alter table public.channel_rewards enable row level security;
alter table public.myket_purchases enable row level security;
alter table public.ad_rewards enable row level security;

revoke all on table public.coin_ledger, public.gift_codes, public.gift_redemptions, public.reward_config,
  public.telegram_links, public.channel_rewards, public.myket_purchases, public.ad_rewards
  from anon, authenticated;
grant select on table public.coin_ledger, public.telegram_links, public.channel_rewards,
  public.myket_purchases to authenticated;

drop policy if exists "own ledger read" on public.coin_ledger;
create policy "own ledger read" on public.coin_ledger for select using (auth.uid() = user_id);
drop policy if exists "own tg link read" on public.telegram_links;
create policy "own tg link read" on public.telegram_links for select using (auth.uid() = user_id);
drop policy if exists "own channel reward read" on public.channel_rewards;
create policy "own channel reward read" on public.channel_rewards for select using (auth.uid() = user_id);
drop policy if exists "own purchases read" on public.myket_purchases;
create policy "own purchases read" on public.myket_purchases for select using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function zp_private.check_admin(p_token text) returns boolean
language plpgsql stable security definer set search_path = public, zp_private as $$
declare expected text;
begin
  select admin_token_sha256 into expected from zp_private.admin_config where id = 1;
  return expected is not null and p_token is not null and length(p_token) >= 16
     and encode(extensions.digest(p_token, 'sha256'), 'hex') = expected;
end $$;

create or replace function zp_private.normalise_code(p_code text) returns text
language sql immutable as $$
  select regexp_replace(upper(translate(coalesce(p_code, ''),
    '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789')), '[^A-Z0-9]', '', 'g')
$$;

create or replace function zp_private.cfg(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.reward_config where key = p_key), '{}'::jsonb)
$$;

create or replace function zp_private.tehran_day(p_at timestamptz default now()) returns date
language sql stable as $$ select (p_at at time zone 'Asia/Tehran')::date $$;

-- ---------------------------------------------------------------------------
-- Ledger: claimed coin_grants are recorded (same JSON as v1.2.0)
-- ---------------------------------------------------------------------------
create or replace function public.zp_claim_coin_grants()
returns json language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r record;
  total int := 0;
  reasons text[] := '{}';
  joined int; solved int; earned int;
begin
  if me is null then raise exception 'not_authenticated'; end if;

  for r in
    select rf.id, rf.referee_id from referrals rf
    join game_saves gs on gs.user_id = rf.referee_id
    where rf.referrer_id = me and rf.referrer_rewarded_at is null and gs.solved_count >= 1
    for update of rf
  loop
    update referrals set referrer_rewarded_at = now() where id = r.id;
    insert into coin_grants(user_id, amount, reason, ref_key)
    values (me, 80, 'referral_inviter', 'ref_out:' || r.referee_id) on conflict (ref_key) do nothing;
  end loop;

  with c as (
    update coin_grants set claimed_at = now()
    where user_id = me and claimed_at is null
    returning id, amount, reason
  ), l as (
    insert into coin_ledger(user_id, delta, reason, ref_key, meta)
    select me, c.amount, 'grant:' || c.reason, 'grant:' || c.id, jsonb_build_object('grant_id', c.id)
    from c
    on conflict (ref_key) do nothing
    returning 1
  )
  select coalesce(sum(amount), 0), coalesce(array_agg(reason), '{}') into total, reasons from c;

  select count(*), count(referrer_rewarded_at) into joined, solved from referrals where referrer_id = me;
  select coalesce(sum(amount), 0) into earned from coin_grants
    where user_id = me and reason in ('referral_inviter', 'referral_invitee') and claimed_at is not null;

  return json_build_object('total', total, 'reasons', reasons,
    'friends_joined', joined, 'friends_solved', solved, 'referral_coins', earned);
end $$;

-- ---------------------------------------------------------------------------
-- A. Gift codes
-- ---------------------------------------------------------------------------
-- Generic answers only: a wrong / expired / used-up / inactive code all return 'invalid_code'.
create or replace function public.zp_redeem_gift_code(p_code text)
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  norm text := zp_private.normalise_code(p_code);
  gc public.gift_codes;
  fails_hour int;
  tries_day int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;

  -- serialise this user's attempts so the rate limit cannot be raced
  perform pg_advisory_xact_lock(hashtextextended('zp_redeem:' || me::text, 0));
  delete from zp_private.redeem_attempts where user_id = me and created_at < now() - interval '2 days';
  select count(*) filter (where not ok and created_at > now() - interval '1 hour'),
         count(*) filter (where created_at > now() - interval '24 hours')
    into fails_hour, tries_day from zp_private.redeem_attempts where user_id = me;
  if fails_hour >= 8 or tries_day >= 40 then
    return json_build_object('ok', false, 'error', 'rate_limited');
  end if;

  if length(norm) < 6 or length(norm) > 32 then
    insert into zp_private.redeem_attempts(user_id, ok) values (me, false);
    return json_build_object('ok', false, 'error', 'invalid_code');
  end if;

  select * into gc from gift_codes
   where code_hash = encode(extensions.digest(norm, 'sha256'), 'hex') for update;

  -- idempotent retry: this account already redeemed this code
  if found and exists (select 1 from gift_redemptions where code_id = gc.id and user_id = me) then
    return json_build_object('ok', true, 'reward', gc.coins, 'duplicate', true, 'label', gc.label);
  end if;

  if not found or not gc.active or (gc.expires_at is not null and gc.expires_at <= now())
     or gc.uses >= gc.max_uses then
    insert into zp_private.redeem_attempts(user_id, ok) values (me, false);
    return json_build_object('ok', false, 'error', 'invalid_code');
  end if;

  insert into gift_redemptions(code_id, user_id) values (gc.id, me);
  update gift_codes set uses = uses + 1 where id = gc.id;
  insert into coin_grants(user_id, amount, reason, ref_key)
  values (me, gc.coins, 'gift_code', 'gift:' || gc.id || ':' || me)
  on conflict (ref_key) do nothing;
  insert into zp_private.redeem_attempts(user_id, ok) values (me, true);
  return json_build_object('ok', true, 'reward', gc.coins, 'duplicate', false, 'label', gc.label);
end $$;

-- Admin: create a gift code (plain code is never stored). Returns the normalised code.
create or replace function zp_private.create_gift_code(
  p_code text, p_coins int, p_max_uses int, p_expires_at timestamptz default null,
  p_label text default 'کد هدیه', p_note text default null
) returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  norm text := zp_private.normalise_code(p_code);
  new_id bigint;
begin
  if length(norm) < 8 or length(norm) > 32 then raise exception 'code must have 8..32 letters/digits'; end if;
  if norm ~ '^[A-Z0-9]{6}$' then raise exception '6-char codes are reserved for invite codes'; end if;
  insert into gift_codes(code_hash, label, coins, max_uses, expires_at, note)
  values (encode(extensions.digest(norm, 'sha256'), 'hex'), coalesce(p_label, 'کد هدیه'), p_coins, p_max_uses, p_expires_at, p_note)
  returning id into new_id;
  return json_build_object('ok', true, 'id', new_id, 'code', norm);
end $$;

create or replace function public.zp_admin_create_gift_code(
  p_token text, p_code text, p_coins int, p_max_uses int,
  p_expires_at timestamptz default null, p_label text default 'کد هدیه', p_note text default null
) returns json language plpgsql security definer set search_path = public, zp_private as $$
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  return zp_private.create_gift_code(p_code, p_coins, p_max_uses, p_expires_at, p_label, p_note);
exception when unique_violation then
  return json_build_object('ok', false, 'error', 'code_exists');
when others then
  return json_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ---------------------------------------------------------------------------
-- B. Telegram channel reward
-- ---------------------------------------------------------------------------
-- Client-safe config (anon OK). Channel / bot are only revealed while enabled.
create or replace function public.zp_reward_config()
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
declare t jsonb := zp_private.cfg('telegram');
  on_ boolean;
begin
  on_ := coalesce((t->>'enabled')::boolean, false) and coalesce(t->>'channel', '') <> '' and coalesce(t->>'bot', '') <> '';
  return json_build_object(
    'giftCodes', true,
    'telegram', case when on_ then json_build_object('enabled', true, 'channel', t->>'channel',
                 'bot', t->>'bot', 'reward', coalesce((t->>'reward')::int, 100))
                 else json_build_object('enabled', false) end);
end $$;

-- Player status: linked? already rewarded?
create or replace function public.zp_telegram_status()
returns json language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  return json_build_object('ok', true,
    'linked', exists (select 1 from telegram_links where user_id = me),
    'tg_user_id', (select tg_user_id from telegram_links where user_id = me),
    'rewarded', exists (select 1 from channel_rewards where user_id = me));
end $$;

-- One-time link code for t.me/<bot>?start=<code> (20 min, max 6 per hour per account).
create or replace function public.zp_telegram_link_start()
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  t jsonb := zp_private.cfg('telegram');
  code text;
  recent int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if not coalesce((t->>'enabled')::boolean, false) then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if exists (select 1 from channel_rewards where user_id = me) then
    return json_build_object('ok', false, 'error', 'already_claimed');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_tglink:' || me::text, 0));
  select count(*) into recent from zp_private.telegram_link_codes
   where user_id = me and created_at > now() - interval '1 hour';
  if recent >= 6 then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  delete from zp_private.telegram_link_codes where expires_at < now() - interval '1 day';
  code := 'zp' || encode(extensions.gen_random_bytes(12), 'hex');
  insert into zp_private.telegram_link_codes(code_hash, user_id, expires_at)
  values (encode(extensions.digest(code, 'sha256'), 'hex'), me, now() + interval '20 minutes');
  return json_build_object('ok', true, 'code', code, 'bot', t->>'bot', 'channel', t->>'channel',
                           'expires_in', 1200);
end $$;

-- Worker (bot webhook): the telegram user who sent /start <code> is linked to the code's account.
create or replace function public.zp_srv_telegram_link(p_token text, p_code text, p_tg_user_id bigint)
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  c zp_private.telegram_link_codes;
  other uuid;
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  if p_tg_user_id is null or p_tg_user_id <= 0 then return json_build_object('ok', false, 'error', 'bad_tg_user'); end if;
  select * into c from zp_private.telegram_link_codes
   where code_hash = encode(extensions.digest(coalesce(p_code, ''), 'sha256'), 'hex') for update;
  if not found or c.used_at is not null or c.expires_at < now() then
    return json_build_object('ok', false, 'error', 'invalid_code');
  end if;
  select user_id into other from telegram_links where tg_user_id = p_tg_user_id;
  if other is not null and other <> c.user_id then
    -- this telegram account belongs to another game account; it may move only if never rewarded
    if exists (select 1 from channel_rewards where tg_user_id = p_tg_user_id) then
      return json_build_object('ok', false, 'error', 'tg_already_used');
    end if;
    delete from telegram_links where user_id = other;
  end if;
  update zp_private.telegram_link_codes set used_at = now() where code_hash = c.code_hash;
  if exists (select 1 from channel_rewards where user_id = c.user_id) then
    return json_build_object('ok', false, 'error', 'already_claimed');
  end if;
  insert into telegram_links(user_id, tg_user_id) values (c.user_id, p_tg_user_id)
  on conflict (user_id) do update set tg_user_id = excluded.tg_user_id, linked_at = now();
  return json_build_object('ok', true, 'user_id', c.user_id);
end $$;

-- Worker: linked telegram id of an account (after the Worker verified the player's JWT).
create or replace function public.zp_srv_telegram_lookup(p_token text, p_user uuid)
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  return json_build_object('ok', true,
    'tg_user_id', (select tg_user_id from telegram_links where user_id = p_user),
    'rewarded', exists (select 1 from channel_rewards where user_id = p_user),
    'config', zp_private.cfg('telegram'));
end $$;

-- Worker: membership verified with getChatMember -> pay once per account AND per telegram user.
create or replace function public.zp_srv_channel_grant(p_token text, p_user uuid, p_tg_user_id bigint)
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  t jsonb := zp_private.cfg('telegram');
  amt int := least(1000, greatest(1, coalesce((t->>'reward')::int, 100)));
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  if not coalesce((t->>'enabled')::boolean, false) then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if not exists (select 1 from telegram_links where user_id = p_user and tg_user_id = p_tg_user_id) then
    return json_build_object('ok', false, 'error', 'not_linked');
  end if;
  if exists (select 1 from channel_rewards where user_id = p_user) then
    return json_build_object('ok', true, 'duplicate', true, 'reward', 0);
  end if;
  begin
    insert into channel_rewards(user_id, tg_user_id, channel, amount) values (p_user, p_tg_user_id, t->>'channel', amt);
  exception when unique_violation then
    return json_build_object('ok', false, 'error', 'tg_already_used');
  end;
  insert into coin_grants(user_id, amount, reason, ref_key)
  values (p_user, amt, 'telegram_channel', 'tg_channel:' || p_user) on conflict (ref_key) do nothing;
  return json_build_object('ok', true, 'duplicate', false, 'reward', amt);
end $$;

create or replace function public.zp_srv_set_telegram_config(p_token text, p_patch jsonb)
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := zp_private.cfg('telegram'); nxt jsonb;
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  nxt := cur || (coalesce(p_patch, '{}'::jsonb) - array(select k from jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) k
                  where k not in ('enabled', 'channel', 'bot', 'reward')));
  if (nxt->>'reward')::int not between 1 and 1000 then return json_build_object('ok', false, 'error', 'reward 1..1000'); end if;
  insert into reward_config(key, value, updated_at) values ('telegram', nxt, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return json_build_object('ok', true, 'telegram', nxt);
end $$;

-- ---------------------------------------------------------------------------
-- C. Myket purchases (signature verified by the Worker before this is called)
-- ---------------------------------------------------------------------------
create or replace function public.zp_srv_record_purchase(
  p_token text, p_user uuid, p_purchase_token text, p_order_id text, p_sku text, p_purchase_time timestamptz
) returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  v_coins int := case p_sku when 'coins_500' then 500 when 'coins_1500' then 1500
                          when 'coins_4000' then 4000 when 'coins_10000' then 10000 end;
  existing public.myket_purchases;
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  if v_coins is null then return json_build_object('ok', false, 'error', 'unknown_sku'); end if;
  if coalesce(p_purchase_token, '') = '' or length(p_purchase_token) > 500 then
    return json_build_object('ok', false, 'error', 'bad_token');
  end if;
  if p_user is null then return json_build_object('ok', false, 'error', 'no_user'); end if;

  select * into existing from myket_purchases where purchase_token = p_purchase_token for update;
  if found then
    if existing.user_id = p_user then
      return json_build_object('ok', true, 'duplicate', true, 'coins', existing.coins);
    end if;
    return json_build_object('ok', false, 'error', 'token_used');
  end if;
  begin
    insert into myket_purchases(purchase_token, order_id, sku, coins, user_id, purchase_time)
    values (p_purchase_token, nullif(p_order_id, ''), p_sku, v_coins, p_user, p_purchase_time);
  exception when unique_violation then
    return json_build_object('ok', false, 'error', 'order_used');
  end;
  insert into coin_ledger(user_id, delta, reason, ref_key, meta)
  values (p_user, v_coins, 'myket:' || p_sku, 'myket:' || md5(p_purchase_token),
          jsonb_build_object('order_id', p_order_id))
  on conflict (ref_key) do nothing;
  return json_build_object('ok', true, 'duplicate', false, 'coins', v_coins);
end $$;

-- ---------------------------------------------------------------------------
-- C. Rewarded ads: server-side daily caps for signed-in players (idempotent by nonce)
-- ---------------------------------------------------------------------------
create or replace function public.zp_ad_quota()
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); a jsonb := zp_private.cfg('ads'); d date := zp_private.tehran_day();
  res jsonb := '{}'::jsonb; k text; used int; total int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  for k in select jsonb_object_keys(a->'caps') loop
    select count(*) into used from ad_rewards where user_id = me and day = d and placement = k;
    res := res || jsonb_build_object(k, greatest(0, (a->'caps'->>k)::int - used));
  end loop;
  select count(*) into total from ad_rewards where user_id = me and day = d;
  return json_build_object('ok', true, 'remaining', res,
    'total_remaining', greatest(0, coalesce((a->>'daily_total')::int, 24) - total));
end $$;

create or replace function public.zp_ad_reward(p_placement text, p_nonce text, p_coins int default 0)
returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  a jsonb := zp_private.cfg('ads');
  d date := zp_private.tehran_day();
  cap int := (a->'caps'->>p_placement)::int;
  max_coins int := coalesce((a->'max_coins'->>p_placement)::int, 0);
  used int; total int;
  prev public.ad_rewards;
  amt int := least(greatest(coalesce(p_coins, 0), 0), max_coins);
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if cap is null then return json_build_object('ok', false, 'error', 'bad_placement'); end if;
  if coalesce(p_nonce, '') !~ '^[A-Za-z0-9_-]{8,64}$' then return json_build_object('ok', false, 'error', 'bad_nonce'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_ads:' || me::text, 0));
  select * into prev from ad_rewards where nonce = p_nonce;
  if found then
    return json_build_object('ok', prev.user_id = me, 'allowed', prev.user_id = me, 'duplicate', true);
  end if;
  select count(*) filter (where placement = p_placement), count(*) into used, total
    from ad_rewards where user_id = me and day = d;
  if used >= cap or total >= coalesce((a->>'daily_total')::int, 24) then
    insert into zp_private.ac_events(user_id, kind, detail)
    values (me, 'ad_cap', jsonb_build_object('placement', p_placement, 'used', used, 'total', total));
    return json_build_object('ok', true, 'allowed', false, 'remaining', 0);
  end if;
  insert into ad_rewards(user_id, day, placement, nonce, coins) values (me, d, p_placement, p_nonce, amt);
  if amt > 0 then
    insert into coin_ledger(user_id, delta, reason, ref_key) values (me, amt, 'ad:' || p_placement, 'ad:' || p_nonce)
    on conflict (ref_key) do nothing;
  end if;
  return json_build_object('ok', true, 'allowed', true, 'remaining', cap - used - 1);
end $$;

-- ---------------------------------------------------------------------------
-- C. Local spends reported by v1.3.0 clients (idempotent by client spend id)
-- ---------------------------------------------------------------------------
create or replace function public.zp_record_spends(p_items jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  it jsonb;
  n int := 0;
  amt int;
  sid text;
  at_ timestamptz;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    return json_build_object('ok', false, 'error', 'bad_items');
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    sid := it->>'id';
    amt := case when (it->>'amount') ~ '^[0-9]{1,6}$' then (it->>'amount')::int else 0 end;
    continue when sid is null or sid !~ '^[A-Za-z0-9_-]{8,64}$' or amt < 1 or amt > 20000;
    at_ := case when (it->>'at') ~ '^[0-9]{12,14}$' then to_timestamp((it->>'at')::bigint / 1000.0) else now() end;
    if at_ > now() + interval '5 minutes' then at_ := now(); end if;
    insert into coin_ledger(user_id, delta, reason, ref_key, occurred_at)
    values (me, -amt, 'spend:' || left(regexp_replace(coalesce(it->>'reason', 'other'), '[^a-z0-9_:-]', '', 'g'), 40),
            'spend:' || me || ':' || sid, at_)
    on conflict (ref_key) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return json_build_object('ok', true, 'recorded', n);
end $$;

-- ---------------------------------------------------------------------------
-- C. Coin ceiling + game_saves guard
-- ---------------------------------------------------------------------------
-- ceiling = opening balance
--         + server-verified credits since opening (claimed grants, Myket purchases)
--         + gameplay allowance since opening (per newly solved case + per active day + static codes)
--         - recorded spends since opening (spends that cannot pay coins back; wheel spins excluded)
--         + offline allowance
create or replace function zp_private.coin_ceiling(p_user uuid, p_solved int)
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
declare
  st zp_private.ac_state;
  c jsonb := zp_private.cfg('anticheat');
  credits int; spends int; days int; gained int; ceiling bigint;
begin
  select * into st from zp_private.ac_state where user_id = p_user;
  if not found then return null; end if;
  select coalesce(sum(delta) filter (where delta > 0 and reason not like 'ad:%'), 0),
         coalesce(-sum(delta) filter (where delta < 0 and reason not like 'spend:wheel%'
                                      and reason <> 'spend:gear:wheel-ticket-1'
                                      and occurred_at > st.opening_at), 0)
    into credits, spends
    from coin_ledger where user_id = p_user and created_at > st.opening_at;
  select count(*) into days from zp_private.active_days
   where user_id = p_user and day >= zp_private.tehran_day(st.opening_at);
  days := greatest(days, 1);
  gained := greatest(0, least(coalesce(p_solved, 0), (c->>'max_cases')::int) - st.opening_solved);
  gained := least(gained, days * (c->>'max_cases_per_day')::int);
  ceiling := st.opening_balance::bigint + credits + gained * (c->>'per_case')::int
           + days * (c->>'daily_allowance')::int + (c->>'static_codes')::int
           - spends + (c->>'offline_allowance')::int;
  return json_build_object('ceiling', greatest(0, least(ceiling, 2000000000)), 'credits', credits,
    'spends', spends, 'days', days, 'gained_cases', gained, 'opening', st.opening_balance,
    'enforced', st.enforced);
end $$;

create or replace function zp_private.game_saves_guard() returns trigger
language plpgsql security definer set search_path = public, zp_private as $$
declare
  st zp_private.ac_state;
  c jsonb := zp_private.cfg('anticheat');
  acv int := case when (new.save_data->>'acv') ~ '^[0-9]{1,3}$' then (new.save_data->>'acv')::int else 0 end;
  enforce boolean;
  claimed int;
  fresh_cap bigint;
  info json;
  ceil_ int;
  incoming int;
begin
  -- never negative; the column and the JSON agree
  incoming := greatest(0, coalesce(case when (new.save_data->>'coins') ~ '^-?[0-9]{1,10}$'
                                    then least((new.save_data->>'coins')::bigint, 2000000000)::int end, new.coins, 0));
  new.coins := greatest(0, least(coalesce(new.coins, incoming), 2000000000));
  incoming := greatest(incoming, new.coins);

  insert into zp_private.active_days(user_id, day) values (new.user_id, zp_private.tehran_day())
  on conflict do nothing;

  enforce := acv >= 1 or coalesce((c->>'enforce_legacy')::boolean, false);

  select * into st from zp_private.ac_state where user_id = new.user_id for update;
  if not found then
    if tg_op = 'UPDATE' then
      -- existing (legacy) player: grandfather the last stored balance
      insert into zp_private.ac_state(user_id, opening_balance, opening_solved, enforced)
      values (new.user_id, greatest(0, old.coins), greatest(0, old.solved_count), enforce)
      returning * into st;
    else
      -- first ever cloud save: trust a generous fresh-player bound only
      -- server-verified credits already recorded (claimed grants, verified Myket purchases)
      select coalesce(sum(delta), 0) into claimed from coin_ledger
       where user_id = new.user_id and delta > 0 and reason not like 'ad:%';
      fresh_cap := (c->>'fresh_base')::int + claimed
                 + least(greatest(new.solved_count, 0), (c->>'max_cases')::int) * ((c->>'per_case')::int + 300);
      insert into zp_private.ac_state(user_id, opening_balance, opening_solved, enforced)
      values (new.user_id, least(incoming, fresh_cap)::int,
              least(greatest(new.solved_count, 0), (c->>'max_cases')::int), enforce)
      returning * into st;
      if incoming > fresh_cap then
        insert into zp_private.ac_events(user_id, kind, detail)
        values (new.user_id, 'fresh_over_cap', jsonb_build_object('incoming', incoming, 'cap', fresh_cap));
      end if;
    end if;
  elsif enforce and not st.enforced then
    -- first save from a v1.3.0+ client: re-baseline on the last legacy balance (legacy purchases are local)
    update zp_private.ac_state
       set opening_balance = greatest(st.opening_balance, case when tg_op = 'UPDATE' then old.coins else 0 end),
           opening_solved = case when tg_op = 'UPDATE' then greatest(0, old.solved_count) else st.opening_solved end,
           opening_at = now(), enforced = true, updated_at = now()
     where user_id = new.user_id returning * into st;
  end if;

  info := zp_private.coin_ceiling(new.user_id, new.solved_count);
  ceil_ := (info->>'ceiling')::int;
  update zp_private.ac_state set last_ceiling = ceil_, updated_at = now() where user_id = new.user_id;

  if incoming > ceil_ then
    if enforce then
      new.coins := ceil_;
      new.save_data := jsonb_set(new.save_data, '{coins}', to_jsonb(ceil_), true);
      update zp_private.ac_state set clamp_count = clamp_count + 1, last_clamp_at = now() where user_id = new.user_id;
      insert into zp_private.ac_events(user_id, kind, detail)
      values (new.user_id, 'clamped', jsonb_build_object('incoming', incoming, 'ceiling', ceil_, 'info', info));
    else
      insert into zp_private.ac_events(user_id, kind, detail)
      values (new.user_id, 'legacy_over_ceiling', jsonb_build_object('incoming', incoming, 'ceiling', ceil_, 'info', info));
    end if;
  elsif (new.save_data->>'coins') is distinct from new.coins::text then
    new.save_data := jsonb_set(new.save_data, '{coins}', to_jsonb(new.coins), true);
  end if;
  return new;
end $$;

drop trigger if exists game_saves_guard on public.game_saves;
create trigger game_saves_guard before insert or update on public.game_saves
  for each row execute function zp_private.game_saves_guard();

-- Read-only diagnostics for the player (used by the app after a sync, and by support).
create or replace function public.zp_coin_status()
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); s int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select solved_count into s from game_saves where user_id = me;
  return json_build_object('ok', true,
    'ledger_balance', (select coalesce(sum(delta), 0) from coin_ledger where user_id = me),
    'ceiling', (zp_private.coin_ceiling(me, coalesce(s, 0)))->'ceiling',
    'save_coins', (select coins from game_saves where user_id = me));
end $$;

-- ---------------------------------------------------------------------------
-- Notification titles for the new grant reasons
-- ---------------------------------------------------------------------------
create or replace function public.zp_notify_coin_grant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(user_id, kind, title, body, payload, ref_key)
  values (
    new.user_id,
    'coin',
    case new.reason
      when 'account_link' then 'هدیه ذخیره بازی'
      when 'referral_invitee' then 'هدیه کد دعوت'
      when 'referral_inviter' then 'پاداش دعوت دوست'
      when 'admin_gift' then 'هدیه ویژه'
      when 'gift_code' then 'کد هدیه ثبت شد'
      when 'telegram_channel' then 'جایزه عضویت در کانال'
      else 'سکه هدیه'
    end,
    zp_fa_digits(new.amount::text) || ' سکه به حساب تو اضافه شد.',
    jsonb_build_object('amount', new.amount, 'reason', new.reason, 'grant_id', new.id),
    'grant:' || new.id
  )
  on conflict (ref_key) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Backfill (idempotent): ledger rows for grants already claimed, baseline for existing saves
-- ---------------------------------------------------------------------------
insert into public.coin_ledger(user_id, delta, reason, ref_key, meta, occurred_at, created_at)
select user_id, amount, 'grant:' || reason, 'grant:' || id, jsonb_build_object('grant_id', id, 'backfill', true),
       claimed_at, claimed_at
from public.coin_grants where claimed_at is not null
on conflict (ref_key) do nothing;

insert into zp_private.ac_state(user_id, opening_balance, opening_solved, enforced)
select user_id, greatest(0, coins), greatest(0, solved_count), false from public.game_saves
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema zp_private from public, anon, authenticated;
revoke all on function public.zp_redeem_gift_code(text) from public, anon;
revoke all on function public.zp_reward_config() from public;
revoke all on function public.zp_telegram_status() from public, anon;
revoke all on function public.zp_telegram_link_start() from public, anon;
revoke all on function public.zp_ad_quota() from public, anon;
revoke all on function public.zp_ad_reward(text, text, int) from public, anon;
revoke all on function public.zp_record_spends(jsonb) from public, anon;
revoke all on function public.zp_coin_status() from public, anon;
revoke all on function public.zp_admin_create_gift_code(text, text, int, int, timestamptz, text, text) from public;
revoke all on function public.zp_srv_telegram_link(text, text, bigint) from public;
revoke all on function public.zp_srv_telegram_lookup(text, uuid) from public;
revoke all on function public.zp_srv_channel_grant(text, uuid, bigint) from public;
revoke all on function public.zp_srv_set_telegram_config(text, jsonb) from public;
revoke all on function public.zp_srv_record_purchase(text, uuid, text, text, text, timestamptz) from public;

grant execute on function public.zp_reward_config() to anon, authenticated;
grant execute on function public.zp_redeem_gift_code(text) to authenticated;
grant execute on function public.zp_telegram_status() to authenticated;
grant execute on function public.zp_telegram_link_start() to authenticated;
grant execute on function public.zp_ad_quota() to authenticated;
grant execute on function public.zp_ad_reward(text, text, int) to authenticated;
grant execute on function public.zp_record_spends(jsonb) to authenticated;
grant execute on function public.zp_coin_status() to authenticated;
-- server functions: anon may call them only because the Worker uses the public key; the token check guards them.
grant execute on function public.zp_admin_create_gift_code(text, text, int, int, timestamptz, text, text) to anon, authenticated;
grant execute on function public.zp_srv_telegram_link(text, text, bigint) to anon, authenticated;
grant execute on function public.zp_srv_telegram_lookup(text, uuid) to anon, authenticated;
grant execute on function public.zp_srv_channel_grant(text, uuid, bigint) to anon, authenticated;
grant execute on function public.zp_srv_set_telegram_config(text, jsonb) to anon, authenticated;
grant execute on function public.zp_srv_record_purchase(text, uuid, text, text, text, timestamptz) to anon, authenticated;
