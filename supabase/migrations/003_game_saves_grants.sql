-- Cloud save: the client reads/upserts public.game_saves directly.
-- RLS policies (own row only) already exist in 001; the table grant was missing,
-- so every request failed with 42501. Grant only what the client needs.
grant select, insert, update on table public.game_saves to authenticated;

-- Hygiene: client roles never need these (TRUNCATE ignores RLS).
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;
