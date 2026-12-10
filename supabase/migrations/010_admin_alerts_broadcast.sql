-- 010_admin_alerts_broadcast.sql — admin alerts feed (+ optional outbound hook) and admin → players broadcast
-- (docs/security-anti-tamper.md § Notifications). Needs 009. Idempotent. No secrets in this file.

-- ---------------------------------------------------------------------------
-- A) Admin alerts
-- ---------------------------------------------------------------------------
create table if not exists zp_private.admin_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null,             -- purchase | purchase_failed | flag | lock | gift_redeem | signup | error | security
  severity smallint not null default 1,
  title text not null,
  body text,
  user_id uuid,
  ref text,
  read_at timestamptz,
  outbound_at timestamptz,        -- claimed by the outbound hook (Telegram / SMS), null = not sent
  outbound_status text
);
create index if not exists admin_events_at on zp_private.admin_events(id desc);
create index if not exists admin_events_unread on zp_private.admin_events(id) where read_at is null;
revoke all on zp_private.admin_events from public, anon, authenticated;

insert into public.reward_config(key, value) values ('alerts', '{
  "kinds": {"purchase": true, "purchase_failed": true, "flag": true, "lock": true, "gift_redeem": true, "signup": true, "error": true, "security": true},
  "outbound": {"enabled": false, "channel": "telegram", "telegram_chat_id": "", "sms_to": "", "min_severity": 2}
}'::jsonb) on conflict (key) do nothing;

create or replace function zp_private.admin_event(p_kind text, p_sev int, p_title text, p_body text default null,
                                                  p_user uuid default null, p_ref text default null, p_throttle_sec int default 0)
returns void language plpgsql security definer set search_path = public, zp_private as $$
begin
  if not coalesce((zp_private.cfg('alerts')->'kinds'->>p_kind)::boolean, true) then return; end if;
  if p_throttle_sec > 0 and zp_private.rl_hit('ae:' || p_kind || ':' || coalesce(p_ref, ''), p_throttle_sec, 1) then return; end if;
  insert into zp_private.admin_events(kind, severity, title, body, user_id, ref)
  values (p_kind, least(greatest(p_sev, 1), 3), left(p_title, 120), left(p_body, 500), p_user, left(p_ref, 80));
  if random() < 0.01 then delete from zp_private.admin_events where at < now() - interval '120 days'; end if;
exception when others then null; -- alerts never break the event that caused them
end $$;

create or replace function zp_private.who(p_user uuid) returns text
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce((select email from auth.users where id = p_user), left(coalesce(p_user::text, '—'), 8))
$$;

create or replace function zp_private.ae_purchase() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  perform zp_private.admin_event('purchase', 2, 'خرید تأیید شد: ' || zp_fa_digits(new.coins::text) || ' سکه',
    zp_private.who(new.user_id) || ' · ' || new.sku, new.user_id, md5(new.purchase_token));
  return null;
end $$;
drop trigger if exists ae_purchase on public.myket_purchases;
create trigger ae_purchase after insert on public.myket_purchases for each row execute function zp_private.ae_purchase();

create or replace function zp_private.ae_forged() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  perform zp_private.admin_event('purchase_failed', 3, 'خرید نامعتبر رد شد (' || new.reason || ')',
    zp_private.who(new.user_id) || ' · ' || new.sku, new.user_id, new.receipt_hash);
  return null;
end $$;
drop trigger if exists ae_forged on zp_private.forged_receipts;
create trigger ae_forged after insert on zp_private.forged_receipts for each row execute function zp_private.ae_forged();

create or replace function zp_private.ae_flag() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  if new.status = 'open' and (tg_op = 'INSERT' or old.status <> 'open') then
    perform zp_private.admin_event('flag', 3, 'کاربر مشکوک علامت خورد (امتیاز ' || zp_fa_digits(new.score::text) || ')',
      zp_private.who(new.user_id) || ' · ' || coalesce(new.last_kind, ''), new.user_id, new.user_id::text);
  end if;
  return null;
end $$;
drop trigger if exists ae_flag on zp_private.sec_flags;
create trigger ae_flag after insert or update on zp_private.sec_flags for each row execute function zp_private.ae_flag();

create or replace function zp_private.ae_lock() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  if tg_op = 'UPDATE' and old.level = new.level and old.source = new.source and old.until is not distinct from new.until then return null; end if;
  perform zp_private.admin_event('lock', case when new.source = 'admin' then 1 else 3 end,
    case new.level when 'block' then 'مسدودسازی کامل' else 'قفل حساب' end || ' (' ||
    case new.source when 'admin' then 'مدیر' when 'auto' then 'خودکار' else 'دستگاه مشترک' end || ')',
    zp_private.who(new.user_id) || coalesce(' · ' || new.reason, ''), new.user_id, new.user_id::text);
  return null;
