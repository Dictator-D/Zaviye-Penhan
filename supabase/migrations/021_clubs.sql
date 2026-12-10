-- «زاویه پنهان» 021 — detective clubs («باشگاه کارآگاه‌ها») (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   public.clubs          6-digit club id (club_no), unique name (folded key), short description, open | invite-only
--   public.club_members   one club per player; role owner | member; the owner moves to the earliest member on leave
--   public.club_invites   member -> player invite by numeric player id (pending | accepted | declined)
--   All tables: RLS on, no policies — reached only through the SECURITY DEFINER RPCs below.
--
--   zp_club_state()                       my club (+ members) and my pending club invites
--   zp_club_view(p_club_no)               a club page by its id (name, description, members, open)
--   zp_club_create(p_name, p_desc, p_open)
--   zp_club_join(p_club_no)               open club, or an invite-only club that invited me
--   zp_club_leave()                       owner leaving hands the club to the earliest member; last one closes it
--   zp_club_invite(p_player_no)           any member invites a player who is not in a club
--   zp_club_respond(p_invite_id, p_accept)
--   zp_club_kick(p_player_no)             owner only
--   zp_club_update(p_desc, p_open)        owner only
--   Limits (reward_config.clubs): max 30 members, 2 creates / Tehran day, 10 joins / day, 30 invites / day,
--   30 pending invites per club; per-minute rate limits on every write; kill switch clubs.enabled.
-- Old APKs never call these functions. Rollback: 021_rollback.sql.
begin;

insert into public.reward_config(key, value) values ('clubs', '{
  "enabled": true, "max_members": 30, "creates_per_day": 2, "joins_per_day": 10, "invites_per_day": 30,
  "pending_per_club": 30, "name_min": 3, "name_max": 24, "desc_max": 120
}'::jsonb)
on conflict (key) do nothing;

create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  club_no int not null unique check (club_no between 100000 and 999999),
  name text not null,
  name_key text not null unique,
  description text not null default '',
  open boolean not null default true,
  owner uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists clubs_created_by on public.clubs(created_by, created_at);

create table if not exists public.club_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now()
);
create index if not exists club_members_club on public.club_members(club_id, joined_at);

create table if not exists public.club_invites (
  id bigserial primary key,
  club_id uuid not null references public.clubs(id) on delete cascade,
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (club_id, to_user)
);
create index if not exists club_invites_to on public.club_invites(to_user, status);
create index if not exists club_invites_from on public.club_invites(from_user, created_at);

