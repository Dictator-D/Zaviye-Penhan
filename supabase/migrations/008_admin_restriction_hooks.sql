-- 008_admin_restriction_hooks.sql — LIVE definitions (2026-12-09, after 005 gift bridge) with the
-- account-restriction check (zp_private.is_blocked) added. The save guard hook lives in 006_iap_hardening.

CREATE OR REPLACE FUNCTION public.zp_ad_reward(p_placement text, p_nonce text, p_coins integer DEFAULT 0)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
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
  if zp_private.is_blocked(me) then return json_build_object('ok', true, 'allowed', false, 'remaining', 0); end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.zp_claim_coin_grants()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  r record;
  total int := 0;
  reasons text[] := '{}';
  joined int; solved int; earned int;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if zp_private.is_blocked(me) then
    select count(*), count(referrer_rewarded_at) into joined, solved from referrals where referrer_id = me;
    select coalesce(sum(amount), 0) into earned from coin_grants
      where user_id = me and reason in ('referral_inviter', 'referral_invitee') and claimed_at is not null;
    return json_build_object('total', 0, 'reasons', '{}'::text[], 'friends_joined', joined,
      'friends_solved', solved, 'referral_coins', earned, 'restricted', true);
  end if;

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
end $function$
;

CREATE OR REPLACE FUNCTION public.zp_redeem_gift_code(p_code text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
declare
  me uuid := auth.uid();
  norm text := zp_private.normalise_code(p_code);
  gc public.gift_codes;
  fails_hour int;
  tries_day int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.is_blocked(me) then return json_build_object('ok', false, 'error', 'account_restricted'); end if;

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
end $function$
;

CREATE OR REPLACE FUNCTION public.zp_redeem_referral(p_code text, p_device text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  mine public.profiles;
  inviter public.profiles;
  dev text := nullif(trim(coalesce(p_device, '')), '');
  norm text := zp_private.normalise_code(p_code);
  code text;
  gift json;
  recent int;
  total int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.is_blocked(me) then return json_build_object('ok', false, 'error', 'account_restricted'); end if;

  -- Gift codes typed into the invite box of pre-1.3.0 clients.
  if length(norm) between 7 and 32 then
    gift := public.zp_redeem_gift_code(p_code);
    if coalesce((gift->>'ok')::boolean, false) then
      if coalesce((gift->>'duplicate')::boolean, false) then
        return json_build_object('ok', false, 'error', 'already_redeemed', 'gift', true);
      end if;
      return json_build_object('ok', true, 'reward', (gift->>'reward')::int, 'gift', true, 'label', gift->>'label');
    end if;
    return json_build_object('ok', false, 'error', coalesce(gift->>'error', 'invalid_code'), 'gift', true);
  end if;

  code := norm;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.zp_srv_channel_grant(p_token text, p_user uuid, p_tg_user_id bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
declare
  t jsonb := zp_private.cfg('telegram');
  amt int := least(1000, greatest(1, coalesce((t->>'reward')::int, 100)));
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  if not coalesce((t->>'enabled')::boolean, false) then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if zp_private.is_blocked(p_user) then return json_build_object('ok', false, 'error', 'account_restricted'); end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION public.zp_telegram_link_start()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
declare
  me uuid := auth.uid();
  t jsonb := zp_private.cfg('telegram');
  code text;
  recent int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.is_blocked(me) then return json_build_object('ok', false, 'error', 'account_restricted'); end if;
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
end $function$
;
