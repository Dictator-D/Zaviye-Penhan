-- «زاویه پنهان» 023 — challenges («چالش‌ها») with server-confirmed, exactly-once rewards (2026-12-10, APK 1.3.3 / vc 7)
--
--   reward_config.challenges = { enabled, grace_s, min_seconds, defs: [...] }   the single, data-driven source:
--        id, title, desc, period once|daily|weekly, attempts (per period), case_id, requires {case_unlocked, story_chapter},
--        rules {max_questions, time_s, hints: banned|allowed, max_verdicts, ai_strict}, reward {coins, badge}
--   public.challenge_attempts   one row per started attempt (nonce-idempotent start), status active|success|fail|quit
--   public.challenge_progress   per player + challenge: completions, best time, badge, last success period
--   zp_challenge_list()                      defs + my status (open / why locked / attempts left / done / best / badge)
--   zp_challenge_start(p_id, p_nonce)        checks the entry conditions ON THE SERVER (case open on the map from the
--                                            cloud save, story chapter from 022, period + attempts), closes an older
--                                            active attempt as quit, returns the attempt with its deadline
--   zp_challenge_finish(p_attempt, p_result, p_questions, p_verdicts, p_hints)
--        exactly once per attempt: a second call answers the stored outcome. success is confirmed only when the
--        attempt is mine and active, within deadline + grace, after min_seconds, and within the rules (questions,
--        verdicts, hints); otherwise it is stored as fail with a reason. A confirmed success inserts ONE coin grant
--        (ref_key chal:<attempt>) — collected by the app like every grant (ledger + save ceiling apply) — and
--        records the badge / best time. At most one rewarded success per challenge per period.
--   RLS on, no policies (RPC only). Kill switch: challenges.enabled = false.
-- Old APKs never call these functions. Rollback: 023_rollback.sql.
begin;

insert into public.reward_config(key, value) values ('challenges', '{
  "enabled": true, "grace_s": 20, "min_seconds": 15,
  "defs": [
    {"id": "first_steps", "title": "قدم اول", "desc": "اولین پرونده را با سؤال‌های کم و زمان محدود دوباره حل کن.",
     "period": "once", "attempts": 3, "case_id": 1, "requires": {"case_unlocked": 1},
     "rules": {"max_questions": 5, "time_s": 150, "hints": "banned", "max_verdicts": 2, "ai_strict": true},
     "reward": {"coins": 30, "badge": "rookie"}},
    {"id": "daily_sprint", "title": "دوی روزانه", "desc": "هر روز یک فرصت: پرونده «نفس‌بریده» را سریع و بی‌خطا حل کن.",
     "period": "daily", "attempts": 3, "case_id": 2, "requires": {"case_unlocked": 2},
     "rules": {"max_questions": 6, "time_s": 180, "hints": "banned", "max_verdicts": 1, "ai_strict": true},
     "reward": {"coins": 40, "badge": null}},
    {"id": "weekly_lantern", "title": "فانوس هفتگی", "desc": "هر هفته: حقیقت «چراغ خاموش» را با ۸ سؤال پیدا کن.",
     "period": "weekly", "attempts": 3, "case_id": 8, "requires": {"case_unlocked": 8},
     "rules": {"max_questions": 8, "time_s": 240, "hints": "banned", "max_verdicts": 1, "ai_strict": true},
     "reward": {"coins": 80, "badge": null}},
    {"id": "shadow_mind", "title": "ذهن سایه", "desc": "ویژه: بعد از فصل اول داستان، «لیوان آب» را بدون راهنما حل کن.",
     "period": "once", "attempts": 3, "case_id": 9, "requires": {"case_unlocked": 9, "story_chapter": "c1"},
     "rules": {"max_questions": 10, "time_s": 300, "hints": "banned", "max_verdicts": 2, "ai_strict": true},
     "reward": {"coins": 120, "badge": "shadow_mind"}}
  ]
}'::jsonb)
on conflict (key) do nothing;