-- joins are logged so the daily join limit survives leave + rejoin
create table if not exists zp_private.club_joins (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  club_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists club_joins_user on zp_private.club_joins(user_id, created_at);
-- creates are logged too (a closed club no longer exists, its creation still counts for the day)
create table if not exists zp_private.club_creates (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists club_creates_user on zp_private.club_creates(user_id, created_at);

alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.club_invites enable row level security;
revoke all on table public.clubs, public.club_members, public.club_invites from public, anon, authenticated;
revoke all on table zp_private.club_joins, zp_private.club_creates from public, anon, authenticated;

create or replace function zp_private.tehran_day_start() returns timestamptz
language sql stable set search_path = zp_private as $$
  select (zp_private.tehran_day()::timestamp at time zone 'Asia/Tehran')
$$;

create or replace function zp_private.new_club_no() returns int
language plpgsql volatile security definer set search_path = public, zp_private as $$
declare n int; i int := 0;
begin
  loop
    n := 100000 + floor(random() * 900000)::int;
    exit when not exists (select 1 from public.clubs where club_no = n);
    i := i + 1;
    if i > 60 then raise exception 'club_no_exhausted'; end if;
  end loop;
  return n;
end $$;

-- "123 456", Persian digits → int (null unless exactly 6 digits)
create or replace function zp_private.parse_club_no(p text) returns int
language sql immutable set search_path = zp_private as $$
  select case when d ~ '^[1-9][0-9]{5}$' then d::int end
  from (select regexp_replace(translate(coalesce(p, ''), '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩', '01234567890123456789'), '[\s\-_.]', '', 'g') d) x
$$;

-- null = fine, else invalid | reserved. Same letters as player names plus single spaces; reserved / offensive lists of 016.
create or replace function zp_private.club_name_problem(p text) returns text
language plpgsql stable security definer set search_path = public, zp_private as $$
declare
  c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
  pc jsonb := coalesce(zp_private.cfg('profile'), '{}'::jsonb);
  k text;
  w text;
begin
  if p is null or char_length(p) < coalesce((c->>'name_min')::int, 3) or char_length(p) > coalesce((c->>'name_max')::int, 24) then
    return 'invalid';
  end if;
  if p !~ ('^[A-Za-z0-9_ ' || chr(8204) || 'ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی۰-۹٠-٩]+$') then return 'invalid'; end if;
  if p !~ '[A-Za-zءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی]' then return 'invalid'; end if;
  if p ~ '  ' or p <> btrim(p) then return 'invalid'; end if;
  k := replace(zp_private.profile_name_key(p), ' ', '');
  for w in select jsonb_array_elements_text(coalesce(pc->'reserved', '[]'::jsonb) || coalesce(pc->'offensive', '[]'::jsonb)) loop
    if k = zp_private.profile_name_key(w) or (char_length(w) >= 4 and position(zp_private.profile_name_key(w) in k) > 0) then
      return 'reserved';
    end if;
  end loop;
  return null;
end $$;

create or replace function zp_private.club_card(p_club uuid) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select jsonb_build_object('no', c.club_no, 'name', c.name, 'desc', c.description, 'open', c.open,
           'members', (select count(*) from public.club_members m where m.club_id = c.id),
           'owner', zp_private.player_card(c.owner))
  from public.clubs c where c.id = p_club
$$;

create or replace function zp_private.club_members_json(p_club uuid, p_me uuid) returns jsonb
language sql stable security definer set search_path = public, zp_private as $$
  select coalesce(jsonb_agg(zp_private.player_card(m.user_id) || jsonb_build_object('role', m.role, 'me', m.user_id = p_me)
                            order by (m.role = 'owner') desc, m.joined_at), '[]'::jsonb)
  from public.club_members m where m.club_id = p_club
$$;

create or replace function zp_private.club_guard(p_me uuid, p_kind text, p_per_min int) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
begin
  if p_me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if coalesce((c->>'enabled')::boolean, true) = false then return json_build_object('ok', false, 'error', 'disabled'); end if;
  if p_per_min > 0 and zp_private.rl_hit('club:' || p_kind || ':' || p_me, 60, p_per_min) then
    return json_build_object('ok', false, 'error', 'rate_limited');
  end if;
  return null;
end $$;

create or replace function zp_private.club_state_json(p_me uuid) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare m public.club_members;
begin
  select * into m from public.club_members where user_id = p_me;
  return json_build_object('ok', true,
    'club', case when m.club_id is null then null else zp_private.club_card(m.club_id) || jsonb_build_object('role', m.role) end,
    'members', case when m.club_id is null then '[]'::jsonb else zp_private.club_members_json(m.club_id, p_me) end,
    'invites', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'club', zp_private.club_card(i.club_id),
                                                          'from', zp_private.player_card(i.from_user)) order by i.id desc), '[]'::jsonb)
                  from public.club_invites i where i.to_user = p_me and i.status = 'pending'));
end $$;

create or replace function public.zp_club_state() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'state', 40); if g is not null then return g; end if;
  return zp_private.club_state_json(me);
end $$;

create or replace function public.zp_club_view(p_club_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json; n int := zp_private.parse_club_no(p_club_no); cl public.clubs; mine uuid;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'view', 30); if g is not null then return g; end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_club'); end if;
  select * into cl from public.clubs where club_no = n;
  if not found then return json_build_object('ok', false, 'error', 'club_not_found'); end if;
  select club_id into mine from public.club_members where user_id = me;
  return json_build_object('ok', true, 'club', zp_private.club_card(cl.id), 'members', zp_private.club_members_json(cl.id, me),
    'member', coalesce(mine = cl.id, false), 'in_other_club', coalesce(mine is not null and mine <> cl.id, false),
    'invited', exists (select 1 from public.club_invites where club_id = cl.id and to_user = me and status = 'pending'));
end $$;

