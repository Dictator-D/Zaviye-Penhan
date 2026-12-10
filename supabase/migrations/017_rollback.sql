-- rollback of 017_case_skip_ads.sql. APK 1.3.3 then gets an error from zp_skip_case and shows the calm
-- "try later" message; ads already watched stay counted in public.ad_rewards (0 coins).
begin;
drop function if exists public.zp_skip_case(int, text[]);
drop table if exists zp_private.case_skip_nonces;
drop table if exists zp_private.case_skips;
update public.reward_config set value = value #- '{caps,rewarded_skip_case}' where key = 'ads';
commit;
