# Anti-tamper, Lock / Kick / Hard-Block, admin alerts and broadcasts

Server side of «زاویه پنهان» (Worker `zaviye-penhan-api` + Supabase). Migrations `009_anti_tamper.sql`,
`010_admin_alerts_broadcast.sql`, `011_admin_email_alerts.sql` (applied live 2026-12-10). No secrets in this file.

## Principles

* The client is never trusted for coins, wins or purchases. Coins only grow through server rows
  (`coin_grants` → `coin_ledger`, verified `myket_purchases`), and the cloud-save guard (004/006) limits the stored balance.
* **Shadow mode by default.** Detections are logged and flag users; nothing is refused automatically
  until the admin turns on *strict mode* (globally or per build). Auto-lock is off. Only admin actions lock.
* Admin accounts (`zp_private.admins`) can never be locked, kicked or auto-locked, and never inherit a device lock.
* Every gate fails open: a bug in the security code never blocks an honest player.

## What runs where

| Piece | Where |
|---|---|
| Gate on every signed-in player write: revoked session → 401, lock → 423 (lock JSON) / 503 (network-style), rate limits (strict only → 429) | `zp_private.sec_gate_core`, injected at the top of `zp_ensure_profile`, `zp_claim_coin_grants`, `zp_ad_reward`, `zp_redeem_referral`, `zp_redeem_gift_code`, `zp_telegram_link_start`; cloud save via trigger `game_saves_a_sec` |
| HTTP status of a refusal | PostgREST `response.status` (the refusal and its log row are committed; the save row is skipped) |
| Save payload normalisation (always on) | `solved_count` = valid solved ids that are really solved in `cases`; `stars_total` = Σ stars clamped 0..3 |
| Save detections | tampered counts / ids / stars / items, impossible solve rate, solve burst, bot-speed questions, impossible case time, clock ahead, XP jump, fresh account with high progress, solve without a server play session (future APK) |
| Worker detections | nonce replay, stale timestamp, bad nonce, rate limits, bad purchase payload, rejected / forged receipt, Myket API mismatch, nonce store down |
| Coin-guard / IAP events | `zp_private.ac_events` mirrored into the feed (`ac:*`) |
| Feed / flags | `zp_private.sec_events` (90 days), `zp_private.sec_flags` (score over `flag_window_days`, re-opened after "cleared" only by new events) |
| Locks | `zp_private.account_locks`, `zp_private.device_locks`, `zp_private.user_devices`, `zp_private.session_kicks` |
| Live config | `public.reward_config` key `security` (not readable by players) |

### Lock / Kick / Hard-Block / Unlock

* **Lock** (`user_lock {id, reason, minutes?}`): account lock (optional end), the account's known devices get a device lock,
  all sessions are revoked (`auth.sessions` deleted + `session_kicks`, so an access token issued before the kick gets 401
  until it expires). While locked: no save is stored, no grant / ad / gift code / referral / Telegram reward,
  sign-in profile call refused. Response: 423 + lock JSON, or 503 when `lock_response = network`.
* **Hard-Block** (`user_hardblock {id, reason}`): permanent, always answered with a network-style 503, every device the
  account uses later is added to the device locks, and any other account that signs in on a blocked device is blocked too.
* **Kick** (`user_kick {id, reason}`): sessions revoked only; the player can sign in again.
* **Unlock** (`user_unlock {id, reason, cascade=true}`): removes the account lock, its device locks and the locks other
  accounts inherited from it.
* Another Google account on the same install: the install id (hashed ANDROID_ID, sent by every shipped APK in
  `zp_ensure_profile(p_device)`) is matched against device locks on sign-in → the new account inherits the lock (sticky).
* Real-money purchases of a locked account are still recorded (never lost); the Worker answers 423/503 so the 1.3.1 app
  keeps the receipt and gets its coins after an unlock.

### Strict mode and builds

Build keys: `acv0` (≤ 1.2, no `acv` in the save), `acv1` (1.3.0 = vc4 and 1.3.1 = vc5 — the shipped apps cannot be told
apart), `vc<N>` (future APKs that send `X-ZP-Build`), `unknown` (RPCs without a build header). Strict = refuse a save with a
high-severity detection (409 / 503), refuse rate-limited calls (429), refuse an impossibly fast `zp_play_finish`.