create table if not exists public.challenge_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_id text not null,
  period_key text not null,
  case_id int not null,
  nonce text not null unique,
  status text not null default 'active' check (status in ('active', 'success', 'fail', 'quit')),
  reason text,
  questions int,
  verdicts int,
  hints int,
  started_at timestamptz not null default now(),
  deadline timestamptz not null,
  finished_at timestamptz,
  coins int not null default 0,
  badge text
);
create index if not exists challenge_attempts_user on public.challenge_attempts(user_id, challenge_id, period_key);
create index if not exists challenge_attempts_active on public.challenge_attempts(user_id) where status = 'active';

create table if not exists public.challenge_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_id text not null,
  completions int not null default 0,
  best_ms int,
  badge text,
  last_success_period text,
  updated_at timestamptz not null default now(),
  primary key (user_id, challenge_id)
);

alter table public.challenge_attempts enable row level security;
alter table public.challenge_progress enable row level security;
revoke all on table public.challenge_attempts, public.challenge_progress from public, anon, authenticated;

create or replace function zp_private.challenge_def(p_id text) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select d from jsonb_array_elements(coalesce(zp_private.cfg('challenges')->'defs', '[]'::jsonb)) d where d->>'id' = p_id limit 1
$$;

create or replace function zp_private.challenge_period(p_period text) returns text
language sql stable set search_path = zp_private as $$
  select case p_period
    when 'daily' then 'd' || zp_private.tehran_day()::text
    when 'weekly' then 'w' || to_char(zp_private.tehran_day(), 'IYYY-IW')
    else 'once' end
$$;

-- null = may enter; else the lock reason
create or replace function zp_private.challenge_lock(p_me uuid, d jsonb) returns text
language plpgsql stable security definer set search_path = public, zp_private as $$
declare
  need int := nullif(d->'requires'->>'case_unlocked', '')::int;
  ch text := nullif(d->'requires'->>'story_chapter', '');
  sd jsonb;
  st jsonb;
