-- «زاویه پنهان» — purchase / balance hardening (server only, works with the released v1.3.0 app).
--
-- Why (audit 2026-12-09, docs/security-iap.md):
--   1. The 1.3.0 app credits a Myket pack locally as soon as the billing bridge says "purchased";
--      the server receipt check only decides the ledger. A Lucky-Patcher style fake purchase therefore
--      put coins on the phone, and the cloud save accepted them as long as they fitted under the
--      lifetime ceiling (opening + 1600 × every active day + …), whose unused headroom grows every day.
--   2. Enforcement depended on the client-written marker save_data.acv: a save without it was only
--      audited, even for an account that had already saved from 1.3.0.
--
-- What changes (game_saves BEFORE trigger, all silent: values are clamped, never rejected, never < 0):
--   * Sticky enforcement: once an account saved with acv >= 1, every later save is enforced.
--   * Daily budget instead of lifetime headroom (enforced saves): the stored balance may grow, from the
--     previously STORED balance, by
--         server-verified credits since the last save (claimed grants, verified Myket purchases)
--       + 130 per newly solved case (high-water mark, max 40 cases, max 25 per save)
--       + a gameplay budget of 1000 coins per Tehran day (chest, ads, wheel, promo codes),
--         unused budget carries over up to 3 days (offline play).
--     The old lifetime ceiling stays as an outer bound. Unused credits expire at the Tehran day change.
--   * Forged / replayed Myket receipts: the Worker reports a definitive rejection
--     (bad signature, wrong package / SKU, not purchased, token or order already used) with
--     zp_srv_flag_receipt(); exactly that pack's coins are removed from the next upload
--     (same mechanism as the admin panel's coin debits). Kill switch: anticheat.penalize_forged.
--   * Legacy (pre-1.3.0, never enforced) saves: still not held to the strict rules, but capped at
--     lifetime ceiling + 25000 (legacy_slack) so an absurd edited balance is not stored.
--   * Admin panel behaviour (zp.admin_edit bypass, admin_coin_debits, restricted accounts) is kept.

alter table zp_private.ac_state
  add column if not exists solved_hw integer,
  add column if not exists budget_left integer,
  add column if not exists budget_day date,
  add column if not exists credit_pool integer not null default 0,
  add column if not exists last_save_at timestamptz;

create table if not exists zp_private.forged_receipts (
  receipt_hash text primary key,            -- sha256(originalJson || '.' || signature), hex
  user_id uuid not null references auth.users(id) on delete cascade,
  sku text not null,
  coins integer not null,
  reason text not null,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);
-- ledger credits already counted by the save guard (exact, no timestamp races between a purchase and a save)
create table if not exists zp_private.ledger_counted (
  ledger_id bigint primary key,
  user_id uuid not null,
  counted_at timestamptz not null default now()
);
revoke all on zp_private.ledger_counted from public, anon, authenticated;

create index if not exists forged_receipts_pending on zp_private.forged_receipts(user_id) where applied_at is null;
revoke all on zp_private.forged_receipts from public, anon, authenticated;

update public.reward_config
   set value = value || '{"budget_daily": 1000, "budget_bank_days": 3, "legacy_slack": 25000,
                          "max_cases": 40, "penalize_forged": true}'::jsonb,
       updated_at = now()
 where key = 'anticheat';

-- ---------------------------------------------------------------------------
-- Worker: a definitively rejected receipt (signature / package / sku / state / reused token)
-- ---------------------------------------------------------------------------
create or replace function public.zp_srv_flag_receipt(
  p_token text, p_user uuid, p_sku text, p_reason text, p_receipt_hash text
) returns json language plpgsql security definer set search_path = public, zp_private as $$
declare
  v_coins int := case p_sku when 'coins_500' then 500 when 'coins_1500' then 1500
                          when 'coins_4000' then 4000 when 'coins_10000' then 10000 end;
  c jsonb := zp_private.cfg('anticheat');
  n int := 0;
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  if v_coins is null or p_user is null or coalesce(p_receipt_hash, '') !~ '^[0-9a-f]{64}$' then
    return json_build_object('ok', false, 'error', 'bad_request');
  end if;
  if not exists (select 1 from auth.users where id = p_user) then return json_build_object('ok', false, 'error', 'no_user'); end if;
  if coalesce((c->>'penalize_forged')::boolean, true) then
    insert into zp_private.forged_receipts(receipt_hash, user_id, sku, coins, reason)
    values (p_receipt_hash, p_user, p_sku, v_coins, left(coalesce(p_reason, 'rejected'), 40))
    on conflict (receipt_hash) do nothing;
    get diagnostics n = row_count;
  end if;
  insert into zp_private.ac_events(user_id, kind, detail)
  values (p_user, 'forged_receipt', jsonb_build_object('sku', p_sku, 'reason', p_reason, 'penalized', n > 0));
  return json_build_object('ok', true, 'penalized', n > 0);
end $$;

revoke all on function public.zp_srv_flag_receipt(text, uuid, text, text, text) from public;
-- anon may call it only because the Worker uses the public key; the ADMIN_TOKEN check guards it.
grant execute on function public.zp_srv_flag_receipt(text, uuid, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- game_saves guard (replaces the 004 version + the admin-panel additions that were live)
-- ---------------------------------------------------------------------------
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
end $$;

revoke all on function zp_private.game_saves_guard() from public, anon, authenticated;

-- Player diagnostics: also show today's remaining gameplay budget.
create or replace function public.zp_coin_status()
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); s int; st zp_private.ac_state;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select solved_count into s from game_saves where user_id = me;
  select * into st from zp_private.ac_state where user_id = me;
  return json_build_object('ok', true,
    'ledger_balance', (select coalesce(sum(delta), 0) from coin_ledger where user_id = me),
    'ceiling', (zp_private.coin_ceiling(me, coalesce(s, 0)))->'ceiling',
    'save_coins', (select coins from game_saves where user_id = me),
    'enforced', coalesce(st.enforced, false),
    'budget_left', st.budget_left);
end $$;

-- Worker /api/purchases/check (signed-out players): has this purchase token already been credited?
create or replace function public.zp_srv_purchase_used(p_token text, p_purchase_token text)
returns json language plpgsql stable security definer set search_path = public, zp_private as $$
begin
  if not zp_private.check_admin(p_token) then return json_build_object('ok', false, 'error', 'unauthorized'); end if;
  return json_build_object('ok', true,
    'used', exists (select 1 from public.myket_purchases where purchase_token = coalesce(p_purchase_token, '')));
end $$;
revoke all on function public.zp_srv_purchase_used(text, text) from public;
grant execute on function public.zp_srv_purchase_used(text, text) to anon, authenticated;
