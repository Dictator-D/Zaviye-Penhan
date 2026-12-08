-- «زاویه پنهان» — Supabase schema: profiles, cloud saves, server-side coin grants,
-- and abuse-resistant referrals. Clients never write coins/rewards directly:
-- every reward is created by a SECURITY DEFINER function and claimed once.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  invite_code text not null unique,
  device_id text,
  referred_by uuid references public.profiles(id) on delete set null,
  referral_redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.game_saves (
  user_id uuid primary key references auth.users(id) on delete cascade,
  save_data jsonb not null,
  coins integer not null default 0,
  level integer not null default 1,
  stars_total integer not null default 0,
  solved_count integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.coin_grants (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null check (amount > 0 and amount <= 1000),
  reason text not null,
  ref_key text not null unique,          -- idempotency key: a reward can exist only once
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists coin_grants_user_unclaimed on public.coin_grants(user_id) where claimed_at is null;

create table if not exists public.referrals (
  id bigserial primary key,
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referee_id uuid not null unique references public.profiles(id) on delete cascade,
  referee_device text,
  referrer_rewarded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists referrals_referrer on public.referrals(referrer_id, created_at);

-- One reward of each kind per physical device (hashed ANDROID_ID).
create table if not exists public.device_claims (
  device_id text not null,
  kind text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (device_id, kind)
);

alter table public.profiles enable row level security;
alter table public.game_saves enable row level security;
alter table public.coin_grants enable row level security;
alter table public.referrals enable row level security;
alter table public.device_claims enable row level security;

drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles for select using (auth.uid() = id);

drop policy if exists "own save read" on public.game_saves;
create policy "own save read" on public.game_saves for select using (auth.uid() = user_id);
drop policy if exists "own save insert" on public.game_saves;
create policy "own save insert" on public.game_saves for insert with check (auth.uid() = user_id);
drop policy if exists "own save update" on public.game_saves;
create policy "own save update" on public.game_saves for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own grants read" on public.coin_grants;
create policy "own grants read" on public.coin_grants for select using (auth.uid() = user_id);
-- no insert/update/delete policies: only the functions below write rewards.

drop policy if exists "own referrals read" on public.referrals;
create policy "own referrals read" on public.referrals for select using (auth.uid() = referrer_id or auth.uid() = referee_id);

-- ---------------------------------------------------------------------------
create or replace function public.zp_new_invite_code() returns text
language plpgsql as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  code text;
  i int;
begin
  loop
    code := '';
    for i in 1..6 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.profiles where invite_code = code);
  end loop;
  return code;
end $$;

-- Called right after sign-in. Creates the profile and the one-time 100-coin
-- "save your game" reward (once per account AND once per device).
create or replace function public.zp_ensure_profile(p_device text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  prof public.profiles;
  dev text := nullif(trim(coalesce(p_device, '')), '');
  granted boolean := false;
begin
  if me is null then raise exception 'not_authenticated'; end if;

  select * into prof from profiles where id = me;
  if not found then
    insert into profiles(id, invite_code, device_id)
    values (me, zp_new_invite_code(), dev)
    returning * into prof;
  elsif prof.device_id is null and dev is not null then
    update profiles set device_id = dev where id = me returning * into prof;
  end if;

  if not exists (select 1 from coin_grants where ref_key = 'link:' || me) then
    if dev is null or not exists (select 1 from device_claims where device_id = dev and kind = 'link') then
      insert into coin_grants(user_id, amount, reason, ref_key) values (me, 100, 'account_link', 'link:' || me);
      if dev is not null then
        insert into device_claims(device_id, kind, user_id) values (dev, 'link', me) on conflict do nothing;
      end if;
      granted := true;
    end if;
  end if;

  return json_build_object('invite_code', prof.invite_code, 'link_bonus_created', granted,
                           'referral_redeemed', prof.referral_redeemed_at is not null);
end $$;

-- Redeem a friend's invite code. Anti-abuse rules:
--  * must be signed in; only once per account; account must be < 7 days old
--  * cannot use own code or a code whose owner signed up on the same device
--  * one redemption per device, ever
--  * inviter limits: 5 per 24h and 50 in total
--  * invitee gets 80 coins now; inviter gets 80 only after the invitee solves a case
create or replace function public.zp_redeem_referral(p_code text, p_device text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  mine public.profiles;
  inviter public.profiles;
  dev text := nullif(trim(coalesce(p_device, '')), '');
  code text := upper(trim(coalesce(p_code, '')));
  recent int;
  total int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select * into mine from profiles where id = me for update;
  if not found then return json_build_object('ok', false, 'error', 'no_profile'); end if;
  if mine.referral_redeemed_at is not null then return json_build_object('ok', false, 'error', 'already_redeemed'); end if;
  if mine.created_at < now() - interval '7 days' then return json_build_object('ok', false, 'error', 'too_late'); end if;
  if code !~ '^[A-Z0-9]{6}$' then return json_build_object('ok', false, 'error', 'invalid_code'); end if;

  select * into inviter from profiles where invite_code = code;
  if not found then return json_build_object('ok', false, 'error', 'invalid_code'); end if;
  if inviter.id = me then return json_build_object('ok', false, 'error', 'own_code'); end if;
  if dev is not null and inviter.device_id = dev then return json_build_object('ok', false, 'error', 'same_device'); end if;
  if dev is not null and exists (select 1 from device_claims where device_id = dev and kind = 'referee') then
    return json_build_object('ok', false, 'error', 'device_used');
  end if;

  select count(*) filter (where created_at > now() - interval '24 hours'), count(*)
    into recent, total from referrals where referrer_id = inviter.id;
  if recent >= 5 or total >= 50 then return json_build_object('ok', false, 'error', 'inviter_limit'); end if;

  insert into referrals(referrer_id, referee_id, referee_device) values (inviter.id, me, dev);
  update profiles set referred_by = inviter.id, referral_redeemed_at = now() where id = me;
  insert into coin_grants(user_id, amount, reason, ref_key) values (me, 80, 'referral_invitee', 'ref_in:' || me);
  if dev is not null then
    insert into device_claims(device_id, kind, user_id) values (dev, 'referee', me) on conflict do nothing;
  end if;
  return json_build_object('ok', true, 'reward', 80);
end $$;

-- Pays out every reward that is due (including inviter rewards whose friend has
-- now solved at least one case), marks them claimed and returns the total once.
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
    returning amount, reason
  )
  select coalesce(sum(amount), 0), coalesce(array_agg(reason), '{}') into total, reasons from c;

  select count(*), count(referrer_rewarded_at) into joined, solved from referrals where referrer_id = me;
  select coalesce(sum(amount), 0) into earned from coin_grants
    where user_id = me and reason in ('referral_inviter', 'referral_invitee') and claimed_at is not null;

  return json_build_object('total', total, 'reasons', reasons,
    'friends_joined', joined, 'friends_solved', solved, 'referral_coins', earned);
end $$;

revoke all on function public.zp_new_invite_code() from public, anon, authenticated;
revoke all on function public.zp_ensure_profile(text) from public, anon;
revoke all on function public.zp_redeem_referral(text, text) from public, anon;
revoke all on function public.zp_claim_coin_grants() from public, anon;
grant execute on function public.zp_ensure_profile(text) to authenticated;
grant execute on function public.zp_redeem_referral(text, text) to authenticated;
grant execute on function public.zp_claim_coin_grants() to authenticated;
