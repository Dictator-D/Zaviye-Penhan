-- «زاویه پنهان» 017 — skip a case with 3 rewarded ads (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   reward_config.ads.caps.rewarded_skip_case = 9   (= 3 skips per Tehran day; counts toward ads.daily_total)
--   Each ad is recorded by the existing zp_ad_reward('rewarded_skip_case', nonce, 0) — idempotent per nonce,
--   8 s spacing, daily cap, 0 coins.
--   public.zp_skip_case(p_case_id, p_nonces text[])
--        consumes exactly 3 distinct, unused skip-ad nonces of the caller recorded in the last 24 h and records
--        the skip once per (user, case); the same call again answers {ok:true, duplicate:true}.
--        refusals: not_enough_ads | bad_case | not_authenticated (+ the 009 security gate)
--   No coins are credited for a skipped case (the app adds 0 coins and the minimum stars).
-- Old APKs never use the placement or the function. Rollback: 017_rollback.sql.
begin;

update public.reward_config
   set value = jsonb_set(value, '{caps,rewarded_skip_case}', '9'::jsonb, true)
 where key = 'ads';

create table if not exists zp_private.case_skips (
  user_id uuid not null references auth.users(id) on delete cascade,
  case_id int not null,
  nonces text[] not null,
  created_at timestamptz not null default now(),
  primary key (user_id, case_id)
);
create table if not exists zp_private.case_skip_nonces (
  nonce text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  case_id int not null,
  created_at timestamptz not null default now()
);

create or replace function public.zp_skip_case(p_case_id int, p_nonces text[]) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  prev zp_private.case_skips;
  ok_n int;
  uniq text[];
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('skip', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if p_case_id is null or p_case_id < 1 or p_case_id > coalesce((zp_private.cfg('security')->'solve'->>'max_case_id')::int, 100000) then
    return json_build_object('ok', false, 'error', 'bad_case');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_skip:' || me::text, 0));
  select * into prev from zp_private.case_skips where user_id = me and case_id = p_case_id;
  if found then return json_build_object('ok', true, 'duplicate', true); end if;
  select array_agg(distinct n) into uniq from unnest(coalesce(p_nonces, '{}')) n where n ~ '^[A-Za-z0-9_-]{8,64}$';
  if coalesce(array_length(uniq, 1), 0) < 3 then return json_build_object('ok', false, 'error', 'not_enough_ads'); end if;
  select count(*) into ok_n
    from public.ad_rewards r
   where r.user_id = me and r.placement = 'rewarded_skip_case' and r.nonce = any(uniq)
     and r.created_at > now() - interval '24 hours'
     and not exists (select 1 from zp_private.case_skip_nonces s where s.nonce = r.nonce);
  if ok_n < 3 then
    insert into zp_private.ac_events(user_id, kind, detail)
    values (me, 'skip_refused', jsonb_build_object('case', p_case_id, 'valid', ok_n));
    return json_build_object('ok', false, 'error', 'not_enough_ads', 'valid', ok_n);
  end if;
  insert into zp_private.case_skips(user_id, case_id, nonces) values (me, p_case_id, uniq[1:3]);
  insert into zp_private.case_skip_nonces(nonce, user_id, case_id)
  select n, me, p_case_id from unnest(uniq[1:3]) n on conflict do nothing;
  return json_build_object('ok', true, 'duplicate', false);
end $$;
revoke all on function public.zp_skip_case(int, text[]) from public, anon;
grant execute on function public.zp_skip_case(int, text[]) to authenticated;

commit;
