-- rollback of 018_social_rooms.sql. APK 1.3.3 then shows the calm «دوستان و اتاق بازی فعلاً در دسترس نیست»
-- message (the RPCs are gone); nothing else in the game depends on these objects.
-- Co-op coins already granted stay in public.coin_grants / coin_ledger (they were real grants).
begin;
drop function if exists public.zp_social_state();
drop function if exists public.zp_room_state(uuid, bigint);
drop function if exists public.zp_room_post(uuid, text, jsonb, text);
drop function if exists public.zp_room_start(uuid);
drop function if exists public.zp_room_invite(uuid, text);
drop function if exists public.zp_room_ready(uuid, boolean);
drop function if exists public.zp_room_leave(uuid);
drop function if exists public.zp_room_join(text);
drop function if exists public.zp_room_create(int);
drop function if exists public.zp_friend_remove(text);
drop function if exists public.zp_friend_respond(bigint, boolean);
drop function if exists public.zp_friend_invite(text);
drop function if exists zp_private.room_json(uuid, uuid, bigint);
drop function if exists zp_private.room_leave_all(uuid, uuid);
drop function if exists zp_private.room_expire(uuid);
drop function if exists zp_private.room_code();
drop table if exists public.room_invites;
drop table if exists public.room_events;
drop table if exists public.room_members;
drop table if exists public.game_rooms;
drop function if exists zp_private.are_friends(uuid, uuid);
drop table if exists public.friend_links;
drop function if exists zp_private.player_card(uuid);
drop function if exists zp_private.parse_player_no(text);
drop function if exists zp_private.my_player_no(uuid);
drop trigger if exists profiles_player_no on public.profiles;
drop function if exists zp_private.profiles_player_no();
drop function if exists zp_private.new_player_no();
drop index if exists public.profiles_player_no_key;
alter table public.profiles drop column if exists player_no;
delete from public.reward_config where key = 'social';
commit;
