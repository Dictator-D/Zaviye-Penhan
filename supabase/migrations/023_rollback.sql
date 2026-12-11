-- rollback of 023_challenges.sql. APK 1.3.3 then shows «چالش‌ها فعلاً در دسترس نیست». Coins already granted for
-- confirmed successes stay in public.coin_grants / coin_ledger (they were real grants).
begin;
drop function if exists public.zp_challenge_finish(uuid, text, int, int, int);
drop function if exists public.zp_challenge_start(text, text);
drop function if exists public.zp_challenge_list();
drop function if exists zp_private.challenge_attempt_json(public.challenge_attempts, jsonb);
drop function if exists zp_private.challenge_lock(uuid, jsonb);
drop function if exists zp_private.challenge_period(text);
drop function if exists zp_private.challenge_def(text);
drop table if exists public.challenge_progress;
drop table if exists public.challenge_attempts;
delete from public.reward_config where key = 'challenges';
commit;