### Myket server API (balanced ENFORCE since 2026-12-10)

`worker/src/security.ts` → `POST https://developer.myket.ir/api/partners/applications/{pkg}/purchases/products/{sku}/verify`
with `X-Access-Token` (5 s timeout). Worker secrets `MYKET_ACCESS_TOKEN` and `MYKET_API_MODE` (`off` | `shadow` | `enforce`).
Balanced enforce (`interpretMyketApi` + `myketApiDecision`):

* **Refused** (no coins, `400 {error:"not_purchased", final:true}`, same answer the app already handles for a bad receipt)
  ONLY when Myket is definitive: `purchaseState != 0`, or 400/404 with a token/purchase `messageCode`
  (`InvalidToken` — seen live for a made-up token —, `NotFound`, `PurchaseNotFound`, …). Logged as `myket_api_rejected`
  (sev 3 → auto-flag + alert; auto-lock stays off) and flagged as a forged receipt (pack removed from the next upload).
* **Fail open** (RSA-verified receipt credited as before) on network error / timeout, 5xx, 429, unexpected answers,
  unknown codes, 404 without a code, and 401/403 (our token). Logged as `myket_api_unverified` without a user score
  (user id only in the detail). 401/403 also calls `zp_srv_myket_alert` (migration 012) → urgent `purchase_failed`
  admin alert (app + e-mail), throttled to one per 30 min.
* Replay: one purchase token credits once (`zp_srv_record_purchase` → `token_used`). SKU → coins mapping is server only.
* Roll back to log-only: set Worker secret `MYKET_API_MODE=shadow` (no redeploy needed).

## Server authority for the economy (migration 013, live 2026-12-10, no new APK)

Trigger `game_saves_b_econ` runs between `game_saves_a_sec` and `game_saves_guard`. Everything clamps / refuses a reward and
logs; nothing locks and no save is refused. Kill switch `reward_config.security.econ.enabled=false`; rollback `013_rollback.sql`.

| Rule | Effect | Event |
|---|---|---|
| Impossible solve rate (≥ 3 new cases < 45 s each) | progress kept, **no per-case coins** in the balance budget | `ac:solve_credit_withheld` |
| Client clock > 2 h ahead (`save_data.updatedAt`) or daily chest reset > 26 h ahead | that day's gameplay budget for those saves capped at 300 coins (server Tehran day) | `clock_skew_ahead`, `chest_clock_ahead` |
| Vouchers / wheel tickets / hearts in the cloud save | growth ≤ daily allowance (15 / 3 per day, banked 3 days) + what the save's coin drop could buy; hearts 0..5; first save: vouchers ≤ 300, tickets ≤ 100 | `consumables_clamped` |
| Coin-bearing rewarded ads < 8 s apart (server time) | refused (`allowed:false`) | `ac:ad_too_fast` |
| Gift codes: failed tries per hashed IP (60/h) / install id (12/h); 6-char invite guesses count toward 8 fails/h per account | `rate_limited` | `gift_bruteforce` |
| `zp_report_integrity(p_report)` (future APK): signing-cert SHA-256 vs `security.integrity.certs`, root / emulator / Frida / debugger / hook flags | **flag only** (score), stored in `zp_private.integrity_reports` | `client_modded_apk`, `client_frida`, `client_root`, … |

Release signing certificate (v1.3.1 APK, v2 block): `1b93128fb12b1f66f1097ca273be3e2a44794acdfdbc811669ec3d792ed8e5d1`.
Live test: 31/31 checks (throwaway users, deleted). Coins from the chest / wheel / static promo codes are still
granted on the phone with no server call in the shipped APKs; the 1000/day balance budget (006) remains their bound.

## Server daily chest + lucky wheel (migration 014, live 2026-12-10, used by APK 1.3.2 / versionCode 6)

`public.zp_claim_daily_chest(p_key, p_day)` and `public.zp_spin_wheel(p_key, p_mode)` (signed-in players, sec gate route
`reward`). The **server picks the prize** (same 12 slices / weights as `src/logic/luckyWheel.ts`, chest cycle
20/30/40/50/60/80/150) and enforces cooldowns on **server time**:

