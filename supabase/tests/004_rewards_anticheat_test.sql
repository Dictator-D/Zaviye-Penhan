-- Live regression test for 004_rewards_anticheat.sql with two throwaway users (everything rolled back).
-- Run with psql as postgres:  psql "$DB_URL" -v admin_token="$ADMIN_TOKEN" -f supabase/tests/004_rewards_anticheat_test.sql
-- Expected (2026-12-09 run): u1_ok ok/50, u1_dup duplicate, u2_exhausted invalid_code, u2_rate rate_limited,
-- tg_grant ok/100, tg_grant_again duplicate, tg_link_u2_same_tg tg_already_used, buy1_other token_used,
-- ad2_capped allowed=false, save_clamped coins = ceiling (not 999999), save_neg 0, u2_legacy_save not clamped.

begin;
insert into auth.users(id, instance_id, aud, role, email, created_at, updated_at) values
 ('11111111-aaaa-4aaa-8aaa-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zp-throwaway-1@test.invalid',now(),now()),
 ('11111111-aaaa-4aaa-8aaa-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','zp-throwaway-2@test.invalid',now(),now());
create temp table r(step text, v json) on commit drop;
grant all on r to authenticated;
insert into r select 'mk', zp_private.create_gift_code('ZPTEST-THROW-0001', 50, 1, now()+interval '1 day', 'تست', 'throwaway test');
insert into r select 'mk_admin_bad', public.zp_admin_create_gift_code('wrong-token-xxxxxxxxxx','ZPTESTX12345',10,1);
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000001","role":"authenticated"}';

insert into r select 'u1_wrong', public.zp_redeem_gift_code('NOPE-NOPE-NOPE');
insert into r select 'u1_ok', public.zp_redeem_gift_code('zptest throw 0001');
insert into r select 'u1_dup', public.zp_redeem_gift_code('ZPTEST-THROW-0001');
insert into r select 'u1_claim', public.zp_claim_coin_grants();
insert into r select 'u1_claim2', public.zp_claim_coin_grants();

reset role;
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000002","role":"authenticated"}';

insert into r select 'u2_exhausted', public.zp_redeem_gift_code('ZPTEST-THROW-0001');
insert into r select 'u2_w'||g, public.zp_redeem_gift_code('BADCODE'||g||'XYZ') from generate_series(1,7) g;
insert into r select 'u2_rate', public.zp_redeem_gift_code('ZPTEST-THROW-0001');

reset role;
insert into r select 'tg_cfg', public.zp_srv_set_telegram_config(:'admin_token', '{"enabled":true,"channel":"zp_test_ch","bot":"zp_test_bot","reward":100,"evil":1}');
insert into r select 'tg_cfg_bad', public.zp_srv_set_telegram_config('nope-nope-nope-nope', '{"enabled":false}');
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000001","role":"authenticated"}';

insert into r select 'u1_tgcfg', public.zp_reward_config();
insert into r select 'u1_tgstart', public.zp_telegram_link_start();