end $$;
drop trigger if exists ae_lock on zp_private.account_locks;
create trigger ae_lock after insert or update on zp_private.account_locks for each row execute function zp_private.ae_lock();

create or replace function zp_private.ae_redeem() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  perform zp_private.admin_event('gift_redeem', 1, 'کد هدیه ثبت شد: ' || coalesce((select label from public.gift_codes where id = new.code_id), '#' || new.code_id),
    zp_private.who(new.user_id) || ' · ' || zp_fa_digits(coalesce((select coins from public.gift_codes where id = new.code_id), 0)::text) || ' سکه',
    new.user_id, new.code_id::text);
  return null;
end $$;
drop trigger if exists ae_redeem on public.gift_redemptions;
create trigger ae_redeem after insert on public.gift_redemptions for each row execute function zp_private.ae_redeem();

create or replace function zp_private.ae_signup() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  perform zp_private.admin_event('signup', 1, 'بازیکن تازه وارد شد', zp_private.who(new.id), new.id, new.id::text);
  return null;
end $$;
drop trigger if exists ae_signup on public.profiles;
create trigger ae_signup after insert on public.profiles for each row execute function zp_private.ae_signup();

create or replace function zp_private.ae_error() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  if coalesce(new.status, 0) >= 500 then
    perform zp_private.admin_event('error', 2, 'خطای سرور ' || new.status || ' در ' || coalesce(new.route, '?'),
      coalesce(new.code, '') || coalesce(' · ' || (new.detail->>'err'), ''), new.user_id, coalesce(new.route, '?'), 1800);
  end if;
  return null;
end $$;
drop trigger if exists ae_error on zp_private.error_log;
create trigger ae_error after insert on zp_private.error_log for each row execute function zp_private.ae_error();

-- high-severity automated detections that did not already raise a flag (throttled per user per hour)
create or replace function zp_private.ae_security() returns trigger language plpgsql security definer set search_path = public, zp_private as $$
begin
  if new.severity >= 3 and new.source <> 'admin' and new.kind not in ('auto_locked', 'device_lock_inherited') then
    perform zp_private.admin_event('security', 2, 'رویداد امنیتی: ' || new.kind,
      zp_private.who(new.user_id) || coalesce(' · ' || new.route, ''), new.user_id, coalesce(new.user_id::text, new.ip_hash), 3600);
  end if;
  return null;
end $$;
drop trigger if exists ae_security on zp_private.sec_events;
create trigger ae_security after insert on zp_private.sec_events for each row execute function zp_private.ae_security();

-- admin panel actions
create or replace function zp_private.adm_alerts_list(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true,
    'unread', (select count(*) from zp_private.admin_events where read_at is null),
    'items', (select coalesce(jsonb_agg(x order by x.id desc), '[]'::jsonb) from (
       select e.id, e.at, e.kind, e.severity, e.title, e.body, e.user_id as "userId", e.read_at is not null as read
       from zp_private.admin_events e
       where (coalesce(p->>'kind', '') = '' or e.kind = p->>'kind')
         and (coalesce((p->>'unreadOnly')::boolean, false) = false or e.read_at is null)
         and (coalesce(p->>'beforeId', '') = '' or e.id < (p->>'beforeId')::bigint)
       order by e.id desc limit least(200, greatest(1, coalesce(nullif(p->>'limit', '')::int, 100)))) x))
$$;

