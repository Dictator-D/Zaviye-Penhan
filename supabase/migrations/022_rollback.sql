-- rollback of 022_story_progress.sql: story progress stays on each device (local copy); the cloud copy is dropped.
begin;
drop function if exists public.zp_story_put(jsonb, int);
drop function if exists public.zp_story_get();
drop table if exists public.story_progress;
commit;
