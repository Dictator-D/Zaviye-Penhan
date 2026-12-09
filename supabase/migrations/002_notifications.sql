-- «زاویه پنهان» — Notification inbox (server-driven, no app update needed to send).
--
-- * public.notifications      one row per notification. user_id NULL = broadcast to everyone.
-- * public.notification_reads read state of BROADCAST rows per signed-in player
--                             (per-user rows carry their own read_at).
-- * zp_notifications_sync()   incremental sync (cursor = sync_at,id). Callable by anon
--                             (broadcast only) and authenticated (broadcast + own rows).
-- * zp_notifications_mark_read(ids[] | null)   mark some / all as read (authenticated).
-- * zp_admin_notify(token, ...)                insert a notification; token is checked
--                             against a SHA-256 hash kept in zp_private (never in git).
-- * trigger on coin_grants    every new coin grant creates a per-user 'coin' notification.
--
-- Clients never write notifications directly (no insert/update/delete policies).

create extension if not exists pgcrypto with schema extensions;

create schema if not exists zp_private;
revoke all on schema zp_private from public, anon, authenticated;

create table if not exists zp_private.admin_config (
  id int primary key default 1 check (id = 1),
  admin_token_sha256 text not null,          -- hex sha256 of the Worker ADMIN_TOKEN
  updated_at timestamptz not null default now()
);
-- Set (outside git):  insert into zp_private.admin_config(admin_token_sha256)
--   values (encode(extensions.digest('<ADMIN_TOKEN>', 'sha256'), 'hex'))
--   on conflict (id) do update set admin_token_sha256 = excluded.admin_token_sha256, updated_at = now();

create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,   -- null = broadcast
  kind text not null default 'system'
    check (kind in ('coin', 'case', 'system', 'event', 'message')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 1000),
  payload jsonb not null default '{}'::jsonb,
  ref_key text unique,                       -- idempotency key (e.g. 'grant:42', 'manifest:3')
  starts_at timestamptz not null default now(),   -- scheduled delivery
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  read_at timestamptz,                       -- per-user rows only
  deleted_at timestamptz,                    -- soft delete so clients drop it on next sync
  sync_at timestamptz generated always as (greatest(updated_at, starts_at)) stored
);
create index if not exists notifications_user_sync on public.notifications(user_id, sync_at, id);
create index if not exists notifications_broadcast_sync on public.notifications(sync_at, id) where user_id is null;

create table if not exists public.notification_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_id bigint not null references public.notifications(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, notification_id)
);

alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;

drop policy if exists "read broadcast or own notifications" on public.notifications;
create policy "read broadcast or own notifications" on public.notifications
  for select to anon, authenticated
  using ((user_id is null or user_id = auth.uid()) and deleted_at is null and starts_at <= now());

drop policy if exists "own notification reads" on public.notification_reads;
create policy "own notification reads" on public.notification_reads
  for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete, truncate on public.notifications from anon, authenticated;
revoke insert, update, delete, truncate on public.notification_reads from anon, authenticated;

create or replace function public.zp_touch_notification() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists notifications_touch on public.notifications;
create trigger notifications_touch before update on public.notifications
  for each row execute function public.zp_touch_notification();

-- ---------------------------------------------------------------------------
-- Incremental sync. Returns rows whose (sync_at,id) is after the cursor, oldest first.
-- Deleted / expired rows are returned as tombstones ({id, deleted:true}) so caches drop them.
create or replace function public.zp_notifications_sync(
  p_since timestamptz default null,
  p_since_id bigint default 0,
  p_limit int default 50
) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  lim int := least(greatest(coalesce(p_limit, 50), 1), 100);
  since timestamptz := coalesce(p_since, now() - interval '60 days');
  since_id bigint := case when p_since is null then 0 else coalesce(p_since_id, 0) end;
  rows json;
  last_at timestamptz;
  last_id bigint;
  n int;
  unread int := null;
begin
  with page as (
    select n.*
    from notifications n
    where (n.user_id is null or (me is not null and n.user_id = me))
      and n.starts_at <= now()
      and (n.sync_at, n.id) > (since, since_id)
      and (p_since is not null or (n.deleted_at is null and (n.expires_at is null or n.expires_at > now())))
    order by n.sync_at, n.id
    limit lim
  ),
  agg as (
    select
      coalesce(json_agg(json_build_object(
        'id', p.id,
        'kind', p.kind,
        'title', p.title,
        'body', p.body,
        'payload', p.payload,
        'broadcast', p.user_id is null,
        'created_at', p.created_at,
        'starts_at', p.starts_at,
        'expires_at', p.expires_at,
        'sync_at', p.sync_at,
        'deleted', p.deleted_at is not null or (p.expires_at is not null and p.expires_at <= now()),
        'read', case
                  when me is null then false
                  when p.user_id is not null then p.read_at is not null
                  else exists (select 1 from notification_reads r where r.user_id = me and r.notification_id = p.id)
                end
      ) order by p.sync_at, p.id), '[]'::json) as items,
      count(*)::int as cnt
    from page p
  ),
  last_row as (
    select p.sync_at, p.id from page p order by p.sync_at desc, p.id desc limit 1
  )
  select agg.items, agg.cnt, last_row.sync_at, last_row.id
  into rows, n, last_at, last_id
  from agg left join last_row on true;

  if me is not null then
    select count(*) into unread from notifications n
    where (n.user_id is null or n.user_id = me)
      and n.deleted_at is null and n.starts_at <= now()
      and (n.expires_at is null or n.expires_at > now())
      and n.created_at > now() - interval '60 days'
      and case when n.user_id is not null then n.read_at is null
               else not exists (select 1 from notification_reads r where r.user_id = me and r.notification_id = n.id) end;
  end if;

  return json_build_object(
    'server_time', now(),
    'items', rows,
    'next_since', coalesce(last_at, p_since),
    'next_since_id', coalesce(last_id, since_id),
    'has_more', n >= lim,
    'unread', unread
  );
