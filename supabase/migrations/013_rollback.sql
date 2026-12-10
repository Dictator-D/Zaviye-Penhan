-- rollback of 013_server_authority.sql: restores the functions exactly as they were live before 013
begin;
drop trigger if exists game_saves_b_econ on public.game_saves;
drop function if exists zp_private.game_saves_b_econ();
CREATE OR REPLACE FUNCTION zp_private.game_saves_sec()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
declare
  me uuid := auth.uid();
  c jsonb := zp_private.cfg('security');
  s jsonb := coalesce(zp_private.cfg('security')->'solve', '{}'::jsonb);
  acv int := case when (new.save_data->>'acv') ~ '^[0-9]{1,3}$' then (new.save_data->>'acv')::int else 0 end;
  x jsonb := zp_private.req_ctx();
  build text;
  g jsonb;
  main_pass boolean;
  maxid int := coalesce((s->>'max_case_id')::int, 100000);
  cases jsonb := case when jsonb_typeof(new.save_data->'cases') = 'object' then new.save_data->'cases' end;
  stages jsonb := case when jsonb_typeof(new.save_data->'solvedStages') = 'array' then new.save_data->'solvedStages' else '[]'::jsonb end;
  valid int[];
  bad_ids int; not_solved int;
  incoming_solved int := new.solved_count;
  incoming_stars int := new.stars_total;
  stars_sum int; stars_bad int;
  old_ids int[];
  new_ids int[] := '{}';
  n_new int := 0; n_play int := 0;
  m zp_private.sec_save_meta;
  since numeric;
  cid int; fast int; ahead int := 0; span numeric; qn int;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  hits jsonb := '[]'::jsonb;
  hi boolean := false;
  is_strict boolean;
  xp_new bigint; xp_old bigint;
  uses_sessions boolean;
  missing int;