reset role;
insert into r select 'tg_link', public.zp_srv_telegram_link(:'admin_token', (select v->>'code' from r where step='u1_tgstart'), 777001);
insert into r select 'tg_link_reuse', public.zp_srv_telegram_link(:'admin_token', (select v->>'code' from r where step='u1_tgstart'), 777001);
insert into r select 'tg_grant', public.zp_srv_channel_grant(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000001', 777001);
insert into r select 'tg_grant_again', public.zp_srv_channel_grant(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000001', 777001);
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000002","role":"authenticated"}';

insert into r select 'u2_tgstart', public.zp_telegram_link_start();

reset role;
insert into r select 'tg_link_u2_same_tg', public.zp_srv_telegram_link(:'admin_token', (select v->>'code' from r where step='u2_tgstart'), 777001);
insert into r select 'tg_grant_u2_unlinked', public.zp_srv_channel_grant(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000002', 777001);
insert into r select 'tg_cfg_off', public.zp_srv_set_telegram_config(:'admin_token', '{"enabled":false,"channel":"","bot":""}');
insert into r select 'buy1', public.zp_srv_record_purchase(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000001', 'zp-throwaway-token-1', 'ZPTHROW-ORD-1', 'coins_500', now());
insert into r select 'buy1_dup', public.zp_srv_record_purchase(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000001', 'zp-throwaway-token-1', 'ZPTHROW-ORD-1', 'coins_500', now());
insert into r select 'buy1_other', public.zp_srv_record_purchase(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000002', 'zp-throwaway-token-1', 'ZPTHROW-ORD-1', 'coins_500', now());
insert into r select 'buy_badsku', public.zp_srv_record_purchase(:'admin_token', '11111111-aaaa-4aaa-8aaa-000000000001', 'zp-throwaway-token-2', 'ZPTHROW-ORD-2', 'coins_99999', now());
insert into r select 'buy_badtok', public.zp_srv_record_purchase('bad-bad-bad-bad-bad', '11111111-aaaa-4aaa-8aaa-000000000001', 'zp-throwaway-token-3', 'x', 'coins_500', now());
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000001","role":"authenticated"}';

insert into r select 'u1_claim_tg', public.zp_claim_coin_grants();
insert into r select 'ad1', public.zp_ad_reward('rewarded_double_chest', 'nonceAAAA0001', 150);
insert into r select 'ad1_dup', public.zp_ad_reward('rewarded_double_chest', 'nonceAAAA0001', 150);
insert into r select 'ad2_capped', public.zp_ad_reward('rewarded_double_chest', 'nonceAAAA0002', 150);
insert into r select 'ad_bad', public.zp_ad_reward('evil', 'nonceAAAA0003', 999);
insert into r select 'adq', public.zp_ad_quota();
insert into r select 'spend', public.zp_record_spends('[{"id":"spendAAAA001","amount":40,"reason":"focus"},{"id":"spendAAAA001","amount":40,"reason":"focus"},{"id":"spendAAAA002","amount":150,"reason":"wheel_spin"},{"id":"x","amount":5}]'::jsonb);
insert into public.game_saves(user_id, save_data, coins, solved_count) values ('11111111-aaaa-4aaa-8aaa-000000000001', '{"coins":999999,"acv":1}', 999999, 2);
insert into r select 'save_clamped', (select json_build_object('coins', coins, 'json', save_data->'coins') from game_saves where user_id = auth.uid());
update public.game_saves set coins = 300, save_data = '{"coins":300,"acv":1}' where user_id = auth.uid();
insert into r select 'save_ok', (select json_build_object('coins', coins) from game_saves where user_id = auth.uid());
update public.game_saves set coins = -5, save_data = '{"coins":-5,"acv":1}' where user_id = auth.uid();
insert into r select 'save_neg', (select json_build_object('coins', coins, 'json', save_data->'coins') from game_saves where user_id = auth.uid());
insert into r select 'status', public.zp_coin_status();
insert into r select 'ledger_read_own', (select json_agg(json_build_object('d',delta,'r',reason)) from coin_ledger);

reset role;
set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-aaaa-4aaa-8aaa-000000000002","role":"authenticated"}';

insert into public.game_saves(user_id, save_data, coins, solved_count) values ('11111111-aaaa-4aaa-8aaa-000000000002', '{"coins":888888}', 888888, 0);
insert into r select 'u2_legacy_save', (select json_build_object('coins', coins) from game_saves where user_id = auth.uid());
insert into r select 'u2_ledger_sees', (select json_build_object('n', count(*)) from coin_ledger);

reset role;
insert into r select 'events', (select json_agg(json_build_object('k',kind,'u',right(user_id::text,1),'d',detail->'ceiling')) from zp_private.ac_events where user_id in ('11111111-aaaa-4aaa-8aaa-000000000001','11111111-aaaa-4aaa-8aaa-000000000002'));
insert into r select 'notif', (select json_agg(title) from notifications where user_id='11111111-aaaa-4aaa-8aaa-000000000001');
select json_object_agg(step, v) from r;
rollback; -- nothing is kept