| Claim | Rule | Coins credited to `coin_ledger` (outside the 1000/day budget) |
|---|---|---|
| chest | once per Tehran day; server keeps the 7-day cycle (client `p_day` only seeds the very first server claim) | always |
| wheel `free` | one per 6 h → else `{ok:false, error:'cooldown', next_free_at}` | always |
| wheel `video_bonus` | one per free-spin window (`bonus_used`) | up to the ad cap (6/day) |
| wheel `ticket` | allowed | first 5 per day |
| wheel `coins` | allowed (≤ 60/day) | never (paid from the balance; no slice is worth more than 150) |

Idempotent per `p_key` (duplicate returns the stored result). Log: `zp_private.reward_claims`; refusals →
`ac:reward_refused` in the feed. Old APKs never call these and keep working under the 006 budget + 013 caps.
The 1.3.2 app calls them only when signed in and online (4 s timeout); offline / signed-out / errors fall back to
the local chest and wheel, whose coins are bounded by the save guard as before.
Kill switch `reward_config.srv_rewards.enabled=false` (app falls back to local). Rollback `014_rollback.sql`.

## Admin API (`POST /api/panel/rpc`, Google JWT + allowlist + PIN session + audit log)

| action | args |
|---|---|
| `sec_feed` | `hours, minSeverity, kind, userId, deviceId, ipHash` |
| `sec_flags` / `sec_flag_review` | `status` / `id, status (open|reviewed|cleared), reason` |
| `user_security` | `id` (lock, kick, sessions, score, devices, events) |
| `user_lock` / `user_hardblock` / `user_kick` / `user_unlock` | `id, reason[, minutes][, cascade]` |
| `sec_config_get` / `sec_config_set` | `patch: {strict:{global, builds:{…}}, lock_response, lock_message, auto_flag, flag_score, flag_window_days, auto_lock, auto_lock_score, auto_lock_minutes, weights, solve{…}, rl{…}}, reason` |
| `sec_device` | `deviceId` |
| `alerts_list` / `alerts_read` / `alerts_config_get` / `alerts_config_set` | admin alerts |
| `alerts_token` (Worker) | 90-day read-only poll token for the admin phone |
| `broadcast` | `type (message|case|coin_pack|chest|wheel|event|system), target (all|user|build), userId, build (acv0|acv1|nosave), title, body, coins 0..1000, expiresHours, reason` |
| `notify_ping` / `notify_ping_get` (Worker) | `label` (outside-game ping for shipped APKs) |

`POST /api/panel/alerts/poll` (header `X-ZP-Alert-Token`, body `{sinceId}`) is the background poll; it is revoked by
admin logout / PIN change (session epoch). Mutating actions need a `reason` (≥ 3 chars) and are written to `admin_audit_log`.

Player RPCs added: `zp_my_security_status()`, `zp_play_start(p_case, p_device, p_build)`, `zp_play_finish(p_session, p_nonce, p_solved, p_questions)`.

## Notifications

* **Admin alerts** (`zp_private.admin_events`): verified purchase, rejected / forged purchase, new suspicious flag, lock
  (admin / auto / device), gift-code redeem, sign-up, server 5xx (throttled), high-severity detections (throttled).
  Shown in the admin app (bell + unread badge) and as Android notifications from the admin app's WorkManager
  (every 15 min + on app open).
* **E-mail**: Worker cron `*/5 * * * *` → `zp_srv_alerts_email` decides the batch (digest at most every 15 min; urgent
  kinds sooner, at most every 5 min; ≤ 40 mails/day) → Resend (free tier, sender `onboarding@resend.dev`, which only
  delivers to the Resend account's own address). Secret `RESEND_API_KEY`. Toggle / recipient / timing in the admin app.
* **Admin → players**: `broadcast` writes inbox rows (`public.notifications`) and optional coin gifts (`coin_grants`),
  shown in the game's existing inbox. Outside the game the shipped APKs only show `notify_ping` (players who finished all
  cases, ~12 h, fixed title); the unreleased client branch `feature/anti-tamper-client` shows every broadcast as a system
  notification (every 4 h).

## Testing safely

Use throwaway Supabase users (admin API, `@example.com`) and fake install ids (`zpattest…`); never the owner account.
Scripts used for the live run are kept outside the repo (they read local secrets). Clean up: delete the test users
(cascades), their `sec_events`, `device_locks`, `admin_events` and any test admin allowlist row.
