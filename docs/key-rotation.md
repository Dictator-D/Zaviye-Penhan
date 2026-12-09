# Supabase key rotation runbook (legacy JWT secret exposure)

Project: `upfacxrhhpjevcreuwft` · Written 2026-12-09 17:15 IRST (UTC+03:30) · No secret values in this file, ever.

## Why

On 2026-12-09 the project's **legacy JWT secret (HS256)** was exposed in a tool log. Anyone holding it can mint
JWTs that Supabase still trusts, including a `service_role` token that bypasses RLS. The fix is to **revoke the
legacy JWT secret**. Supabase only allows that after the legacy `anon` and `service_role` API keys are disabled,
and the shipped app **v1.2.0 (versionCode 3)** has the legacy `anon` key baked in. So revocation has to wait until
players have moved to a build that uses the new publishable key (force update).

## State as of 2026-12-09 17:15 IRST (verified via Management API)

| Item | State |
|---|---|
| JWT signing keys | ES256 key `6f336014-a7d4-4f8e-8654-aa8123b6f9d5` **in_use** (already; user sessions are ES256 since project creation 2026-12-08). Legacy HS256 secret imported as `2aa20d82-4f53-4e6c-a095-850e65f7c432`, status **previously_used** (still trusted: this is the exposure). |
| JWKS (`/auth/v1/.well-known/jwks.json`) | only the ES256 key |
| API keys | legacy `anon` + `service_role` **enabled**; publishable key `default` and secret key `default` exist |
| Access-token expiry (`jwt_exp`) | 3600 s |
| Worker `zaviye-penhan-api` | secrets `SUPABASE_PUBLISHABLE_KEY` (new, preferred) and `SUPABASE_ANON_KEY` (legacy fallback). Code on this branch, deployed 2026-12-09 17:14 IRST, sends the publishable key as `apikey` only. |
| GitHub Actions secret `SUPABASE_PUBLISHABLE_KEY` | **must be added by hand** (the Hark GitHub App gets 403 on the secrets API) |
| Client (this branch) | `VITE_SUPABASE_PUBLISHABLE_KEY` preferred; legacy `VITE_SUPABASE_ANON_KEY` only if the publishable secret is missing (CI prints a warning then) |

Because the ES256 key is already in use, **no signing-key rotation is needed**: the remaining step is
revoke-only. Nothing in the app verifies JWTs with the legacy secret: RLS/`auth.uid()` and the `security definer`
RPCs are checked by Supabase itself, the Worker never verifies Supabase JWTs, and there are no Edge Functions.

Nothing in our code uses the secret key or `service_role`.

## What was verified on 2026-12-09 (throwaway user created, then deleted)

