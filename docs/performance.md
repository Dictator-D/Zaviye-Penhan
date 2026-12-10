# Server performance pass (2026-12-10, Worker revision 2026-12-10-perf, migration 015)

No client build, no response-shape change; all APKs (1.2.0 … 1.3.2) behave the same.

## What was measured
- DB-side execution of every player RPC (inside a rolled-back block): all under 3 ms per call
  (ensure_profile 2.6, chest 2.9, wheel 2.8, save update 2.8 incl. the three save triggers, the rest < 2).
  The database (15 MB) is not where players wait.
- The slow / hanging part was the AI interrogation: gemini-3.1-flash-lite (first in the chain) was answering
  HTTP 503 after 1.7-3 s or hanging 6 s, so most questions waited for the hedge (2.8 s) before the second model ran.

## What changed
- Worker: model health. A model that just failed with 5xx / 429 / 404 / timeout moves to the back of the chain
  for 45 s (404: 10 min); a success clears it. Progressive hedge: while models stay silent, the next one starts
  every 2.0 s (was: only one hedge at 2.8 s), at most 3 at once; first usable answer wins, the rest are aborted. Admin X-Probe calls are untouched.
- Worker: AI replay lookup (D1) and case lookup run in parallel (replay still wins first).
- Worker: /api/rewards/config serves a cached copy up to 5 min old immediately and refreshes it in the background;
  a database error now returns the cached copy (or the same default as before) instead of a 500.
- Worker: /api/purchases/verify overlaps the Supabase token check with the RSA check and the Myket server call,
  and fetches the lock gate alongside the purchase record. Decisions and their order are unchanged.
- SQL 015: four user-keyed indexes (created CONCURRENTLY) + VACUUM ANALYZE. Rollback 015_rollback.sql.
