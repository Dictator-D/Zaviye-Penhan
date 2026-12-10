-- rollback of 020_player_view.sql (APK 1.3.3 then shows the calm «فعلاً در دسترس نیست» on a profile lookup)
begin;
drop function if exists public.zp_view_player(text);
commit;
