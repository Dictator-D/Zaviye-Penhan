-- «زاویه پنهان» — gift codes for clients without the v1.3.0 gift-code card (live since 2026-12-09).
--
-- Why: builds before v1.3.0 (1.2.0, 1.3.0-pre) have no «کد هدیه» card. A player who types a
-- server gift code such as ZP-XXXX-XXXX-XXXX into the old invite-code box calls
-- zp_redeem_referral directly, which only accepted 6-character invite codes and answered
-- `invalid_code` («کد دعوت نامعتبر است.»). Gift codes therefore never worked until the player
-- updated, and the attempt never reached zp_redeem_gift_code.
--
-- Fix (server only, no app update needed):
--   * zp_redeem_referral first normalises the code exactly like gift codes
--     (Persian/Arabic digits → ASCII, upper-case, everything except A-Z0-9 dropped: dashes,
--     spaces, zero-width and RTL marks).
--   * A normalised code of 7..32 characters is a gift code: it is redeemed through
--     zp_redeem_gift_code (same hash lookup, row lock, one use per account, max uses, expiry,
--     SQL rate limit). The answer keeps the old client's shape: {ok:true, reward} on success —
--     the old client then calls zp_claim_coin_grants(), which pays the grant exactly once.
--     Already redeemed by this account → `already_redeemed` (no second payout); wrong / expired
--     / used-up → `invalid_code`; too many tries → `rate_limited`.
--   * Gift codes bypass the invite-only rules (7-day window, one invite per account).
--   * 6-character invite codes behave as before, but separators / Persian digits are now tolerated.

create or replace function public.zp_redeem_referral(p_code text, p_device text default null)
returns json language plpgsql security definer set search_path = public as $$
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
end $$;

revoke all on function public.zp_redeem_referral(text, text) from public, anon;
grant execute on function public.zp_redeem_referral(text, text) to authenticated;
