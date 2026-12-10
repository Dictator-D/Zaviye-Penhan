-- 011_admin_email_alerts.sql — admin alerts by EMAIL (Resend free tier, from the Worker cron), replaces the SMS /
-- Telegram outbound hook of 010. Batching: one digest at most every `digest_minutes` (default 15); an immediate mail
-- only for urgent kinds (non-admin locks, failed / forged purchases, flags) and at most one every `immediate_gap_minutes`;
-- hard daily cap `max_per_day` (Resend free = 100/day). Idempotent. No secrets here (key = Worker secret RESEND_API_KEY).

update public.reward_config
   set value = (value - 'outbound') || jsonb_build_object('email', coalesce(value->'email', jsonb_build_object(
         'enabled', true, 'to', 'hh09981960321@gmail.com', 'min_severity', 1, 'digest_minutes', 15,
         'immediate_kinds', jsonb_build_array('lock', 'purchase_failed', 'flag'), 'immediate_min_severity', 3,
         'immediate_gap_minutes', 5, 'max_per_day', 40))),
       updated_at = now()
 where key = 'alerts';

create table if not exists zp_private.alert_mail_state (
  id int primary key default 1 check (id = 1),
  last_digest_at timestamptz,
  last_immediate_at timestamptz,
  day date,
  sent_today int not null default 0
);
insert into zp_private.alert_mail_state(id) values (1) on conflict do nothing;
revoke all on zp_private.alert_mail_state from public, anon, authenticated;

drop function if exists public.zp_srv_alerts_outbound(text);

-- Worker cron (every 5 min): returns at most one batch to e-mail now, already claimed (never sent twice)
create or replace function public.zp_srv_alerts_email(p_token text) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare
  e jsonb := coalesce(zp_private.cfg('alerts')->'email', '{}'::jsonb);
  st zp_private.alert_mail_state;
  today date := zp_private.tehran_day();
  urgent boolean; due boolean; mode text; res jsonb; n int;