With both the publishable key and the legacy anon key: anonymous `zp_notifications_sync`; email sign-in issues
ES256 tokens; `getClaims()` → `authenticated`; `zp_ensure_profile`, `zp_claim_coin_grants`,
`zp_notifications_sync`, `zp_notifications_mark_read` all OK. Raw REST with the publishable key in `apikey` only →
200 (the Worker's path). Baseline for the revocation check: `apikey: <publishable>` + `Authorization: Bearer <legacy anon JWT>`
→ **200 today**, must become **401** after revocation.

> Separate pre-existing problem found (not caused by keys): roles `anon`/`authenticated` have **no table
> privileges** on any `public` table, so the client's direct `game_saves` select/upsert (cloud save) fails with
> `42501 permission denied` for every build, v1.2.0 included. RPCs work because they are `security definer`.
> Fix (needs owner approval, then add as migration 003): `grant select, insert, update on public.game_saves to authenticated;`

## T0 — release day of the next version (versionCode ≥ 4)

Pre-flight (before pushing `main`):
1. GitHub → Dictator-D/Zaviye-Penhan → Settings → Secrets and variables → Actions → New secret
   `SUPABASE_PUBLISHABLE_KEY` = the `default` publishable key (Supabase dashboard → Settings → API Keys). Also save it in the Hark vault as "SUPABASE_PUBLISHABLE_KEY (Zaviye Penhan)".
2. Keep `SUPABASE_ANON_KEY` secret in place for now (fallback only).
3. Stage 6 force-update gate is merged and its min version is ready to be raised to the new versionCode.

Release:
4. Merge the branch and push `main` (signed release). In the CI log, step "Build web assets" must print
   `Supabase client key: publishable` and **no** fallback warning.
5. Smoke test the release APK: Google sign-in, cloud save upload/restore, referral code, coin-grant claim, inbox.
6. Publish on Myket. Once it is live, raise the force-update minimum to the new versionCode.

## T0 + N days — revoke the legacy secret

Recommended N = **7 days**, and only when ≥ 95 % of active players are on the new versionCode (Myket stats and the
stage-6 version telemetry). Do it earlier if there is any sign of abuse (unknown `service_role` activity, odd
rows in `coin_grants`/`notifications`): then accept that v1.2.0 loses sign-in/sync until it updates.

Before: Supabase dashboard → Settings → API Keys → check the "last used" indicator for legacy `anon`/`service_role`.
Only v1.2.0 stragglers should still show `anon` use; nothing should use `service_role`.

Steps (Management API, `Authorization: Bearer <Supabase token>`; or the dashboard equivalents):
1. Disable legacy API keys:
   `PUT https://api.supabase.com/v1/projects/upfacxrhhpjevcreuwft/api-keys/legacy?enabled=false`
   (dashboard: Settings → API Keys → Legacy → Disable). Check `GET …/api-keys/legacy` → `{"enabled":false}`.
2. Revoke the legacy JWT secret:
   `PATCH https://api.supabase.com/v1/projects/upfacxrhhpjevcreuwft/config/auth/signing-keys/2aa20d82-4f53-4e6c-a095-850e65f7c432`
   body `{"status":"revoked"}` (dashboard: Settings → JWT Keys → Previously used → Revoke). There is a ~5 min
   throttle between signing-key state changes.
3. Hygiene: create a new secret key (`POST …/api-keys` type `secret`) only if a backend needs one, then delete the
   `default` secret key (nothing uses it). Remove Worker secret `SUPABASE_ANON_KEY`, GitHub secret
   `SUPABASE_ANON_KEY`, and mark the vault entry "SUPABASE_ANON_KEY (Zaviye Penhan)" retired.
4. Optional code cleanup in a later release: drop the legacy fallback in `src/config/cloudConfig.ts`,
   `worker/src/index.ts` and the workflow.

## Verify (after T0+N)

- `GET …/config/auth/signing-keys` → ES256 `in_use`, HS256 `revoked`.
- REST `POST /rest/v1/rpc/zp_notifications_sync` with `apikey: <publishable>` → 200.
- Same with `apikey: <publishable>` + `Authorization: Bearer <old legacy anon JWT>` → **401** (proves HS256 tokens are no longer trusted).
- Same with `apikey: <old legacy anon>` → 401.
- Worker: `GET https://zaviye-penhan-api.hh09981960321.workers.dev/health` → `"notifications":true`;
  `GET /api/notifications/broadcast?since_id=0` → 200.
- New app build: sign out/in with Google, cloud save, coin claim, inbox all work.

## Rollback

- Every signing-key state change is reversible (except delete): move the HS256 key from `revoked` back to
  `standby`/`previously_used` and re-enable legacy keys with `PUT …/api-keys/legacy?enabled=true`. Do this only if
  the new build turns out broken; it reopens the exposure.
- Worker: it reads `SUPABASE_PUBLISHABLE_KEY` first, `SUPABASE_ANON_KEY` second; deleting the publishable secret
  falls back to legacy. Redeploy only with `keep_bindings: ["secret_text"]`.
- Client: a build without the `SUPABASE_PUBLISHABLE_KEY` GitHub secret falls back to the legacy anon key.
- **Never delete** the HS256 key or the ES256 key; deletion is the one irreversible action.

## Checklist

- [ ] T0−1: add GitHub secret `SUPABASE_PUBLISHABLE_KEY` (+ Hark vault copy)
- [ ] T0−1: decide on the `game_saves` grant fix (migration 003)
- [ ] T0: push `main`; CI log says "Supabase client key: publishable"
- [ ] T0: smoke test APK (Google sign-in, cloud save, referral, coin claim, inbox); publish on Myket
- [ ] T0: raise force-update minimum to the new versionCode
- [ ] T0+N (≥ 95 % updated, ~7 days): check "last used" for legacy keys
- [ ] T0+N: disable legacy API keys
- [ ] T0+N: revoke HS256 key `2aa20d82-…`
- [ ] T0+N: run the Verify section (legacy-signed bearer → 401)
- [ ] T0+N: delete Worker + GitHub `SUPABASE_ANON_KEY`, retire vault entry, delete unused `default` secret key
