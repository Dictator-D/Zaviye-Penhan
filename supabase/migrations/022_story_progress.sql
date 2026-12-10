-- «زاویه پنهان» 022 — story mode progress in the cloud (2026-12-10, APK 1.3.3 / versionCode 7)
--
--   public.story_progress(user_id, data jsonb, schema_v, rev, updated_at)   RLS on, no policies (RPC only)
--   zp_story_get()                       -> { ok, data | null, rev }
--   zp_story_put(p_data, p_rev)          optimistic concurrency: stored only when p_rev = the stored revision
--                                        (0 for the first save); otherwise { ok:false, error:'conflict', data, rev }
--                                        and the app merges (no loss) and retries with the new revision.
--        refusals: conflict | too_large (> 16 KB) | bad_data (not an object / unknown schema) | rate_limited
--   The progress unlocks no coins (story completion gives no reward), so it needs no economy checks.
-- Old APKs never call these functions. Rollback: 022_rollback.sql.
begin;

create table if not exists public.story_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  schema_v int not null default 1,
  rev int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.story_progress enable row level security;
revoke all on table public.story_progress from public, anon, authenticated;

create or replace function public.zp_story_get() returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); r public.story_progress;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('story', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('story_get:' || me, 60, 30) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  select * into r from public.story_progress where user_id = me;
  if not found then return json_build_object('ok', true, 'data', null, 'rev', 0); end if;
  return json_build_object('ok', true, 'data', r.data, 'rev', r.rev);
end $$;

create or replace function public.zp_story_put(p_data jsonb, p_rev int) returns json
language plpgsql security definer set search_path = public, zp_private as $$
declare me uuid := auth.uid(); r public.story_progress; nrev int;
begin
  <<zp_sec>> declare zp_g json := zp_private.sec_guard_rpc('story', null, '{"ip": true}'::jsonb); begin if zp_g is not null then return zp_g; end if; end zp_sec;
  if me is null then return json_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if zp_private.rl_hit('story_put:' || me, 60, 30) then return json_build_object('ok', false, 'error', 'rate_limited'); end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or coalesce(p_data->>'v', '') <> '1'
     or jsonb_typeof(coalesce(p_data->'chapters', 'null'::jsonb)) <> 'object' then
    return json_build_object('ok', false, 'error', 'bad_data');
  end if;
  if octet_length(p_data::text) > 16384 then return json_build_object('ok', false, 'error', 'too_large'); end if;
  perform pg_advisory_xact_lock(hashtextextended('zp_story:' || me::text, 0));
  select * into r from public.story_progress where user_id = me for update;
  if not found then
    if coalesce(p_rev, 0) <> 0 then return json_build_object('ok', false, 'error', 'conflict', 'data', null, 'rev', 0); end if;
    insert into public.story_progress(user_id, data, schema_v, rev) values (me, p_data - 'owner' - 'rev', 1, 1);
    return json_build_object('ok', true, 'rev', 1);
  end if;
  if coalesce(p_rev, -1) <> r.rev then
    return json_build_object('ok', false, 'error', 'conflict', 'data', r.data, 'rev', r.rev);
  end if;
  nrev := r.rev + 1;
  update public.story_progress set data = p_data - 'owner' - 'rev', schema_v = 1, rev = nrev, updated_at = now() where user_id = me;
  return json_build_object('ok', true, 'rev', nrev);
end $$;

revoke all on function public.zp_story_get() from public, anon;
revoke all on function public.zp_story_put(jsonb, int) from public, anon;
grant execute on function public.zp_story_get() to authenticated;
grant execute on function public.zp_story_put(jsonb, int) to authenticated;

commit;