begin
  if coalesce(current_setting('zp.admin_edit', true), '') = '1' or me is null then return new; end if;
  build := coalesce(x->>'build', 'acv' || acv);
  main_pass := tg_op = 'UPDATE' or not exists (select 1 from public.game_saves where user_id = new.user_id);

  -- 1) gate once per request (upsert = INSERT pass then UPDATE pass)
  if coalesce(current_setting('zp.sec_gated', true), '') <> new.user_id::text then
    perform set_config('zp.sec_gated', new.user_id::text, true);
    g := zp_private.sec_gate_core(new.user_id, 'save', null, jsonb_build_object('build', build));
    if g is not null then
      perform set_config('response.status', case when (g->>'status')::int = 423 then '423' else (g->>'status') end, true);
      return null; -- row skipped: nothing stored, the app reports a sync failure
    end if;
  end if;

  -- 2) normalise derived columns from the payload (the honest client computes exactly these)
  select coalesce(array_agg(distinct v::int order by v::int), '{}') into valid
    from jsonb_array_elements_text(stages) v
   where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid
     and (cases is null or cases->v->>'solved' = 'true');
  select count(*) filter (where coalesce((case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid, false) = false),
         count(*) filter (where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid and cases is not null and coalesce(cases->v->>'solved', '') <> 'true')
    into bad_ids, not_solved
    from jsonb_array_elements_text(stages) v;
  new.solved_count := coalesce(array_length(valid, 1), 0);
  select coalesce(sum(least(greatest((case when value ~ '^-?[0-9]{1,6}$' then value::int end), 0), 3)), 0),
         count(*) filter (where (case when value ~ '^-?[0-9]{1,6}$' then value::int end) not between 0 and 3)
    into stars_sum, stars_bad
    from jsonb_each_text(case when jsonb_typeof(new.save_data->'stars') = 'object' then new.save_data->'stars' else '{}'::jsonb end)
   where value ~ '^-?[0-9]{1,6}$';
  new.stars_total := stars_sum;

  if not main_pass then
    -- upsert: the UPDATE pass sees EXCLUDED (already normalised), so hand the raw client values over
    perform set_config('zp.sec_pre', jsonb_build_object('solved', incoming_solved, 'stars', incoming_stars)::text, true);
    return new;
  end if;
  if coalesce(current_setting('zp.sec_pre', true), '') <> '' then
    incoming_solved := (current_setting('zp.sec_pre', true)::jsonb->>'solved')::int;
    perform set_config('zp.sec_pre', '', true);
  end if;

  -- 3) detections (log; enforce only in strict mode)
  if incoming_solved is distinct from new.solved_count then
    hits := hits || jsonb_build_object('k', 'tamper_solved_count', 's', 3, 'd', jsonb_build_object('incoming', incoming_solved, 'actual', new.solved_count));
  end if;
  if bad_ids > 0 then hits := hits || jsonb_build_object('k', 'tamper_case_ids', 's', 2, 'd', jsonb_build_object('bad', bad_ids)); end if;
  if not_solved > 0 then hits := hits || jsonb_build_object('k', 'tamper_case_state', 's', 2, 'd', jsonb_build_object('n', not_solved)); end if;
  if stars_bad > 0 then hits := hits || jsonb_build_object('k', 'tamper_stars', 's', 2, 'd', jsonb_build_object('n', stars_bad)); end if;
  if (new.save_data->>'hearts') ~ '^-?[0-9]+$' and ((new.save_data->>'hearts')::numeric > 20 or (new.save_data->>'hearts')::numeric < 0)
     or (new.save_data->>'freeClueVouchers') ~ '^[0-9]+$' and (new.save_data->>'freeClueVouchers')::numeric > 999
     or (new.save_data->>'bonusWheelTickets') ~ '^[0-9]+$' and (new.save_data->>'bonusWheelTickets')::numeric > 999 then
    hits := hits || jsonb_build_object('k', 'tamper_items', 's', 1, 'd', jsonb_build_object('hearts', new.save_data->'hearts',
              'vouchers', new.save_data->'freeClueVouchers', 'tickets', new.save_data->'bonusWheelTickets'));
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(distinct v::int), '{}') into old_ids
      from jsonb_array_elements_text(case when jsonb_typeof(old.save_data->'solvedStages') = 'array' then old.save_data->'solvedStages' else '[]'::jsonb end) v
     where (case when v ~ '^[0-9]{1,9}$' then v::bigint end) between 1 and maxid;
    select coalesce(array_agg(i), '{}') into new_ids from unnest(valid) i where not (i = any(old_ids));
  elsif new.solved_count > coalesce((s->>'fresh_max_solved')::int, 15) then
    hits := hits || jsonb_build_object('k', 'fresh_high_progress', 's', 2, 'd', jsonb_build_object('solved', new.solved_count));
  end if;
  n_new := coalesce(array_length(new_ids, 1), 0);

  if n_new > 0 then
    select count(*) into n_play from unnest(new_ids) i where coalesce(cases->(i::text)->>'clearedViaSolution', '') <> 'true';
    select * into m from zp_private.sec_save_meta where user_id = new.user_id;
    since := extract(epoch from now() - m.last_at);
    if since is not null and n_play >= 3 and since < n_play * coalesce((s->>'min_seconds_per_new_solve')::int, 45) then
      hits := hits || jsonb_build_object('k', 'impossible_solve_rate', 's', 3, 'd', jsonb_build_object('new', n_play, 'seconds', round(since)));
    elsif since is not null and n_play > coalesce((s->>'max_new_solves_per_save')::int, 5) and since < 600 then
      hits := hits || jsonb_build_object('k', 'solve_burst', 's', 2, 'd', jsonb_build_object('new', n_play, 'seconds', round(since)));
    end if;
    foreach cid in array new_ids[1:25] loop
      continue when coalesce(cases->(cid::text)->>'clearedViaSolution', '') = 'true';
      with q as (
        select (case when (f->>'createdAt') ~ '^[0-9]{12,14}$' then (f->>'createdAt')::bigint end) t from jsonb_array_elements(
          case when jsonb_typeof(cases->(cid::text)->'feed') = 'array' then cases->(cid::text)->'feed' else '[]'::jsonb end) f
        where f->>'kind' in ('qa', 'wrong_answer') and (f->>'createdAt') ~ '^[0-9]{12,14}$'
      ), g2 as (select t, t - lag(t) over (order by t) gap from q)
      select count(*) filter (where gap is not null and gap < coalesce((s->>'min_question_gap_ms')::int, 1200)),
             count(*) filter (where t > now_ms + 600000),
             (max(t) - min(t)) / 1000.0, count(*)
        into fast, ahead, span, qn from g2;
      if fast >= coalesce((s->>'fast_gap_count')::int, 3) then
        hits := hits || jsonb_build_object('k', 'bot_speed', 's', 2, 'd', jsonb_build_object('case', cid, 'fast', fast));
      end if;
      if qn >= 3 and span < coalesce((s->>'min_case_seconds')::int, 20) then
        hits := hits || jsonb_build_object('k', 'impossible_time', 's', 2, 'd', jsonb_build_object('case', cid, 'seconds', round(span, 1), 'items', qn));
      end if;
      if ahead > 0 then hits := hits || jsonb_build_object('k', 'clock_ahead', 's', 1, 'd', jsonb_build_object('case', cid)); end if;
    end loop;
    -- future APK: a solve must have a finished server play session
    uses_sessions := exists (select 1 from zp_private.play_sessions where user_id = new.user_id);
    if uses_sessions then
      select count(*) into missing from unnest(new_ids) i
       where coalesce(cases->(i::text)->>'clearedViaSolution', '') <> 'true'
         and not exists (select 1 from zp_private.play_sessions p where p.user_id = new.user_id and p.case_id = i
                          and p.status = 'done' and p.solved and p.finished_at > now() - interval '48 hours');
      if missing > 0 then hits := hits || jsonb_build_object('k', 'solve_without_session', 's', 2, 'd', jsonb_build_object('n', missing)); end if;
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.save_data->>'xp') ~ '^[0-9]{1,12}$' and (old.save_data->>'xp') ~ '^[0-9]{1,12}$' then
    xp_new := (new.save_data->>'xp')::bigint; xp_old := (old.save_data->>'xp')::bigint;
    if xp_new - xp_old > n_new * coalesce((s->>'xp_per_case')::int, 300) + coalesce((s->>'xp_slack')::int, 2000) then
      hits := hits || jsonb_build_object('k', 'xp_jump', 's', 2, 'd', jsonb_build_object('from', xp_old, 'to', xp_new, 'new', n_new));
    end if;
  end if;

  is_strict := zp_private.sec_strict(build);
  hi := exists (select 1 from jsonb_array_elements(hits) h where (h->>'s')::int >= 3);
  if jsonb_array_length(hits) > 0 then
    perform zp_private.sec_log(new.user_id, h->>'k', (h->>'s')::int, h->'d', 'save',
                               case when is_strict and hi then 'refused' else 'logged' end, x || jsonb_build_object('build', build))
      from jsonb_array_elements(hits) h;
  end if;
  if is_strict and hi then
    perform set_config('response.status', case when (c->>'lock_response') = 'network' then '503' else '409' end, true);
    return null;
  end if;

  insert into zp_private.sec_save_meta(user_id, last_at, saves) values (new.user_id, now(), 1)
  on conflict (user_id) do update set last_at = now(), saves = zp_private.sec_save_meta.saves + 1;
  return new;
