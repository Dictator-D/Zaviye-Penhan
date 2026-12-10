# Admin panel («پنل زاویه پنهان») — server side

The admin app itself is private (sideloaded APK, source not in this repo). This file documents the
server parts that live here. No secrets in this file.

## Security model

| Layer | Where |
|---|---|
| Google sign-in (Supabase Auth, PKCE, redirect `ir.zaviyepenhan.admin://auth-callback`) | app |
| JWT verified by Supabase (`/auth/v1/user`) on every call | Worker `worker/src/admin.ts` |
| Allowlist `zp_private.admins` (one row: the owner), not exposed by PostgREST | SQL |
| Admin PIN (6–12 digits, bcrypt via pgcrypto, 5 wrong → 15 min lock, doubling, max 24 h) | SQL |
| Admin session `X-ZP-Admin-Session`: HMAC-SHA256 (key derived from `TOKEN_SECRET`), 30 min, bound to the user id and to `admins.session_epoch` (logout / PIN change revokes all) | Worker + SQL |
| Single gateway `public.zp_admin_gateway(...)`: EXECUTE only for `service_role` (Worker secret `SUPABASE_SECRET_KEY`), also checks the `ADMIN_TOKEN` hash, allowlist, epoch; implementation functions `zp_private.adm_*` | SQL |
| Audit: every call, allowed or denied, in `zp_private.admin_audit_log`; account changes and anti-cheat switches require a reason | SQL |

The app never holds `ADMIN_TOKEN` or any service key. A signed-in normal player gets **403** on every
`/api/panel/*` route (with or without a forged/foreign session); no token gets **401**.

## Routes (`worker/src/admin.ts`)

`POST /api/panel/auth/status` · `POST /api/panel/auth/pin {pin, setup?}` · `POST /api/panel/auth/logout` ·
`POST /api/panel/rpc {action, args}`. Actions: see `DB_ACTIONS` / `WORKER_ACTIONS` in `admin.ts`.
Worker-side actions (`app_config_*`, `gc_create`, `telegram_set`, `manifest_get`) are first authorised
+ audited by the gateway (`authz`), then call the existing `X-Admin-Token` handlers in-process.

## Account restriction (game behaviour)

`zp_private.user_flags(blocked, blocked_until)`; `zp_private.is_blocked()` (temporary restrictions lift
automatically). A restricted player keeps playing normally, but: `zp_claim_coin_grants` collects nothing
(same JSON shape, `restricted: true`; grants stay pending and are collected after the restriction ends),
gift code / referral / Telegram link / channel grant answer `account_restricted`, rewarded ads answer
`allowed: false`, and the save guard keeps the cloud coin balance from growing (`restricted_hold`).
Verified Myket purchases are never blocked.

## Balance and progress corrections

* `+` → `coin_grants` (`admin_adjust` / `admin_gift`, ≤1000 per row), the player is notified and collects it on sync.
* `−` → `coin_ledger` row `spend:admin_adjust` + immediate cut of `game_saves.coins` + `zp_private.admin_coin_debits`,
  which the save guard (006) subtracts from the next upload of a v1.3+ client (the app adopts the lower server value).
* Progress: only `hearts`, `freeClueVouchers`, `bonusWheelTickets`, `xp`, or one case (`user_case_reset`) in the
  cloud save. Admin edits bypass the guard with the transaction-local setting `zp.admin_edit`.

## Server error log

`zp_private.error_log` (no PII beyond the user id; the IP is stored as a 12-hex salted hash) is written by the
Worker (`ctx.waitUntil`, `public.zp_srv_log`, service_role only) for: any `/api/*` 5xx and 429, 4xx on
rewards/purchases/cloud/auth/panel routes, and `200 {ok:false,error}` answers of redeem / Telegram / purchase calls.
Retention 45 days.

## Migrations

`007_admin_panel.sql` (tables, gateway, actions, error log, IAP views, anti-cheat switches) and
`008_admin_restriction_hooks.sql` (live player functions with the restriction check). Both applied live 2026-12-09.
The save-guard part is inside `006_iap_hardening.sql`.

Anti-tamper, Lock / Kick / Hard-Block, admin alerts and broadcasts: see `docs/security-anti-tamper.md` (migrations 009–011).
