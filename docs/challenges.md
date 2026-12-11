# Challenges («چالش‌ها») — 1.3.3

- Server: `supabase/migrations/023_challenges.sql` (rollback `023_rollback.sql`). Definitions are data in
  `reward_config.challenges.defs` (entry conditions, period once/daily/weekly, attempts, rules, reward). Kill switch:
  `update reward_config set value = jsonb_set(value, '{enabled}', 'false') where key = 'challenges';`
- `zp_challenge_start` checks the entry conditions on the server; `zp_challenge_finish` is exactly-once per attempt and
  confirms a success only within deadline + grace, after `min_seconds`, inside the question / verdict / hint rules.
  A confirmed success inserts one coin grant `chal:<attempt>`; the app collects it with `zp_claim_coin_grants`.
- App: `src/components/ChallengesModal.tsx` (list → rules → play → end), `src/logic/challenges.ts`,
  `src/services/challengesApi.ts` (finish kept locally and resent on launch / reopen until the server answers; the run's
  counters are kept per attempt so a killed app resumes them; an attempt without counters on this phone ends as quit).
- Limits: the AI answers go through the Worker; the server cannot count questions itself, so the question count it checks
  is the one the app reports (cap checked, not proven). Live test: at/tests/t14_challenges.py.