end $$;

-- Mark notifications read. p_ids null = mark everything visible as read.
create or replace function public.zp_notifications_mark_read(p_ids bigint[] default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  own int := 0;
  bc int := 0;
begin
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;

  update notifications set read_at = now()
  where user_id = me and read_at is null and deleted_at is null
    and (p_ids is null or id = any(p_ids));
  get diagnostics own = row_count;

  insert into notification_reads(user_id, notification_id)
  select me, n.id from notifications n
  where n.user_id is null and n.deleted_at is null and n.starts_at <= now()
    and (p_ids is null or n.id = any(p_ids))
    and (p_ids is not null or n.created_at > now() - interval '60 days')
  on conflict do nothing;
  get diagnostics bc = row_count;

  return json_build_object('ok', true, 'marked', own + bc);
end $$;

-- Admin / server insert, protected by the Worker ADMIN_TOKEN (hash compare).
create or replace function public.zp_admin_notify(
  p_token text,
  p_title text,
  p_body text default '',
  p_kind text default 'system',
  p_user_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_ref_key text default null,
  p_starts_at timestamptz default null,
  p_expires_at timestamptz default null
) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  expected text;
  new_id bigint;
begin
  select admin_token_sha256 into expected from zp_private.admin_config where id = 1;
  if expected is null or p_token is null
     or encode(extensions.digest(p_token, 'sha256'), 'hex') <> expected then
    return json_build_object('ok', false, 'error', 'unauthorized');
  end if;

  insert into notifications(user_id, kind, title, body, payload, ref_key, starts_at, expires_at)
  values (p_user_id, coalesce(nullif(p_kind, ''), 'system'), left(trim(p_title), 120),
          left(trim(coalesce(p_body, '')), 1000), coalesce(p_payload, '{}'::jsonb),
          nullif(trim(coalesce(p_ref_key, '')), ''), coalesce(p_starts_at, now()), p_expires_at)
  on conflict (ref_key) do nothing
  returning id into new_id;

  if new_id is null then
    select id into new_id from notifications where ref_key = p_ref_key;
    return json_build_object('ok', true, 'id', new_id, 'duplicate', true);
  end if;
  return json_build_object('ok', true, 'id', new_id, 'duplicate', false);
end $$;

-- ---------------------------------------------------------------------------
-- Automatic notification for every coin grant (account bonus, referrals, admin gifts).
create or replace function public.zp_fa_digits(v text) returns text
language sql immutable as $$ select translate(v, '0123456789', '۰۱۲۳۴۵۶۷۸۹') $$;

create or replace function public.zp_notify_coin_grant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(user_id, kind, title, body, payload, ref_key)
  values (
    new.user_id,
    'coin',
    case new.reason
      when 'account_link' then 'هدیه ذخیره بازی'
      when 'referral_invitee' then 'هدیه کد دعوت'
      when 'referral_inviter' then 'پاداش دعوت دوست'
      when 'admin_gift' then 'هدیه ویژه'
      else 'سکه هدیه'
    end,
    zp_fa_digits(new.amount::text) || ' سکه به حساب تو اضافه شد.',
    jsonb_build_object('amount', new.amount, 'reason', new.reason, 'grant_id', new.id),
    'grant:' || new.id
  )
  on conflict (ref_key) do nothing;
  return new;
end $$;

drop trigger if exists coin_grants_notify on public.coin_grants;
create trigger coin_grants_notify after insert on public.coin_grants
  for each row execute function public.zp_notify_coin_grant();

revoke all on function public.zp_touch_notification() from public, anon, authenticated;
revoke all on function public.zp_notify_coin_grant() from public, anon, authenticated;
revoke all on function public.zp_notifications_sync(timestamptz, bigint, int) from public;
revoke all on function public.zp_notifications_mark_read(bigint[]) from public, anon;
revoke all on function public.zp_admin_notify(text, text, text, text, uuid, jsonb, text, timestamptz, timestamptz) from public;
grant execute on function public.zp_notifications_sync(timestamptz, bigint, int) to anon, authenticated;
grant execute on function public.zp_notifications_mark_read(bigint[]) to authenticated;
-- anon may call it only because the Worker uses the public anon key; the token check guards it.
grant execute on function public.zp_admin_notify(text, text, text, text, uuid, jsonb, text, timestamptz, timestamptz) to anon, authenticated;
