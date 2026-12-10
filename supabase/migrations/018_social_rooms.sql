-- 018: 1.3.3 social — numeric player ID, friends (invite by ID), light co-op game rooms.
--
-- Everything is server-authoritative and reached only through SECURITY DEFINER RPCs (tables have RLS on
-- and no policies). Live sync = clients poll zp_room_state() and nudge each other over a Supabase
-- Realtime *broadcast* channel (no table is published; a nudge only makes the others poll sooner).
--
--   profiles.player_no          8-digit random unique id (10000000..99999999), shown as «۱۲۳۴ ۵۶۷۸»
--   public.friend_links         from -> to, status pending|accepted|rejected (one row per ordered pair)
--   public.game_rooms           5-char code (never 6 chars: no clash with referral codes), 2–4 players
--   public.room_members         presence (last_seen), ready flag, left_at
--   public.room_events          shared question / verdict feed (idempotent per nonce)
--   public.room_invites         friend -> friend room invite
--
-- Economy: a co-op solve grants each member a small bonus through public.coin_grants (ledger + save
-- ceiling apply as for every grant), at most reward_config.social.coop_rewards_per_day per player/day.
-- Older apps (1.2.0–1.3.2) never call these functions; nothing they use changes.
begin;

insert into public.reward_config(key, value) values ('social', '{
  "max_friends": 100, "max_pending_out": 20, "invites_per_day": 30, "reject_cooldown_hours": 24,
  "room_creates_per_day": 15, "room_max_players": 4, "room_min_players": 2,
  "room_lobby_minutes": 30, "room_play_minutes": 120, "room_questions": 16,
  "room_post_min_seconds": 3, "presence_seconds": 25,
  "coop_reward_coins": 40, "coop_rewards_per_day": 3, "enabled": true
}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- numeric player id
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists player_no bigint;
create unique index if not exists profiles_player_no_key on public.profiles(player_no) where player_no is not null;

create or replace function zp_private.new_player_no() returns bigint
language plpgsql volatile security definer set search_path = public, zp_private as $$
declare n bigint; i int := 0;
begin
  loop
    n := 10000000 + floor(random() * 90000000)::bigint;
    exit when not exists (select 1 from public.profiles where player_no = n);
    i := i + 1;
    if i > 50 then raise exception 'player_no_exhausted'; end if;
  end loop;
  return n;
end $$;

create or replace function zp_private.profiles_player_no() returns trigger
language plpgsql security definer set search_path = public, zp_private as $$
begin
  if new.player_no is null then new.player_no := zp_private.new_player_no(); end if;
  return new;
end $$;
drop trigger if exists profiles_player_no on public.profiles;
create trigger profiles_player_no before insert on public.profiles
  for each row execute function zp_private.profiles_player_no();

do $$
declare r record;
begin
  for r in select id from public.profiles where player_no is null loop
    update public.profiles set player_no = zp_private.new_player_no() where id = r.id;
  end loop;
end $$;

-- the id of the signed-in player (assigned on the fly if the profile row predates this migration)
create or replace function zp_private.my_player_no(p_me uuid) returns bigint
language plpgsql security definer set search_path = public, zp_private as $$
declare n bigint;
begin
  select player_no into n from public.profiles where id = p_me;
  if not found then return null; end if;
  if n is null then
    update public.profiles set player_no = zp_private.new_player_no() where id = p_me and player_no is null
      returning player_no into n;
    if n is null then select player_no into n from public.profiles where id = p_me; end if;
  end if;
  return n;
end $$;

