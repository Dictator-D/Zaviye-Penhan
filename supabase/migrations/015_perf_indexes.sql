-- «زاویه پنهان» 015 — server performance (2026-12-10). Server only; no function bodies, no data, no grants change.
--
-- Measured before (DB-side, per call): every player RPC < 3 ms; the database is tiny (15 MB) and not the bottleneck.
-- This migration only adds user-keyed indexes so that the per-user lookups that today fall back to a sequential scan
-- (admin user detail / sync, referral + grant checks, purchase history, redemption history) stay index-only as the
-- player base grows, then refreshes planner statistics.
--
-- Each CREATE INDEX CONCURRENTLY must run as its own statement OUTSIDE a transaction (no table lock, no downtime).
-- Rollback: 015_rollback.sql (DROP INDEX CONCURRENTLY … ; nothing else to undo).

create index concurrently if not exists coin_grants_user_id_id on public.coin_grants (user_id, id);
create index concurrently if not exists myket_purchases_user_verified on public.myket_purchases (user_id, verified_at desc);
create index concurrently if not exists gift_redemptions_user_created on public.gift_redemptions (user_id, created_at desc);
create index concurrently if not exists ad_rewards_user_created on public.ad_rewards (user_id, created_at desc);

-- planner statistics + dead-tuple cleanup (VACUUM must also run outside a transaction, one table per statement)
vacuum (analyze) public.game_saves;
vacuum (analyze) public.notifications;
vacuum (analyze) public.coin_grants;
vacuum (analyze) public.coin_ledger;
vacuum (analyze) public.ad_rewards;
vacuum (analyze) public.gift_codes;
vacuum (analyze) public.profiles;
vacuum (analyze) zp_private.ac_state;
vacuum (analyze) zp_private.reward_claims;
vacuum (analyze) zp_private.redeem_attempts;
vacuum (analyze) zp_private.integrity_reports;
vacuum (analyze) zp_private.active_days;
vacuum (analyze) zp_private.forged_receipts;
vacuum (analyze) zp_private.admin_events;
vacuum (analyze) zp_private.admins;