create or replace function zp_private.adm_alerts_read(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare n int;
begin
  if coalesce((p->>'all')::boolean, false) then
    update zp_private.admin_events set read_at = now() where read_at is null;
  else
    update zp_private.admin_events set read_at = now() where read_at is null
       and id in (select (v#>>'{}')::bigint from jsonb_array_elements(coalesce(p->'ids', '[]'::jsonb)) v where (v#>>'{}') ~ '^[0-9]{1,18}$');
  end if;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- background poll from the admin phone (Android WorkManager): new unread since a cursor, no PII beyond the title
create or replace function zp_private.adm_alerts_poll(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true,
    'unread', (select count(*) from zp_private.admin_events where read_at is null),
    'maxId', (select coalesce(max(id), 0) from zp_private.admin_events),
    'items', (select coalesce(jsonb_agg(x order by x.id), '[]'::jsonb) from (
       select id, kind, severity, title, body from zp_private.admin_events
       where read_at is null and id > coalesce(nullif(p->>'sinceId', '')::bigint, 0)
       order by id desc limit 10) x))
$$;

create or replace function zp_private.adm_alerts_config_get(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'config', zp_private.cfg('alerts'))
$$;

create or replace function zp_private.adm_alerts_config_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := zp_private.cfg('alerts'); x jsonb := coalesce(p->'patch', '{}'::jsonb); k text;
begin
  for k in select jsonb_object_keys(coalesce(x->'kinds', '{}'::jsonb)) loop
    if k not in ('purchase', 'purchase_failed', 'flag', 'lock', 'gift_redeem', 'signup', 'error', 'security') then
      return jsonb_build_object('ok', false, 'error', 'bad_kind');
    end if;
    cur := jsonb_set(cur, array['kinds', k], to_jsonb(coalesce((x->'kinds'->>k)::boolean, true)), true);
  end loop;
  if x ? 'outbound' then
    if x->'outbound' ? 'enabled' then cur := jsonb_set(cur, '{outbound,enabled}', to_jsonb(coalesce((x->'outbound'->>'enabled')::boolean, false)), true); end if;
    if x->'outbound' ? 'channel' then
      if x->'outbound'->>'channel' not in ('telegram', 'sms') then return jsonb_build_object('ok', false, 'error', 'bad_channel'); end if;
      cur := jsonb_set(cur, '{outbound,channel}', to_jsonb(x->'outbound'->>'channel'), true);
    end if;
    if x->'outbound' ? 'telegram_chat_id' then
      if coalesce(x->'outbound'->>'telegram_chat_id', '') !~ '^(-?[0-9]{1,20}|@[A-Za-z0-9_]{5,32}|)$' then return jsonb_build_object('ok', false, 'error', 'bad_chat_id'); end if;
      cur := jsonb_set(cur, '{outbound,telegram_chat_id}', to_jsonb(x->'outbound'->>'telegram_chat_id'), true);
    end if;
    if x->'outbound' ? 'sms_to' then
      if coalesce(x->'outbound'->>'sms_to', '') !~ '^(09[0-9]{9}|\+989[0-9]{9}|)$' then return jsonb_build_object('ok', false, 'error', 'bad_phone'); end if;
      cur := jsonb_set(cur, '{outbound,sms_to}', to_jsonb(x->'outbound'->>'sms_to'), true);
    end if;
    if x->'outbound' ? 'min_severity' then cur := jsonb_set(cur, '{outbound,min_severity}', to_jsonb(zp_private.adm_int(x->'outbound', 'min_severity', 1, 3)), true); end if;
  end if;
  update public.reward_config set value = cur, updated_at = now() where key = 'alerts';
  return jsonb_build_object('ok', true, 'config', cur);
end $$;

-- Worker cron: claim alerts to send outside (only when the hook is enabled)
create or replace function public.zp_srv_alerts_outbound(p_token text) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare o jsonb := zp_private.cfg('alerts')->'outbound'; res jsonb;
begin
  if not zp_private.check_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if not coalesce((o->>'enabled')::boolean, false) then return jsonb_build_object('ok', true, 'enabled', false, 'items', '[]'::jsonb); end if;
  with c as (
    update zp_private.admin_events set outbound_at = now(), outbound_status = 'claimed'
     where id in (select id from zp_private.admin_events where outbound_at is null and at > now() - interval '1 day'
                    and severity >= coalesce((o->>'min_severity')::int, 2) order by id limit 20)
    returning id, kind, severity, title, body)
  select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]'::jsonb) into res from c;
  return jsonb_build_object('ok', true, 'enabled', true, 'channel', o->>'channel', 'telegramChatId', o->>'telegram_chat_id',
                            'smsTo', o->>'sms_to', 'items', res);
end $$;
create or replace function public.zp_srv_alerts_mark(p_token text, p_ids bigint[], p_status text) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
begin
  if not zp_private.check_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  update zp_private.admin_events set outbound_status = left(p_status, 40) where id = any(p_ids);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.zp_srv_alerts_outbound(text), public.zp_srv_alerts_mark(text, bigint[], text) from public, anon, authenticated;
grant execute on function public.zp_srv_alerts_outbound(text), public.zp_srv_alerts_mark(text, bigint[], text) to service_role;

-- ---------------------------------------------------------------------------
-- B) Admin → players broadcast (inbox + optional coin gift), targets: all / user / build
-- ---------------------------------------------------------------------------
create or replace function zp_private.adm_broadcast(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare
  t text := coalesce(p->>'type', 'message');
  k text := case coalesce(p->>'type', 'message') when 'case' then 'case' when 'coin_pack' then 'event' when 'chest' then 'event'
                  when 'wheel' then 'event' when 'event' then 'event' when 'system' then 'system' else 'message' end;
  target text := coalesce(p->>'target', 'all');
  title text := zp_private.adm_text(p, 'title', 1, 120);
  body text := coalesce(zp_private.adm_text(p, 'body', 0, 1000), '');
  coins int := coalesce(case when coalesce(p->>'coins', '') <> '' then zp_private.adm_int(p, 'coins', 0, 1000) end, 0);
  exp timestamptz := case when coalesce(p->>'expiresHours', '') ~ '^[0-9]{1,5}$' and (p->>'expiresHours')::int > 0
                          then now() + make_interval(hours => (p->>'expiresHours')::int) end;
  payload jsonb := jsonb_build_object('announce', coalesce(p->>'type', 'message'), 'coins', coins)
                   || case when jsonb_typeof(p->'payload') = 'object' then p->'payload' else '{}'::jsonb end;
  batch text := replace(gen_random_uuid()::text, '-', '');
  uid uuid; n int := 0; nid bigint; b text := p->>'build';
begin
  if t not in ('message', 'case', 'coin_pack', 'chest', 'wheel', 'event', 'system') then return jsonb_build_object('ok', false, 'error', 'bad_type'); end if;
  if target = 'all' then
    insert into public.notifications(user_id, kind, title, body, payload, ref_key, expires_at)
    values (null, k, title, body, payload, 'bc:' || batch, exp) returning id into nid;
    if coins > 0 then
      for uid in select id from public.profiles where not zp_private.is_blocked(id) loop
        perform zp_private.grant_chunks(uid, coins, 'admin_gift', batch); n := n + 1;
      end loop;
    end if;
    return jsonb_build_object('ok', true, 'target', 'all', 'notificationId', nid, 'coinUsers', n, 'batch', batch);
  elsif target = 'user' then
    uid := zp_private.adm_uuid(p, 'userId');
    if not exists (select 1 from auth.users where id = uid) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    insert into public.notifications(user_id, kind, title, body, payload, ref_key, expires_at)
    values (uid, k, title, body, payload, 'bc:' || batch || ':' || uid, exp) returning id into nid;
    if coins > 0 then perform zp_private.grant_chunks(uid, coins, 'admin_gift', batch); end if;
    return jsonb_build_object('ok', true, 'target', 'user', 'notificationId', nid, 'users', 1, 'batch', batch);
  elsif target = 'build' then
    if b not in ('acv0', 'acv1', 'nosave') then return jsonb_build_object('ok', false, 'error', 'bad_build'); end if;
    for uid in
      select pr.id from public.profiles pr left join public.game_saves gs on gs.user_id = pr.id
      where case b when 'nosave' then gs.user_id is null
                   when 'acv0' then gs.user_id is not null and coalesce(gs.save_data->>'acv', '0') = '0'
                   else gs.save_data->>'acv' = '1' end
    loop
      insert into public.notifications(user_id, kind, title, body, payload, ref_key, expires_at)
      values (uid, k, title, body, payload, 'bc:' || batch || ':' || uid, exp);
      if coins > 0 and not zp_private.is_blocked(uid) then perform zp_private.grant_chunks(uid, coins, 'admin_gift', batch); end if;
      n := n + 1;
    end loop;
    return jsonb_build_object('ok', true, 'target', 'build', 'build', b, 'users', n, 'batch', batch);
  end if;
  return jsonb_build_object('ok', false, 'error', 'bad_target');
end $$;

-- gateway: reason for broadcast + alerts config; the background alert poll is not written to the audit log
do $$
declare d text;
begin
  select pg_get_functiondef('public.zp_admin_gateway(text,uuid,int,text,jsonb,text)'::regprocedure) into d;
  if position('''broadcast''' in d) = 0 then
    d := replace(d, '''sec_flag_review'')', '''sec_flag_review'', ''broadcast'', ''alerts_config_set'')');
    d := replace(d, 'if p_action <> ''auth_status'' then', 'if p_action not in (''auth_status'', ''alerts_poll'', ''alerts_list'') then');
    if position('''broadcast''' in d) = 0 or position('''alerts_poll''' in d) = 0 then raise exception 'gateway anchor not found'; end if;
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
