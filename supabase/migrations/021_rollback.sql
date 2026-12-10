-- rollback of 021_clubs.sql. APK 1.3.3 then shows the calm «باشگاه‌ها فعلاً در دسترس نیست» message; nothing else
-- depends on these objects. Club data is deleted with the tables.
begin;
drop function if exists public.zp_club_update(text, boolean);
drop function if exists public.zp_club_kick(text);
drop function if exists public.zp_club_respond(bigint, boolean);
drop function if exists public.zp_club_invite(text);
drop function if exists public.zp_club_leave();
drop function if exists public.zp_club_join(text);
drop function if exists public.zp_club_create(text, text, boolean);
drop function if exists public.zp_club_view(text);
drop function if exists public.zp_club_state();
drop function if exists zp_private.club_state_json(uuid);
drop function if exists zp_private.club_guard(uuid, text, int);
drop function if exists zp_private.club_members_json(uuid, uuid);
drop function if exists zp_private.club_card(uuid);
drop function if exists zp_private.club_name_problem(text);
drop function if exists zp_private.parse_club_no(text);
drop function if exists zp_private.new_club_no();
drop function if exists zp_private.tehran_day_start();
drop table if exists zp_private.club_creates;
drop table if exists zp_private.club_joins;
drop table if exists public.club_invites;
drop table if exists public.club_members;
drop table if exists public.clubs;
delete from public.reward_config where key = 'clubs';
commit;
