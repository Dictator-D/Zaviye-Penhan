-- «زاویه پنهان» 020 — view another player's profile by numeric id (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   public.zp_view_player(p_player_no text) -> { ok, player: {no, name, avatar, photo_path}, stats: {xp, solved, stars},
--                                                friend: none|friends|pending_out|pending_in|rejected_out, me: bool }
--   Signed-in players only, 30 lookups / minute. Shows only what a friend card already shows plus three public
--   numbers of the cloud save (xp, solved cases, stars). No e-mail, no ids, no dates.
--   refusals: invalid_id | not_found | rate_limited | disabled | not_authenticated (+ 009 security gate)
-- Old APKs never call it. Rollback: 020_rollback.sql.
begin;

create or replace function public.zp_view_player(p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
  n bigint := zp_private.parse_player_no(p_player_no);
  other uuid;
  sv record;
  rel text := 'none';
  l public.friend_links;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  if zp_private.rl_hit('pv:' || me, 60, 30) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  select greatest(coalesce(case when (g.save_data->>'xp') ~ '^[0-9]{1,9}$' then (g.save_data->>'xp')::int end, 0), 0) xp,
         greatest(coalesce(g.solved_count, 0), 0) solved, greatest(coalesce(g.stars_total, 0), 0) stars
    into sv from public.game_saves g where g.user_id = other;
  if other <> me then
    if zp_private.are_friends(me, other) then rel := 'friends';
    else
      select * into l from public.friend_links where from_user = me and to_user = other;
      if found and l.status = 'pending' then rel := 'pending_out';
      elsif found and l.status = 'rejected' then rel := 'rejected_out';
      else
        select * into l from public.friend_links where from_user = other and to_user = me and status = 'pending';
        if found then rel := 'pending_in'; end if;
      end if;
    end if;
  end if;
  return json_build_object('ok', true, 'player', zp_private.player_card(other), 'me', other = me, 'friend', rel,
    'stats', json_build_object('xp', least(coalesce(sv.xp, 0), 10000000), 'solved', least(coalesce(sv.solved, 0), 100000),
                               'stars', least(coalesce(sv.stars, 0), 300000)));
end $$;

revoke all on function public.zp_view_player(text) from public, anon;
grant execute on function public.zp_view_player(text) to authenticated;

commit;
