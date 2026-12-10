-- 012_myket_api_alert.sql — urgent admin alert when the Myket verify API rejects OUR access token (401/403).
-- Purchases keep being credited (fail open, RSA check); this only makes sure the admin notices. Uses the existing
-- 'purchase_failed' kind (severity 3 = immediate e-mail + admin app), throttled to one per 30 min. Needs 010/011.
-- Idempotent. No secrets in this file.
create or replace function public.zp_srv_myket_alert(p_token text, p_detail text default null, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = public, zp_private as $$
begin
  if not zp_private.check_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  perform zp_private.admin_event('purchase_failed', 3,
    'تأیید سروری مایکت کار نمی‌کند (توکن دسترسی رد شد)',
    'خریدها فعلاً فقط با امضای RSA پذیرفته می‌شوند. توکن MYKET_ACCESS_TOKEN را در پنل مایکت بررسی/تازه کن. ' ||
      coalesce(left(p_detail, 60), ''),
    case when p_user is not null and exists (select 1 from auth.users where id = p_user) then p_user end,
    'myket_api_auth', 1800);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.zp_srv_myket_alert(text, text, uuid) from public, anon, authenticated;
grant execute on function public.zp_srv_myket_alert(text, text, uuid) to service_role;
