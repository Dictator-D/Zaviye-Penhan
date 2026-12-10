-- rollback of 014_server_rewards.sql: removes the server chest / wheel claims.
-- APK 1.3.2 then gets {error} from the missing RPCs and falls back to its local chest / wheel (offline behaviour).
-- Coins already credited by 014 stay in public.coin_ledger (ref_key rw:<id>); they were real claims.
begin;
drop function if exists public.zp_claim_daily_chest(text, integer);
drop function if exists public.zp_spin_wheel(text, text);
drop function if exists zp_private.next_tehran_midnight_ms();
drop table if exists zp_private.reward_claims;
drop table if exists zp_private.reward_state;
delete from public.reward_config where key = 'srv_rewards';
commit;