create or replace function public.zp_club_create(p_name text, p_desc text default '', p_open boolean default true) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); g json;
  c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
  nm text := normalize(btrim(coalesce(p_name, '')), NFC);
  ds text := left(btrim(coalesce(p_desc, '')), coalesce((c->>'desc_max')::int, 120));
  prob text; k text; cid uuid;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'create', 5); if g is not null then return g; end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_club_user:' || me::text, 0));
  if exists (select 1 from public.club_members where user_id = me) then return json_build_object('ok', false, 'error', 'already_in_club'); end if;
  prob := zp_private.club_name_problem(nm);
  if prob is not null then return json_build_object('ok', false, 'error', 'club_name_' || prob); end if;
  if ds ~ '[<>]' then return json_build_object('ok', false, 'error', 'club_desc_invalid'); end if;
  if (select count(*) from zp_private.club_creates where user_id = me and created_at >= zp_private.tehran_day_start())
     >= coalesce((c->>'creates_per_day')::int, 2) then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;
  k := replace(zp_private.profile_name_key(nm), ' ', '');
  if exists (select 1 from public.clubs where name_key = k) then return json_build_object('ok', false, 'error', 'club_name_taken'); end if;
  insert into public.clubs(club_no, name, name_key, description, open, owner, created_by)
  values (zp_private.new_club_no(), nm, k, ds, coalesce(p_open, true), me, me) returning id into cid;
  insert into public.club_members(user_id, club_id, role) values (me, cid, 'owner');
  insert into zp_private.club_creates(user_id) values (me);
  update public.club_invites set status = 'declined', updated_at = now() where to_user = me and status = 'pending';
  return zp_private.club_state_json(me);
exception when unique_violation then
  return json_build_object('ok', false, 'error', 'club_name_taken');
end $$;

create or replace function public.zp_club_join(p_club_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); g json;
  c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
  n int := zp_private.parse_club_no(p_club_no);
  cl public.clubs; mine uuid; inv public.club_invites;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'join', 6); if g is not null then return g; end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_club'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_club_user:' || me::text, 0));
  select * into cl from public.clubs where club_no = n;
  if not found then return json_build_object('ok', false, 'error', 'club_not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_club:' || cl.id::text, 0));
  select club_id into mine from public.club_members where user_id = me;
  if mine = cl.id then return zp_private.club_state_json(me); end if;           -- double tap / reconnect
  if mine is not null then return json_build_object('ok', false, 'error', 'already_in_club'); end if;
  select * into inv from public.club_invites where club_id = cl.id and to_user = me and status = 'pending';
  if not cl.open and inv.id is null then return json_build_object('ok', false, 'error', 'club_invite_only'); end if;
  if (select count(*) from public.club_members where club_id = cl.id) >= coalesce((c->>'max_members')::int, 30) then
    return json_build_object('ok', false, 'error', 'club_full');
  end if;
  if (select count(*) from zp_private.club_joins where user_id = me and created_at >= zp_private.tehran_day_start())
     >= coalesce((c->>'joins_per_day')::int, 10) then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;
  insert into public.club_members(user_id, club_id, role) values (me, cl.id, 'member');
  insert into zp_private.club_joins(user_id, club_id) values (me, cl.id);
  update public.club_invites set status = case when club_id = cl.id then 'accepted' else 'declined' end, updated_at = now()
   where to_user = me and status = 'pending';
  return zp_private.club_state_json(me);
exception when unique_violation then
  return json_build_object('ok', false, 'error', 'already_in_club');
end $$;

create or replace function public.zp_club_leave() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json; m public.club_members; heir uuid;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'leave', 10); if g is not null then return g; end if;
  select * into m from public.club_members where user_id = me;
  if not found then return zp_private.club_state_json(me); end if;                -- already out: idempotent
  perform pg_advisory_xact_lock(hashtextextended('zp_club:' || m.club_id::text, 0));
  delete from public.club_members where user_id = me;
  if m.role = 'owner' then
    select user_id into heir from public.club_members where club_id = m.club_id order by joined_at, user_id limit 1;
    if heir is null then
      delete from public.clubs where id = m.club_id;                            -- last member: the club closes
    else
      update public.club_members set role = 'owner' where user_id = heir;
      update public.clubs set owner = heir, updated_at = now() where id = m.club_id;
    end if;
  end if;
  return zp_private.club_state_json(me);
end $$;