-- "1234 5678", Persian digits, spaces, dashes → bigint (null when it is not exactly 8 digits)
create or replace function zp_private.parse_player_no(p text) returns bigint
language sql immutable set search_path = zp_private as $$
  select case when d ~ '^[1-9][0-9]{7}$' then d::bigint end
  from (select regexp_replace(translate(coalesce(p, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'), '[\s\-_.]', '', 'g') d) x
$$;

create or replace function zp_private.player_card(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('no', p.player_no, 'name', p.display_name, 'avatar', p.avatar_id, 'photo_path', p.avatar_path)
  from public.profiles p where p.id = p_user
$$;

-- ---------------------------------------------------------------------------
-- friends
-- ---------------------------------------------------------------------------
create table if not exists public.friend_links (
  id bigserial primary key,
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (from_user, to_user),
  check (from_user <> to_user)
);
create index if not exists friend_links_to on public.friend_links(to_user, status);
alter table public.friend_links enable row level security;

create or replace function zp_private.are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friend_links where status = 'accepted'
    and ((from_user = a and to_user = b) or (from_user = b and to_user = a)))
$$;

create or replace function public.zp_friend_invite(p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid();
  c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
  n bigint := zp_private.parse_player_no(p_player_no);
  other uuid;
  mine public.friend_links;
  theirs public.friend_links;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  if zp_private.rl_hit('fr:' || me, 60, 10) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if other = me then return json_build_object('ok', false, 'error', 'self'); end if;
  -- one lock per pair (both directions) so two crossing invites cannot race
  perform pg_advisory_xact_lock(hashtextextended('zp_fr:' || least(me::text, other::text) || greatest(me::text, other::text), 0));
  if zp_private.are_friends(me, other) then return json_build_object('ok', false, 'error', 'already_friends'); end if;
  select * into theirs from public.friend_links where from_user = other and to_user = me;
  if found and theirs.status = 'pending' then
    -- they already invited me: inviting back accepts
    update public.friend_links set status = 'accepted', updated_at = now() where id = theirs.id;
    return json_build_object('ok', true, 'status', 'accepted', 'friend', zp_private.player_card(other));
  end if;
  select * into mine from public.friend_links where from_user = me and to_user = other;
  if found and mine.status = 'pending' then return json_build_object('ok', false, 'error', 'already_pending'); end if;
  if found and mine.status = 'rejected'
     and mine.updated_at > now() - make_interval(hours => coalesce((c->>'reject_cooldown_hours')::int, 24)) then
    return json_build_object('ok', false, 'error', 'recently_rejected');
  end if;
  if (select count(*) from public.friend_links where status = 'accepted' and (from_user = me or to_user = me))
     >= coalesce((c->>'max_friends')::int, 100) then
    return json_build_object('ok', false, 'error', 'friends_full');
  end if;
  if (select count(*) from public.friend_links where from_user = me and status = 'pending')
     >= coalesce((c->>'max_pending_out')::int, 20) then
    return json_build_object('ok', false, 'error', 'too_many_pending');
  end if;
  if zp_private.rl_hit('frd:' || me, 86400, coalesce((c->>'invites_per_day')::int, 30)) then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;
  insert into public.friend_links(from_user, to_user, status) values (me, other, 'pending')
  on conflict (from_user, to_user) do update set status = 'pending', created_at = now(), updated_at = now();
  return json_build_object('ok', true, 'status', 'pending', 'friend', zp_private.player_card(other));
end $$;

create or replace function public.zp_friend_respond(p_link_id bigint, p_accept boolean) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); l public.friend_links; c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('frr:' || me, 60, 30) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select * into l from public.friend_links where id = p_link_id and to_user = me for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if l.status <> 'pending' then return json_build_object('ok', true, 'status', l.status); end if; -- idempotent
  if p_accept and (select count(*) from public.friend_links where status = 'accepted' and (from_user = me or to_user = me))
     >= coalesce((c->>'max_friends')::int, 100) then
    return json_build_object('ok', false, 'error', 'friends_full');
  end if;
  update public.friend_links set status = case when p_accept then 'accepted' else 'rejected' end, updated_at = now()
   where id = l.id;
  return json_build_object('ok', true, 'status', case when p_accept then 'accepted' else 'rejected' end,
    'friend', zp_private.player_card(l.from_user));
end $$;

-- removes a friend or withdraws my pending invite (by their player id)
create or replace function public.zp_friend_remove(p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); other uuid; n bigint := zp_private.parse_player_no(p_player_no);
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  if zp_private.rl_hit('frx:' || me, 60, 20) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  delete from public.friend_links
   where (from_user = me and to_user = other) or (from_user = other and to_user = me and status = 'accepted');
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- rooms
-- ---------------------------------------------------------------------------
create table if not exists public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-HJ-NP-Z2-9]{5}$'),
  host uuid not null references auth.users(id) on delete cascade,
  case_id int not null check (case_id between 1 and 100000),
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished', 'closed')),
  q_used int not null default 0,
  q_max int not null default 16,
  solved boolean not null default false,
  solved_by uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create unique index if not exists game_rooms_live_code on public.game_rooms(code) where status in ('lobby', 'playing');
create index if not exists game_rooms_expiry on public.game_rooms(expires_at) where status in ('lobby', 'playing');
alter table public.game_rooms enable row level security;

create table if not exists public.room_members (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  ready boolean not null default false,
  left_at timestamptz,
  primary key (room_id, user_id)
);
create index if not exists room_members_user on public.room_members(user_id) where left_at is null;
alter table public.room_members enable row level security;

create table if not exists public.room_events (
  id bigserial primary key,
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  user_id uuid,
  kind text not null check (kind in ('join', 'leave', 'start', 'question', 'verdict', 'solved', 'closed', 'host')),
  body jsonb not null default '{}'::jsonb,
  nonce text,
  created_at timestamptz not null default now()
);
create index if not exists room_events_room on public.room_events(room_id, id);
create unique index if not exists room_events_nonce on public.room_events(room_id, nonce) where nonce is not null;
alter table public.room_events enable row level security;

create table if not exists public.room_invites (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  from_user uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (room_id, to_user)
);
create index if not exists room_invites_to on public.room_invites(to_user);
alter table public.room_invites enable row level security;

create or replace function zp_private.room_code() returns text
language plpgsql volatile set search_path = public, zp_private as $$
declare a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; s text; i int; tries int := 0;
begin
  loop
    s := '';
    for i in 1..5 loop s := s || substr(a, 1 + floor(random() * length(a))::int, 1); end loop;
    exit when not exists (select 1 from public.game_rooms where code = s and status in ('lobby', 'playing'));
    tries := tries + 1;
    if tries > 40 then raise exception 'room_code_exhausted'; end if;
  end loop;
  return s;
end $$;

-- closes expired rooms (lazy; called from create/join/state)
create or replace function zp_private.room_expire(p_room uuid default null) returns void
language plpgsql security definer set search_path = public, zp_private as $$
begin
  update public.game_rooms set status = 'closed', updated_at = now(), version = version + 1
   where status in ('lobby', 'playing') and expires_at < now() and (p_room is null or id = p_room);
end $$;

-- leaves every live room I am in (except p_keep); host moves to the earliest remaining member; empty room closes
create or replace function zp_private.room_leave_all(p_me uuid, p_keep uuid default null) returns void
language plpgsql security definer set search_path = public, zp_private as $$
declare r record; nh uuid;
begin
  for r in select m.room_id, g.host, g.status from public.room_members m join public.game_rooms g on g.id = m.room_id
            where m.user_id = p_me and m.left_at is null and (p_keep is null or m.room_id <> p_keep) for update of g loop
    update public.room_members set left_at = now(), ready = false where room_id = r.room_id and user_id = p_me;
    insert into public.room_events(room_id, user_id, kind) values (r.room_id, p_me, 'leave');
    if r.status in ('lobby', 'playing') then
      select user_id into nh from public.room_members where room_id = r.room_id and left_at is null order by joined_at limit 1;
      if nh is null then
        update public.game_rooms set status = 'closed', updated_at = now(), version = version + 1 where id = r.room_id;
      elsif r.host = p_me then
        update public.game_rooms set host = nh, updated_at = now(), version = version + 1 where id = r.room_id;
        insert into public.room_events(room_id, user_id, kind) values (r.room_id, nh, 'host');
      else
        update public.game_rooms set updated_at = now(), version = version + 1 where id = r.room_id;
      end if;
    end if;
  end loop;
end $$;

create or replace function zp_private.room_json(p_room uuid, p_me uuid, p_since bigint) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare g public.game_rooms; c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
  pres int := coalesce((c->>'presence_seconds')::int, 25);
begin
  select * into g from public.game_rooms where id = p_room;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  return json_build_object(
    'ok', true,
    'room', json_build_object('id', g.id, 'code', g.code, 'case_id', g.case_id, 'status', g.status,
      'host_no', (select player_no from public.profiles where id = g.host), 'is_host', g.host = p_me,
      'q_used', g.q_used, 'q_max', g.q_max, 'solved', g.solved, 'version', g.version,
      'expires_in', greatest(0, extract(epoch from (g.expires_at - now()))::int)),
    'me_no', (select player_no from public.profiles where id = p_me),
    'members', coalesce((select json_agg(zp_private.player_card(m.user_id) || jsonb_build_object(
        'ready', m.ready, 'host', m.user_id = g.host, 'me', m.user_id = p_me,
        'online', m.last_seen > now() - make_interval(secs => pres)) order by m.joined_at)
      from public.room_members m where m.room_id = g.id and m.left_at is null), '[]'::json),
    'events', coalesce((select json_agg(json_build_object('id', e.id, 'kind', e.kind, 'body', e.body,
        'by', (select player_no from public.profiles where id = e.user_id), 'at', (extract(epoch from e.created_at) * 1000)::bigint) order by e.id)
      from (select * from public.room_events where room_id = g.id and id > coalesce(p_since, 0) order by id limit 80) e), '[]'::json)
  );
end $$;

create or replace function public.zp_room_create(p_case_id int) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb); rid uuid;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if p_case_id is null or p_case_id < 1 or p_case_id > 100000 then return json_build_object('ok', false, 'error', 'bad_case'); end if;
  if zp_private.rl_hit('rc:' || me, 60, 4) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  if zp_private.rl_hit('rcd:' || me, 86400, coalesce((c->>'room_creates_per_day')::int, 15)) then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_room_user:' || me::text, 0));
  perform zp_private.my_player_no(me);
  perform zp_private.room_expire();
  perform zp_private.room_leave_all(me);
  insert into public.game_rooms(code, host, case_id, q_max, expires_at)
  values (zp_private.room_code(), me, p_case_id, coalesce((c->>'room_questions')::int, 16),
          now() + make_interval(mins => coalesce((c->>'room_lobby_minutes')::int, 30)))
  returning id into rid;
  insert into public.room_members(room_id, user_id) values (rid, me);
  insert into public.room_events(room_id, user_id, kind) values (rid, me, 'join');
  return zp_private.room_json(rid, me, 0);
end $$;

create or replace function public.zp_room_join(p_code text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
  k text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')); g public.game_rooms; cnt int; was boolean;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if k !~ '^[A-HJ-NP-Z2-9]{5}$' then return json_build_object('ok', false, 'error', 'bad_code'); end if;
  if zp_private.rl_hit('rj:' || me, 60, 12) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_room_user:' || me::text, 0)); -- user lock first (same order as create/leave)
  perform zp_private.room_expire();
  select * into g from public.game_rooms where code = k and status in ('lobby', 'playing') for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  perform zp_private.my_player_no(me);
  select (left_at is null) into was from public.room_members where room_id = g.id and user_id = me;
  if coalesce(was, false) then
    update public.room_members set last_seen = now() where room_id = g.id and user_id = me;
    return zp_private.room_json(g.id, me, 0); -- already inside (reconnect): idempotent
  end if;
  if g.status = 'playing' and was is null then return json_build_object('ok', false, 'error', 'started'); end if;
  select count(*) into cnt from public.room_members where room_id = g.id and left_at is null;
  if cnt >= coalesce((c->>'room_max_players')::int, 4) then return json_build_object('ok', false, 'error', 'full'); end if;
  perform zp_private.room_leave_all(me, g.id);
  insert into public.room_members(room_id, user_id) values (g.id, me)
  on conflict (room_id, user_id) do update set left_at = null, ready = false, last_seen = now();
  delete from public.room_invites where room_id = g.id and to_user = me;
  insert into public.room_events(room_id, user_id, kind) values (g.id, me, 'join');
  update public.game_rooms set updated_at = now(), version = version + 1,
         expires_at = greatest(expires_at, now() + make_interval(mins => coalesce((c->>'room_lobby_minutes')::int, 30)))
   where id = g.id and status = 'lobby';
  return zp_private.room_json(g.id, me, 0);
end $$;

create or replace function public.zp_room_leave(p_room uuid) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid();
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_room_user:' || me::text, 0));
  if p_room is null then perform zp_private.room_leave_all(me);
  else
    perform 1 from public.room_members where room_id = p_room and user_id = me and left_at is null;
    if found then perform zp_private.room_leave_all(me, null); end if;
  end if;
  return json_build_object('ok', true);
end $$;

create or replace function public.zp_room_ready(p_room uuid, p_ready boolean) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid();
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('rr:' || me, 60, 40) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  update public.room_members m set ready = coalesce(p_ready, false), last_seen = now()
   from public.game_rooms g
   where m.room_id = p_room and m.user_id = me and m.left_at is null and g.id = m.room_id and g.status = 'lobby';
  if not found then return json_build_object('ok', false, 'error', 'not_in_lobby'); end if;
  update public.game_rooms set version = version + 1, updated_at = now() where id = p_room;
  return zp_private.room_json(p_room, me, null);
end $$;

create or replace function public.zp_room_invite(p_room uuid, p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); n bigint := zp_private.parse_player_no(p_player_no); other uuid; g public.game_rooms;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  if zp_private.rl_hit('ri:' || me, 60, 15) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select * into g from public.game_rooms where id = p_room and status = 'lobby';
  if not found then return json_build_object('ok', false, 'error', 'not_in_lobby'); end if;
  perform 1 from public.room_members where room_id = p_room and user_id = me and left_at is null;
  if not found then return json_build_object('ok', false, 'error', 'not_member'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if other = me then return json_build_object('ok', false, 'error', 'self'); end if;
  if not zp_private.are_friends(me, other) then return json_build_object('ok', false, 'error', 'not_friends'); end if;
  perform 1 from public.room_members where room_id = p_room and user_id = other and left_at is null;
  if found then return json_build_object('ok', false, 'error', 'already_in_room'); end if;
  insert into public.room_invites(room_id, to_user, from_user) values (p_room, other, me)
  on conflict (room_id, to_user) do nothing;
  if not found then return json_build_object('ok', false, 'error', 'already_invited'); end if;
  return json_build_object('ok', true);
end $$;

create or replace function public.zp_room_start(p_room uuid) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb); g public.game_rooms; n int; nr int;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  select * into g from public.game_rooms where id = p_room for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if g.status = 'playing' then return zp_private.room_json(p_room, me, null); end if; -- double tap: idempotent
  if g.status <> 'lobby' then return json_build_object('ok', false, 'error', 'not_in_lobby'); end if;
  if g.host <> me then return json_build_object('ok', false, 'error', 'not_host'); end if;
  select count(*), count(*) filter (where ready or user_id = me) into n, nr
    from public.room_members where room_id = p_room and left_at is null;
  if n < coalesce((c->>'room_min_players')::int, 2) then return json_build_object('ok', false, 'error', 'need_players'); end if;
  if nr < n then return json_build_object('ok', false, 'error', 'not_ready'); end if;
  update public.game_rooms set status = 'playing', updated_at = now(), version = version + 1,
         expires_at = now() + make_interval(mins => coalesce((c->>'room_play_minutes')::int, 120))
   where id = p_room;
  delete from public.room_invites where room_id = p_room;
  insert into public.room_events(room_id, user_id, kind) values (p_room, me, 'start');
  return zp_private.room_json(p_room, me, null);
end $$;

-- a member posts one shared action: kind 'question' {q, a} or 'verdict' {text, solved, feedback}
create or replace function public.zp_room_post(p_room uuid, p_kind text, p_body jsonb, p_nonce text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb); g public.game_rooms;
  b jsonb; d text := zp_private.tehran_day()::text; r record; got int; amt int := coalesce((c->>'coop_reward_coins')::int, 40);
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if p_kind not in ('question', 'verdict') then return json_build_object('ok', false, 'error', 'bad_kind'); end if;
  if coalesce(p_nonce, '') !~ '^[A-Za-z0-9_-]{8,64}$' then return json_build_object('ok', false, 'error', 'bad_nonce'); end if;
  if exists (select 1 from public.room_events where room_id = p_room and nonce = p_nonce) then
    return zp_private.room_json(p_room, me, null); -- retry after a network drop: already applied
  end if;
  perform zp_private.room_expire(p_room);
  select * into g from public.game_rooms where id = p_room for update;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if g.status <> 'playing' then return json_build_object('ok', false, 'error', case when g.status = 'finished' then 'finished' else 'not_playing' end); end if;
  perform 1 from public.room_members where room_id = p_room and user_id = me and left_at is null;
  if not found then return json_build_object('ok', false, 'error', 'not_member'); end if;
  -- one shared action per member every few seconds (exact, per room) + a per-minute ceiling
  if exists (select 1 from public.room_events where room_id = p_room and user_id = me and kind in ('question', 'verdict')
              and created_at > now() - make_interval(secs => greatest(coalesce((c->>'room_post_min_seconds')::int, 3), 1)))
     or zp_private.rl_hit('rp:' || me, 60, 15) then
    return json_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if p_kind = 'question' then
    if g.q_used >= g.q_max then return json_build_object('ok', false, 'error', 'no_questions'); end if;
    b := jsonb_build_object('q', left(coalesce(p_body->>'q', ''), 200), 'a', left(coalesce(p_body->>'a', ''), 20),
                            'note', left(coalesce(p_body->>'note', ''), 240));
    if b->>'q' = '' then return json_build_object('ok', false, 'error', 'empty'); end if;
    insert into public.room_events(room_id, user_id, kind, body, nonce) values (p_room, me, 'question', b, p_nonce);
    update public.game_rooms set q_used = q_used + 1, updated_at = now(), version = version + 1 where id = p_room;
  else
    b := jsonb_build_object('text', left(coalesce(p_body->>'text', ''), 300), 'solved', coalesce((p_body->>'solved')::boolean, false),
                            'feedback', left(coalesce(p_body->>'feedback', ''), 400));
    if b->>'text' = '' then return json_build_object('ok', false, 'error', 'empty'); end if;
    insert into public.room_events(room_id, user_id, kind, body, nonce) values (p_room, me, 'verdict', b, p_nonce);
    if (b->>'solved')::boolean then
      update public.game_rooms set status = 'finished', solved = true, solved_by = me, updated_at = now(), version = version + 1
       where id = p_room;
      insert into public.room_events(room_id, user_id, kind, body) values (p_room, me, 'solved', '{}'::jsonb);
      -- co-op bonus for every member still in the room, capped per player per Tehran day (ledger via coin_grants)
      for r in select user_id from public.room_members where room_id = p_room and left_at is null loop
        select count(*) into got from public.coin_grants
         where user_id = r.user_id and reason = 'room_coop' and created_at >= (zp_private.tehran_day()::timestamp at time zone 'Asia/Tehran');
        if got < coalesce((c->>'coop_rewards_per_day')::int, 3) and amt > 0 then
          insert into public.coin_grants(user_id, amount, reason, ref_key)
          values (r.user_id, least(amt, 200), 'room_coop', 'room_coop:' || p_room::text || ':' || r.user_id::text)
          on conflict (ref_key) do nothing;
        end if;
      end loop;
    else
      update public.game_rooms set updated_at = now(), version = version + 1 where id = p_room;
    end if;
  end if;
  update public.room_members set last_seen = now() where room_id = p_room and user_id = me;
  return zp_private.room_json(p_room, me, null);
end $$;

-- poll + heartbeat: room snapshot with events after p_since
create or replace function public.zp_room_state(p_room uuid, p_since bigint default 0) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); live boolean;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('rs:' || me, 60, 90) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  perform zp_private.room_expire(p_room);
  update public.room_members set last_seen = now() where room_id = p_room and user_id = me and left_at is null
  returning true into live;
  if not coalesce(live, false) then return json_build_object('ok', false, 'error', 'not_member'); end if;
  return zp_private.room_json(p_room, me, p_since);
end $$;

-- everything the social screen shows: my id, friends, requests, room invites, my live room
create or replace function public.zp_social_state() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); c jsonb := coalesce(zp_private.cfg('social'), '{}'::jsonb);
  pres int := coalesce((c->>'presence_seconds')::int, 25); n bigint;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('ss:' || me, 60, 40) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  n := zp_private.my_player_no(me);
  if n is null then return json_build_object('ok', false, 'error', 'no_profile'); end if;
  perform zp_private.room_expire();
  return json_build_object(
    'ok', true,
    'me_no', n,
    'enabled', coalesce((c->>'enabled')::boolean, true),
    'friends', coalesce((select json_agg(zp_private.player_card(o.u) || jsonb_build_object('link', o.id,
        'online', exists (select 1 from public.room_members m where m.user_id = o.u and m.left_at is null and m.last_seen > now() - make_interval(secs => pres)))
        order by o.updated_at desc)
      from (select id, updated_at, case when from_user = me then to_user else from_user end u from public.friend_links
             where status = 'accepted' and (from_user = me or to_user = me)) o), '[]'::json),
    'incoming', coalesce((select json_agg(zp_private.player_card(l.from_user) || jsonb_build_object('link', l.id) order by l.created_at desc)
      from public.friend_links l where l.to_user = me and l.status = 'pending'), '[]'::json),
    'outgoing', coalesce((select json_agg(zp_private.player_card(l.to_user) || jsonb_build_object('link', l.id, 'status', l.status) order by l.updated_at desc)
      from public.friend_links l where l.from_user = me and l.status in ('pending', 'rejected') and l.updated_at > now() - interval '14 days'), '[]'::json),
    'room_invites', coalesce((select json_agg(json_build_object('room', g.id, 'code', g.code, 'case_id', g.case_id, 'from', zp_private.player_card(i.from_user)) order by i.created_at desc)
      from public.room_invites i join public.game_rooms g on g.id = i.room_id
      where i.to_user = me and g.status = 'lobby' and g.expires_at > now()), '[]'::json),
    'room', (select json_build_object('id', g.id, 'code', g.code, 'status', g.status, 'case_id', g.case_id)
      from public.room_members m join public.game_rooms g on g.id = m.room_id
      where m.user_id = me and m.left_at is null and g.status in ('lobby', 'playing', 'finished') order by m.joined_at desc limit 1)
  );
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.zp_friend_invite(text)', 'public.zp_friend_respond(bigint, boolean)', 'public.zp_friend_remove(text)',
    'public.zp_room_create(int)', 'public.zp_room_join(text)', 'public.zp_room_leave(uuid)', 'public.zp_room_ready(uuid, boolean)',
    'public.zp_room_invite(uuid, text)', 'public.zp_room_start(uuid)', 'public.zp_room_post(uuid, text, jsonb, text)',
    'public.zp_room_state(uuid, bigint)', 'public.zp_social_state()'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'zp_private.new_player_no()', 'zp_private.my_player_no(uuid)', 'zp_private.player_card(uuid)', 'zp_private.are_friends(uuid, uuid)',
    'zp_private.room_code()', 'zp_private.room_expire(uuid)', 'zp_private.room_leave_all(uuid, uuid)', 'zp_private.room_json(uuid, uuid, bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

commit;