begin
  if need is not null and need > 1 then
    select save_data into sd from public.game_saves where user_id = p_me;
    -- a season-1 case is open when the case before it is solved (same rule as the app's map)
    if sd is null or not (coalesce(sd->'solvedStages', '[]'::jsonb) @> to_jsonb(need - 1)
                          or coalesce((sd->'cases'->(need - 1)::text->>'solved')::boolean, false)) then
      return 'case_locked';
    end if;
  end if;
  if ch is not null then
    select data into st from public.story_progress where user_id = p_me;
    if st is null or coalesce((st->'chapters'->ch->>'stage')::int, 0) < 6 then return 'story_locked'; end if;
  end if;
  return null;
end $$;

create or replace function zp_private.challenge_attempt_json(a public.challenge_attempts, d jsonb) returns jsonb
language sql stable set search_path = public, zp_private as $$
  select jsonb_build_object('id', a.id, 'challenge', a.challenge_id, 'case_id', a.case_id, 'status', a.status, 'reason', a.reason,
    'started_at', (extract(epoch from a.started_at) * 1000)::bigint, 'deadline', (extract(epoch from a.deadline) * 1000)::bigint,
    'server_now', (extract(epoch from now()) * 1000)::bigint, 'rules', d->'rules',
    'reward', jsonb_build_object('coins', a.coins, 'badge', a.badge))
$$;

create or replace function public.zp_challenge_list() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('challenges'), '{}'::jsonb); d jsonb; out jsonb := '[]'::jsonb;
        pk text; used int; prog public.challenge_progress; lock text; act public.challenge_attempts;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('challenge', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if zp_private.rl_hit('chl:' || me, 60, 30) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  for d in select jsonb_array_elements(coalesce(c->'defs', '[]'::jsonb)) loop
    pk := zp_private.challenge_period(d->>'period');
    select count(*) into used from public.challenge_attempts where user_id = me and challenge_id = d->>'id' and period_key = pk;
    select * into prog from public.challenge_progress where user_id = me and challenge_id = d->>'id';
    lock := zp_private.challenge_lock(me, d);
    out := out || jsonb_build_array(jsonb_build_object(
      'id', d->>'id', 'title', d->>'title', 'desc', d->>'desc', 'period', d->>'period', 'case_id', (d->>'case_id')::int,
      'rules', d->'rules', 'reward', d->'reward', 'requires', d->'requires', 'lock', lock,
      'attempts', (d->>'attempts')::int, 'attempts_left', greatest((d->>'attempts')::int - used, 0),
      'done', coalesce(prog.last_success_period = pk, false), 'completions', coalesce(prog.completions, 0),
      'best_ms', prog.best_ms, 'badge', prog.badge));
  end loop;
  select * into act from public.challenge_attempts where user_id = me and status = 'active' and deadline > now() order by started_at desc limit 1;
  return json_build_object('ok', true, 'challenges', out,
    'active', case when act.id is null then null else zp_private.challenge_attempt_json(act, zp_private.challenge_def(act.challenge_id)) end);
end $$;

create or replace function public.zp_challenge_start(p_id text, p_nonce text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('challenges'), '{}'::jsonb);
  d jsonb := zp_private.challenge_def(p_id); pk text; used int; lock text; a public.challenge_attempts; prog public.challenge_progress;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('challenge', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if d is null then return json_build_object('ok', false, 'error', 'unknown_challenge'); end if;
  if p_nonce is null or p_nonce !~ '^[A-Za-z0-9_-]{8,64}$' then return json_build_object('ok', false, 'error', 'bad_nonce'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_chal:' || me::text, 0));
  select * into a from public.challenge_attempts where nonce = p_nonce;
  if found then
    if a.user_id <> me then return json_build_object('ok', false, 'error', 'bad_nonce'); end if;
    return json_build_object('ok', true, 'attempt', zp_private.challenge_attempt_json(a, d), 'duplicate', true);
  end if;
  if zp_private.rl_hit('chs:' || me, 60, 10) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  lock := zp_private.challenge_lock(me, d);
  if lock is not null then return json_build_object('ok', false, 'error', lock); end if;
  pk := zp_private.challenge_period(d->>'period');
  select * into prog from public.challenge_progress where user_id = me and challenge_id = p_id;
  if prog.last_success_period = pk then return json_build_object('ok', false, 'error', 'already_done'); end if;
  select count(*) into used from public.challenge_attempts where user_id = me and challenge_id = p_id and period_key = pk;
  if used >= coalesce((d->>'attempts')::int, 3) then return json_build_object('ok', false, 'error', 'no_attempts'); end if;
  -- one challenge at a time: an older open attempt ends as quit
  update public.challenge_attempts set status = 'quit', reason = 'replaced', finished_at = now()
   where user_id = me and status = 'active';
  insert into public.challenge_attempts(user_id, challenge_id, period_key, case_id, nonce, deadline)
  values (me, p_id, pk, (d->>'case_id')::int, p_nonce,
          now() + make_interval(secs => greatest(coalesce((d->'rules'->>'time_s')::int, 180), 30)))
  returning * into a;
  return json_build_object('ok', true, 'attempt', zp_private.challenge_attempt_json(a, d));
end $$;

create or replace function public.zp_challenge_finish(p_attempt uuid, p_result text, p_questions int default 0,
                                                      p_verdicts int default 0, p_hints int default 0) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('challenges'), '{}'::jsonb);
  a public.challenge_attempts; d jsonb; r jsonb; why text; st text; ms int; v_coins int := 0; v_badge text;
  prog public.challenge_progress; rec boolean := false;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('challenge', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if p_result is null or p_result not in ('success', 'fail', 'quit') then return json_build_object('ok', false, 'error', 'bad_result'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_chal:' || me::text, 0));
  select * into a from public.challenge_attempts where id = p_attempt and user_id = me for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  d := zp_private.challenge_def(a.challenge_id);
  if a.status <> 'active' then    -- exactly once: the stored outcome again
    return json_build_object('ok', true, 'attempt', zp_private.challenge_attempt_json(a, d), 'duplicate', true);
  end if;
  if zp_private.rl_hit('chf:' || me, 60, 12) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  r := coalesce(d->'rules', '{}'::jsonb);
  st := p_result;
  ms := least(greatest((extract(epoch from (now() - a.started_at)) * 1000)::bigint, 0), 2000000000)::int;
  if st = 'success' then
    if now() > a.deadline + make_interval(secs => coalesce((c->>'grace_s')::int, 20)) then why := 'time';
    elsif ms < coalesce((c->>'min_seconds')::int, 15) * 1000 then why := 'too_fast';
    elsif coalesce(p_questions, 0) > coalesce((r->>'max_questions')::int, 10) or coalesce(p_questions, 0) < 0 then why := 'questions';
    elsif coalesce(p_verdicts, 0) > coalesce((r->>'max_verdicts')::int, 1) or coalesce(p_verdicts, 0) < 1 then why := 'verdicts';
    elsif coalesce(r->>'hints', 'banned') = 'banned' and coalesce(p_hints, 0) > 0 then why := 'hints';
    end if;
    if why is not null then st := 'fail'; end if;
  end if;
  if st = 'success' then
    select * into prog from public.challenge_progress where user_id = me and challenge_id = a.challenge_id for update;
    if prog.last_success_period is distinct from a.period_key then
      v_coins := least(greatest(coalesce((d->'reward'->>'coins')::int, 0), 0), 1000);
      v_badge := nullif(d->'reward'->>'badge', '');
      if v_coins > 0 then
        insert into public.coin_grants(user_id, amount, reason, ref_key)
        values (me, v_coins, 'challenge', 'chal:' || a.id::text) on conflict (ref_key) do nothing;
      end if;
    end if;
    rec := prog.best_ms is null or ms < prog.best_ms;
    insert into public.challenge_progress(user_id, challenge_id, completions, best_ms, badge, last_success_period)
    values (me, a.challenge_id, 1, ms, v_badge, a.period_key)
    on conflict (user_id, challenge_id) do update
      set completions = public.challenge_progress.completions + 1,
          best_ms = least(coalesce(public.challenge_progress.best_ms, excluded.best_ms), excluded.best_ms),
          badge = coalesce(public.challenge_progress.badge, excluded.badge),
          last_success_period = excluded.last_success_period, updated_at = now();
  end if;
  update public.challenge_attempts
     set status = st, reason = coalesce(why, case when st = 'success' then null else p_result end),
         questions = greatest(coalesce(p_questions, 0), 0), verdicts = greatest(coalesce(p_verdicts, 0), 0),
         hints = greatest(coalesce(p_hints, 0), 0), finished_at = now(), coins = v_coins, badge = v_badge
   where id = a.id returning * into a;
  return json_build_object('ok', true, 'attempt', zp_private.challenge_attempt_json(a, d) || jsonb_build_object('time_ms', ms, 'record', rec and st = 'success'));
end $$;

revoke all on function public.zp_challenge_list() from public, anon;
revoke all on function public.zp_challenge_start(text, text) from public, anon;
revoke all on function public.zp_challenge_finish(uuid, text, int, int, int) from public, anon;
grant execute on function public.zp_challenge_list() to authenticated;
grant execute on function public.zp_challenge_start(text, text) to authenticated;
grant execute on function public.zp_challenge_finish(uuid, text, int, int, int) to authenticated;
revoke all on function zp_private.challenge_lock(uuid, jsonb) from public, anon, authenticated;

commit;