exception when others then
  return new; -- detection must never block an honest save
end $function$;
CREATE OR REPLACE FUNCTION zp_private.game_saves_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'zp_private'
AS $function$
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
  -- 006
  today date := zp_private.tehran_day();
  daily int := greatest(0, coalesce((c->>'budget_daily')::int, 1000));
  bank int := greatest(1, coalesce((c->>'budget_bank_days')::int, 3));
  max_cases int := greatest(1, coalesce((c->>'max_cases')::int, 150));
  per_case int := coalesce((c->>'per_case')::int, 130);
  per_save_cases int := coalesce((c->>'max_cases_per_day')::int, 25);
  solved_now int := least(greatest(coalesce(new.solved_count, 0), 0), max_cases);
  base int;
  credits int := 0;
  new_cases int := 0;
  pool bigint := 0;
  budget bigint := 0;
  bound bigint;
  target bigint;
  final_ int;
  forged int := 0;
  dbt int := 0;
  used bigint;
  pool_used bigint;
begin
  if coalesce(current_setting('zp.admin_edit', true), '') = '1' then return new; end if;
  -- never negative; the column and the JSON agree
  incoming := greatest(0, coalesce(case when (new.save_data->>'coins') ~ '^-?[0-9]{1,10}$'
                                    then least((new.save_data->>'coins')::bigint, 2000000000)::int end, new.coins, 0));
  new.coins := greatest(0, least(coalesce(new.coins, incoming), 2000000000));
  incoming := greatest(incoming, new.coins);

  -- supabase-js upsert = INSERT … ON CONFLICT DO UPDATE: the BEFORE INSERT pass runs first even when the
  -- row exists. Only sanitise there; the BEFORE UPDATE pass that follows does all the checks once.
  if tg_op = 'INSERT' and exists (select 1 from public.game_saves where user_id = new.user_id) then
    new.coins := incoming;
    new.save_data := jsonb_set(new.save_data, '{coins}', to_jsonb(incoming), true);
    return new;
  end if;

  insert into zp_private.active_days(user_id, day) values (new.user_id, today)
  on conflict do nothing;

  enforce := acv >= 1 or coalesce((c->>'enforce_legacy')::boolean, false);

  select * into st from zp_private.ac_state where user_id = new.user_id for update;
  if not found then
    if tg_op = 'UPDATE' then
      insert into zp_private.ac_state(user_id, opening_balance, opening_solved, enforced)
      values (new.user_id, greatest(0, old.coins), greatest(0, old.solved_count), enforce)
      returning * into st;
    else
      select coalesce(sum(delta), 0) into claimed from coin_ledger
       where user_id = new.user_id and delta > 0 and reason not like 'ad:%';
      fresh_cap := (c->>'fresh_base')::int + claimed
                 + least(greatest(new.solved_count, 0), max_cases) * (per_case + 300);
      insert into zp_private.ac_state(user_id, opening_balance, opening_solved, enforced)
      values (new.user_id, least(incoming, fresh_cap)::int,
              least(greatest(new.solved_count, 0), max_cases), enforce)
      returning * into st;
      if incoming > fresh_cap then
        insert into zp_private.ac_events(user_id, kind, detail)
        values (new.user_id, 'fresh_over_cap', jsonb_build_object('incoming', incoming, 'cap', fresh_cap));
      end if;
    end if;
  elsif enforce and not st.enforced then
    update zp_private.ac_state
       set opening_balance = greatest(st.opening_balance, case when tg_op = 'UPDATE' then old.coins else 0 end),
           opening_solved = case when tg_op = 'UPDATE' then greatest(0, old.solved_count) else st.opening_solved end,
           opening_at = now(), enforced = true, updated_at = now()
     where user_id = new.user_id returning * into st;
  end if;

  -- 006: an account that saved from 1.3.0+ stays enforced (a save without acv is no way out)
  if st.enforced then enforce := true; end if;

  info := zp_private.coin_ceiling(new.user_id, new.solved_count);
  ceil_ := (info->>'ceiling')::int;
  update zp_private.ac_state set last_ceiling = ceil_, updated_at = now() where user_id = new.user_id;

  -- 006: coins known to be unpaid are taken out of this upload: forged Myket receipts + admin debits
  with f as (
    update zp_private.forged_receipts set applied_at = now()
     where user_id = new.user_id and applied_at is null
    returning coins
  ) select coalesce(sum(coins), 0) into forged from f;
  select pending into dbt from zp_private.admin_coin_debits where user_id = new.user_id for update;
  dbt := greatest(coalesce(dbt, 0), 0);
  if dbt > 0 then delete from zp_private.admin_coin_debits where user_id = new.user_id; end if;
  target := greatest(0, incoming::bigint - forged - dbt);
  if forged + dbt > 0 then
    insert into zp_private.ac_events(user_id, kind, detail)
    values (new.user_id, 'unpaid_removed', jsonb_build_object('incoming', incoming, 'forged', forged, 'admin_debit', dbt));
  end if;

  if enforce then
    if tg_op = 'UPDATE' and st.last_save_at is not null then
      base := greatest(0, coalesce(old.coins, 0));
      if st.budget_day is null or st.budget_day < today then
        budget := least(coalesce(st.budget_left, 0)::bigint + daily::bigint * greatest(1, today - coalesce(st.budget_day, today - 1)),
                        daily::bigint * bank);
        pool := 0;                                   -- unused credits expire at the day change
      else
        budget := coalesce(st.budget_left, daily);
        pool := greatest(0, st.credit_pool);
      end if;
      with fresh as (
        insert into zp_private.ledger_counted(ledger_id, user_id)
        select l.id, l.user_id from coin_ledger l
         where l.user_id = new.user_id and l.delta > 0 and l.reason not like 'ad:%'
           and not exists (select 1 from zp_private.ledger_counted k where k.ledger_id = l.id)
        on conflict do nothing
        returning ledger_id
      ) select coalesce(sum(l.delta), 0) into credits from coin_ledger l join fresh f on f.ledger_id = l.id;
      new_cases := least(greatest(0, solved_now - coalesce(st.solved_hw, solved_now)), per_save_cases);
      pool := pool + credits + new_cases::bigint * per_case;
      bound := least(base + pool + budget, ceil_::bigint);
    else
      -- first save under these rules (or first save ever): unchanged behaviour, lifetime ceiling only;
      -- credits recorded so far are part of that ceiling, so they are marked as counted
      insert into zp_private.ledger_counted(ledger_id, user_id)
      select l.id, l.user_id from coin_ledger l
       where l.user_id = new.user_id and l.delta > 0 and l.reason not like 'ad:%'
      on conflict do nothing;
      base := null;
      budget := daily;
      bound := ceil_;
      -- a 1.2.0 → 1.3.0 upgrader who bought (verified) before this first strict save: those credits are
      -- neither in the grandfathered balance (older save) nor in the ceiling (recorded before opening)
      if tg_op = 'UPDATE' then
        select coalesce(sum(l.delta), 0) into credits from coin_ledger l
         where l.user_id = new.user_id and l.delta > 0 and l.reason not like 'ad:%'
           and l.created_at <= st.opening_at and l.created_at > coalesce(old.updated_at, '-infinity'::timestamptz);
        bound := bound + credits;
      end if;
    end if;

    final_ := least(target, bound)::int;
    if target > bound then
      update zp_private.ac_state set clamp_count = clamp_count + 1, last_clamp_at = now() where user_id = new.user_id;
      insert into zp_private.ac_events(user_id, kind, detail)
      values (new.user_id, 'clamped', jsonb_build_object('incoming', incoming, 'target', target, 'bound', bound,
              'base', base, 'pool', pool, 'budget', budget, 'ceiling', ceil_, 'info', info));
    end if;

    if base is not null then
      used := greatest(0, final_ - base);
      pool_used := least(pool, used);
      pool := pool - pool_used;
      budget := greatest(0, budget - (used - pool_used));
    end if;
    update zp_private.ac_state
       set solved_hw = greatest(coalesce(solved_hw, 0), solved_now),
           budget_left = least(budget, 2000000000)::int,
           budget_day = today,
           credit_pool = least(pool, 2000000000)::int,
           last_save_at = now(),
           updated_at = now()
     where user_id = new.user_id;
  else
    -- legacy client on an account that never saved from 1.3.0: audit, cap only absurd values
    final_ := least(target, ceil_::bigint + coalesce((c->>'legacy_slack')::int, 25000))::int;
    if incoming > ceil_ then
      insert into zp_private.ac_events(user_id, kind, detail)
      values (new.user_id, case when final_ < target then 'legacy_clamped' else 'legacy_over_ceiling' end,
              jsonb_build_object('incoming', incoming, 'ceiling', ceil_, 'stored', final_, 'info', info));
    end if;
  end if;

  new.coins := greatest(0, final_);
  new.save_data := jsonb_set(new.save_data, '{coins}', to_jsonb(new.coins), true);

  -- restricted account (admin panel): the cloud balance cannot grow
  if tg_op = 'UPDATE' and zp_private.is_blocked(new.user_id) and new.coins > old.coins then
    insert into zp_private.ac_events(user_id, kind, detail)
    values (new.user_id, 'restricted_hold', jsonb_build_object('incoming', new.coins, 'kept', old.coins));
    new.coins := old.coins;
    new.save_data := jsonb_set(new.save_data, '{coins}', to_jsonb(new.coins), true);
  end if;
  return new;
end $function$;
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
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('ad', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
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
end $function$;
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
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('redeem', null, '{"ip": false}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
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
end $function$;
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
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('referral', p_device, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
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
end $function$;
drop table if exists zp_private.econ_state;
drop function if exists public.zp_report_integrity(jsonb);
drop table if exists zp_private.integrity_reports;
update public.reward_config set value = value - 'integrity', updated_at = now() where key = 'security';
drop index if exists zp_private.redeem_attempts_ip;
alter table zp_private.redeem_attempts drop column if exists ip_hash, drop column if exists device;
update public.reward_config set value = value - 'econ', updated_at = now() where key = 'security';
update public.reward_config set value = value - 'min_gap_s', updated_at = now() where key = 'ads';
commit;