begin
  if not zp_private.check_admin(p_token) then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if not coalesce((e->>'enabled')::boolean, false) or coalesce(e->>'to', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('ok', true, 'send', false, 'why', 'disabled');
  end if;
  select * into st from zp_private.alert_mail_state where id = 1 for update;
  if st.day is distinct from today then
    update zp_private.alert_mail_state set day = today, sent_today = 0 where id = 1 returning * into st;
  end if;
  if st.sent_today >= coalesce((e->>'max_per_day')::int, 40) then return jsonb_build_object('ok', true, 'send', false, 'why', 'daily_cap'); end if;

  urgent := exists (select 1 from zp_private.admin_events a
     where a.outbound_at is null and a.at > now() - interval '1 day'
       and a.kind in (select jsonb_array_elements_text(coalesce(e->'immediate_kinds', '[]'::jsonb)))
       and a.severity >= coalesce((e->>'immediate_min_severity')::int, 3))
     and (st.last_immediate_at is null or st.last_immediate_at < now() - make_interval(mins => greatest(1, coalesce((e->>'immediate_gap_minutes')::int, 5))));
  due := st.last_digest_at is null or st.last_digest_at < now() - make_interval(mins => greatest(5, coalesce((e->>'digest_minutes')::int, 15)));
  if not urgent and not due then return jsonb_build_object('ok', true, 'send', false, 'why', 'throttled'); end if;
  mode := case when urgent and not due then 'urgent' else 'digest' end;

  with c as (
    update zp_private.admin_events set outbound_at = now(), outbound_status = 'claimed:email'
     where id in (select id from zp_private.admin_events
                   where outbound_at is null and at > now() - interval '1 day'
                     and severity >= coalesce((e->>'min_severity')::int, 1)
                   order by id limit 60)
    returning id, at, kind, severity, title, body)
  select coalesce(jsonb_agg(to_jsonb(c) order by c.severity desc, c.id), '[]'::jsonb), count(*) into res, n from c;
  if n = 0 then
    -- nothing at/above min_severity: mark lower ones as skipped so they are not retried forever
    update zp_private.admin_events set outbound_at = now(), outbound_status = 'skipped:severity'
     where outbound_at is null and at > now() - interval '1 day';
    return jsonb_build_object('ok', true, 'send', false, 'why', 'empty');
  end if;
  update zp_private.alert_mail_state
     set sent_today = sent_today + 1,
         last_digest_at = case when mode = 'digest' then now() else last_digest_at end,
         last_immediate_at = case when mode = 'urgent' then now() else last_immediate_at end
   where id = 1;
  return jsonb_build_object('ok', true, 'send', true, 'mode', mode, 'to', e->>'to', 'items', res,
                            'unreadTotal', (select count(*) from zp_private.admin_events where read_at is null));
end $$;
revoke all on function public.zp_srv_alerts_email(text) from public, anon, authenticated;
grant execute on function public.zp_srv_alerts_email(text) to service_role;

create or replace function zp_private.adm_alerts_config_set(a uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, zp_private as $$
declare cur jsonb := zp_private.cfg('alerts'); x jsonb := coalesce(p->'patch', '{}'::jsonb); k text; em jsonb;
begin
  for k in select jsonb_object_keys(coalesce(x->'kinds', '{}'::jsonb)) loop
    if k not in ('purchase', 'purchase_failed', 'flag', 'lock', 'gift_redeem', 'signup', 'error', 'security') then
      return jsonb_build_object('ok', false, 'error', 'bad_kind');
    end if;
    cur := jsonb_set(cur, array['kinds', k], to_jsonb(coalesce((x->'kinds'->>k)::boolean, true)), true);
  end loop;
  em := x->'email';
  if em is not null then
    if em ? 'enabled' then cur := jsonb_set(cur, '{email,enabled}', to_jsonb(coalesce((em->>'enabled')::boolean, false)), true); end if;
    if em ? 'to' then
      if coalesce(em->>'to', '') !~ '^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,20}$' then return jsonb_build_object('ok', false, 'error', 'bad_email'); end if;
      cur := jsonb_set(cur, '{email,to}', to_jsonb(lower(em->>'to')), true);
    end if;
    if em ? 'min_severity' then cur := jsonb_set(cur, '{email,min_severity}', to_jsonb(zp_private.adm_int(em, 'min_severity', 1, 3)), true); end if;
    if em ? 'digest_minutes' then cur := jsonb_set(cur, '{email,digest_minutes}', to_jsonb(zp_private.adm_int(em, 'digest_minutes', 5, 1440)), true); end if;
    if em ? 'immediate_gap_minutes' then cur := jsonb_set(cur, '{email,immediate_gap_minutes}', to_jsonb(zp_private.adm_int(em, 'immediate_gap_minutes', 1, 1440)), true); end if;
    if em ? 'immediate_min_severity' then cur := jsonb_set(cur, '{email,immediate_min_severity}', to_jsonb(zp_private.adm_int(em, 'immediate_min_severity', 1, 3)), true); end if;
    if em ? 'max_per_day' then cur := jsonb_set(cur, '{email,max_per_day}', to_jsonb(zp_private.adm_int(em, 'max_per_day', 1, 95)), true); end if;
    if em ? 'immediate_kinds' then
      if jsonb_typeof(em->'immediate_kinds') <> 'array' or exists (select 1 from jsonb_array_elements_text(em->'immediate_kinds') v
          where v not in ('purchase', 'purchase_failed', 'flag', 'lock', 'gift_redeem', 'signup', 'error', 'security')) then
        return jsonb_build_object('ok', false, 'error', 'bad_kind');
      end if;
      cur := jsonb_set(cur, '{email,immediate_kinds}', em->'immediate_kinds', true);
    end if;
  end if;
  update public.reward_config set value = cur, updated_at = now() where key = 'alerts';
  return jsonb_build_object('ok', true, 'config', cur);
end $$;

create or replace function zp_private.adm_alerts_config_get(a uuid, p jsonb) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('ok', true, 'config', zp_private.cfg('alerts'),
    'mail', (select to_jsonb(s) from zp_private.alert_mail_state s where id = 1),
    'lastSent', (select jsonb_build_object('at', max(outbound_at), 'status', (select outbound_status from zp_private.admin_events
                   where outbound_at is not null order by outbound_at desc limit 1)) from zp_private.admin_events))
$$;

-- don't mail the backlog that existed before e-mail was switched on
update zp_private.admin_events set outbound_at = now(), outbound_status = 'skipped:before_email' where outbound_at is null;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'zp_private'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