create or replace function public.zp_club_invite(p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare
  me uuid := auth.uid(); g json;
  c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
  n bigint := zp_private.parse_player_no(p_player_no);
  m public.club_members; other uuid; prev public.club_invites;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'invite', 10); if g is not null then return g; end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  select * into m from public.club_members where user_id = me;
  if not found then return json_build_object('ok', false, 'error', 'not_in_club'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if other = me then return json_build_object('ok', false, 'error', 'self'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_club:' || m.club_id::text, 0));
  if exists (select 1 from public.club_members where user_id = other and club_id = m.club_id) then
    return json_build_object('ok', false, 'error', 'club_already_member');
  end if;
  if exists (select 1 from public.club_members where user_id = other) then return json_build_object('ok', false, 'error', 'club_other_member'); end if;
  if (select count(*) from public.club_members where club_id = m.club_id) >= coalesce((c->>'max_members')::int, 30) then
    return json_build_object('ok', false, 'error', 'club_full');
  end if;
  select * into prev from public.club_invites where club_id = m.club_id and to_user = other;
  if found and prev.status = 'pending' then return json_build_object('ok', false, 'error', 'already_invited'); end if;
  if found and prev.status = 'declined' and prev.updated_at > now() - interval '24 hours' then
    return json_build_object('ok', false, 'error', 'recently_rejected');
  end if;
  if (select count(*) from public.club_invites where from_user = me and updated_at >= zp_private.tehran_day_start())
     >= coalesce((c->>'invites_per_day')::int, 30) then
    return json_build_object('ok', false, 'error', 'daily_limit');
  end if;
  if (select count(*) from public.club_invites where club_id = m.club_id and status = 'pending') >= coalesce((c->>'pending_per_club')::int, 30) then
    return json_build_object('ok', false, 'error', 'too_many_pending');
  end if;
  insert into public.club_invites(club_id, from_user, to_user, status) values (m.club_id, me, other, 'pending')
  on conflict (club_id, to_user) do update set status = 'pending', from_user = me, updated_at = now(), created_at = now();
  return json_build_object('ok', true, 'status', 'pending', 'player', zp_private.player_card(other));
end $$;

create or replace function public.zp_club_respond(p_invite_id bigint, p_accept boolean) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json; inv public.club_invites; n int;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'respond', 20); if g is not null then return g; end if;
  select * into inv from public.club_invites where id = p_invite_id and to_user = me;
  if not found then return json_build_object('ok', false, 'error', 'not_found'); end if;
  if inv.status <> 'pending' then return zp_private.club_state_json(me); end if;   -- answered already: idempotent
  if not coalesce(p_accept, false) then
    update public.club_invites set status = 'declined', updated_at = now() where id = inv.id;
    return zp_private.club_state_json(me);
  end if;
  select club_no into n from public.clubs where id = inv.club_id;
  return public.zp_club_join(n::text);
end $$;

create or replace function public.zp_club_kick(p_player_no text) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json; m public.club_members; other uuid; n bigint := zp_private.parse_player_no(p_player_no);
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'kick', 10); if g is not null then return g; end if;
  select * into m from public.club_members where user_id = me;
  if not found then return json_build_object('ok', false, 'error', 'not_in_club'); end if;
  if m.role <> 'owner' then return json_build_object('ok', false, 'error', 'not_owner'); end if;
  if n is null then return json_build_object('ok', false, 'error', 'invalid_id'); end if;
  select id into other from public.profiles where player_no = n;
  if other is null or other = me then return json_build_object('ok', false, 'error', 'not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_club:' || m.club_id::text, 0));
  delete from public.club_members where user_id = other and club_id = m.club_id;
  return zp_private.club_state_json(me);
end $$;

create or replace function public.zp_club_update(p_desc text default null, p_open boolean default null) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); g json; m public.club_members; c jsonb := coalesce(zp_private.cfg('clubs'), '{}'::jsonb);
        ds text := case when p_desc is null then null else left(btrim(p_desc), coalesce((c->>'desc_max')::int, 120)) end;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('social', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  g := zp_private.club_guard(me, 'update', 10); if g is not null then return g; end if;
  select * into m from public.club_members where user_id = me;
  if not found then return json_build_object('ok', false, 'error', 'not_in_club'); end if;
  if m.role <> 'owner' then return json_build_object('ok', false, 'error', 'not_owner'); end if;
  if ds ~ '[<>]' then return json_build_object('ok', false, 'error', 'club_desc_invalid'); end if;
  update public.clubs set description = coalesce(ds, description), open = coalesce(p_open, open), updated_at = now() where id = m.club_id;
  return zp_private.club_state_json(me);
end $$;

do $$
declare f text;
begin
  foreach f in array array['zp_club_state()', 'zp_club_view(text)', 'zp_club_create(text, text, boolean)', 'zp_club_join(text)',
                           'zp_club_leave()', 'zp_club_invite(text)', 'zp_club_respond(bigint, boolean)', 'zp_club_kick(text)',
                           'zp_club_update(text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['club_guard(uuid, text, int)', 'club_state_json(uuid)', 'club_members_json(uuid, uuid)', 'club_card(uuid)',
                           'club_name_problem(text)', 'new_club_no()'] loop
    execute format('revoke all on function zp_private.%s from public, anon, authenticated', f);
  end loop;
end $$;

commit;
