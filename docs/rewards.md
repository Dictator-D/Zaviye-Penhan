# Rewards & anti-cheat (v1.3.0)

Schema and functions: `supabase/migrations/004_rewards_anticheat.sql` (live since 2026-12-09).
Worker routes: `worker/src/index.ts` (handlers) + `worker/src/rewards.ts` (pure helpers, unit-tested).
App: `src/services/rewardsApi.ts`, `src/logic/rewards.ts`, `src/components/RewardsCard.tsx` (Shop tab,
below the invite card).

All player endpoints need the Supabase access token (`Authorization: Bearer …`), a fresh
`X-ZP-Ts` (ms, ±10 min) and a one-time `X-ZP-Nonce` (16–64 `[A-Za-z0-9_-]`, kept 30 min in D1
`req_nonces`, a replay gets `409 replayed_request`). Rate limits: Worker `AUTH_LIMITER`
(20/min per IP and per user+scope) plus limits inside SQL.

| Route | Who | What |
|---|---|---|
| `GET /api/rewards/config` | anyone | `{giftCodes, telegram:{enabled, channel, bot, reward}}` (channel/bot only while enabled) |
| `POST /api/rewards/redeem` `{code}` | player | gift code → `zp_redeem_gift_code` |
| `POST /api/rewards/telegram/start` | player | one-time link code → `{botUrl, channelUrl}` |
| `POST /api/rewards/telegram/claim` | player | `getChatMember` check → `zp_srv_channel_grant` |
| `POST /api/telegram/webhook` | Telegram | `/start <code>` links the Telegram user (header `X-Telegram-Bot-Api-Secret-Token`) |
| `POST /api/purchases/verify` `{sku, originalJson, signature}` | player | Myket RSA signature check → `zp_srv_record_purchase`; a definitive rejection is flagged (`zp_srv_flag_receipt`) |
| `POST /api/purchases/check` `{sku, originalJson, signature}` | anyone (per-IP limit) | signature / payload / not-yet-used check without a ledger write (signed-out players, `hardening/iap`) |
| `POST /api/admin/gift-codes` | `X-Admin-Token` | create a gift code |
| `POST /api/admin/telegram/setup` | `X-Admin-Token` | set webhook + channel/reward/enabled |

Every reward is paid the same way as the account bonus: a row in `coin_grants` (unique `ref_key`),
collected once by `zp_claim_coin_grants()` (unchanged for v1.2.0), which also writes `coin_ledger`.
A retry after a network error can therefore never pay twice.

---

## A. Gift codes («کد هدیه»)

* Only the SHA-256 of the normalised code is stored (`public.gift_codes`, not readable by clients).
* Normalisation: Persian/Arabic digits → ASCII, upper-case, everything except `A-Z0-9` removed, so
  `zp-hzj7 mvn6-qk7e` = `ZPHZJ7MVN6QK7E`. Codes must be 8–32 characters; 6-character codes are
  reserved for friend invite codes (the shop's old code box routes long codes to the server too).
* One redemption per account per code (`gift_redemptions` PK), `max_uses` in total, optional
  `expires_at`, `active` flag. Redeem is one transaction with the code row locked (`FOR UPDATE`).
* Errors are generic: a wrong, expired, inactive or used-up code all answer `invalid_code`.
  Same account + same code again answers `ok` with `duplicate: true` (no second payout).
* Rate limit in SQL: 8 failed tries per hour or 40 tries per day per account → `rate_limited`;
  plus the Worker per-IP / per-user limits.
* Google sign-in is required (the card explains it and offers «ورود با گوگل»).
* **Old clients (before v1.3.0)** have no gift-code card: a gift code typed into their invite-code
  box calls `zp_redeem_referral` directly. Since migration `005_gift_code_legacy_bridge.sql` that
  function normalises the code the same way and sends any 7–32 character code to
  `zp_redeem_gift_code` (same limits, one use per account); the old client then collects the coins
  with `zp_claim_coin_grants()`. A repeat by the same account answers `already_redeemed`.

### Creating codes

```bash
API=https://zaviye-penhan-api.hh09981960321.workers.dev
TOKEN="<ADMIN_TOKEN>"   # never commit it

# random code (returned as "display", e.g. ZP-7KQ4-M2XH-9TWA): 100 coins, 500 players, until Nowruz
curl -X POST "$API/api/admin/gift-codes" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"coins":100,"maxUses":500,"expiresAt":"2027-03-21T00:00:00+03:30","label":"هدیه نوروز","note":"nowruz-1406"}'

# your own text
curl -X POST "$API/api/admin/gift-codes" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"code":"KARAGAH-YALDA","coins":50,"maxUses":1000}'
```

SQL (Supabase SQL editor):

```sql
select zp_private.create_gift_code('KARAGAH-YALDA', 50, 1000, '2026-12-22 00:00+03:30', 'هدیه یلدا', 'yalda');
update public.gift_codes set active = false where note = 'yalda';                 -- switch off
select id, label, coins, uses, max_uses, expires_at, active from public.gift_codes; -- usage
```

`coins` is 1–1000 per code (the `coin_grants` limit).

---

## B. Telegram channel reward (built, OFF until configured)

Reward: **100 coins** (`reward_config.telegram.reward`). In this economy a free player earns
20–150 coins from the daily chest, 30–130 per solved case and up to 150 from five rewarded videos a
day; the cheapest pack is 500 coins for 19,000 toman. 100 ≈ one solved hard case — noticeable, not
worth farming accounts for.

Flow: «عضویت در کانال» opens the channel → «دریافت جایزه» → if this account has no linked Telegram
user yet, the app gets a one-time code (20 min, max 6/hour) and opens `t.me/<bot>?start=<code>`;
the player presses Start; the bot webhook links `telegram user id ↔ account`
(`telegram_links`, both columns unique) → the player taps «دریافت جایزه» again → the Worker calls
`getChatMember(@channel, tg_user_id)` and, only for `member` / `administrator` / `creator` /
(`restricted` + `is_member`), grants through `zp_srv_channel_grant`.
`channel_rewards` has `user_id` **and** `tg_user_id` as unique keys: leaving and rejoining, linking
the same Telegram account to another game account, or linking another Telegram account to the same
game account never pays again. A Telegram timeout / error is ambiguous and never grants.
The card is hidden while the server config is disabled.

### Turning it on

1. Telegram → **@BotFather** → `/newbot` → name «زاویه پنهان» → username e.g. `ZaviyePenhanBot`.
   Copy the bot token. (Optional: `/setdescription`, `/setuserpic`.)
2. Create the public channel (e.g. `@zaviye_penhan`). Channel → Administrators → **Add admin** →
   the bot (no extra rights needed; admin is what lets `getChatMember` see members).
3. Store the token as a Worker secret (Cloudflare dashboard → Workers → `zaviye-penhan-api` →
   Settings → Variables → *Add secret* `TELEGRAM_BOT_TOKEN`, or `npx wrangler secret put TELEGRAM_BOT_TOKEN`).
4. Webhook + config in one call (the webhook secret is derived from the bot token, nothing else to store):

```bash
curl -X POST "$API/api/admin/telegram/setup" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"channel":"zaviye_penhan","reward":100,"enabled":true}'
# -> {"ok":true,"bot":"ZaviyePenhanBot","webhook":true,"botIsAdmin":true,...}
```

   It refuses `enabled: true` while the bot is not an admin of the channel.
5. Check: `curl $API/api/rewards/config` shows `telegram.enabled: true`; the card appears in the shop
   on the next launch.

Turn off: same call with `{"enabled":false}` (or SQL
`select public.zp_srv_set_telegram_config('<ADMIN_TOKEN>', '{"enabled":false}')`).
Who got it: `select * from public.channel_rewards order by created_at desc;`

---

## C. Server ledger & anti-cheat

> **Updated 2026-12-09 (migration 006):** enforced saves now use a daily budget from the stored balance,
> enforcement is sticky, forged receipts remove their pack from the next upload, legacy saves are capped at
> ceiling + 25,000. See `docs/security-iap.md`; the lifetime ceiling below is still the outer bound.

### Ledger

`public.coin_ledger(user_id, delta, reason, ref_key UNIQUE, occurred_at, created_at)`; players
can read their own rows, nobody can write them directly. Rows:

| reason | written by |
|---|---|
| `grant:<reason>` | `zp_claim_coin_grants()` — account bonus, referrals, admin gifts, gift codes, channel reward |
| `myket:<sku>` | `zp_srv_record_purchase` after the Worker verified the receipt |
| `ad:<placement>` | `zp_ad_reward` (server-capped rewarded ads, audit only) |
| `spend:<reason>` (negative) | `zp_record_spends` — local spends reported by v1.3.0 clients |

`zp_coin_status()` returns `{ledger_balance, ceiling, save_coins}` for the signed-in player.

### Save ceiling (`game_saves` BEFORE trigger `zp_private.game_saves_guard`)

```
ceiling = opening balance
        + server-verified credits since opening (claimed grants, verified Myket purchases)
        + 130 × newly solved cases (max 25 per active day, 150 total)
        + 1600 × active days (days with a cloud save; chest, double chest, 5 videos, wheel spins)
        + 120 (static promo codes) + 500 offline allowance
        − recorded spends since opening (wheel spins / wheel tickets excluded: they can pay coins back)
```

* **Opening balance**: existing players are grandfathered at the balance they had when the
  migration ran / when their first v1.3.0 save arrives (legacy purchases were local only).
  A brand-new cloud save is capped at `2000 + verified credits + 430 × solved cases`.
* Saves with `save_data.acv >= 1` (v1.3.0+) above the ceiling are **clamped** (column + JSON), never
  rejected, never below 0, logged in `zp_private.ac_events` (`clamped`). The app reads the stored
  coins back after each sync and applies the same cut locally.
* v1.2.0 saves are **audited only** (`legacy_over_ceiling` events) so old players are not broken.
  Once force update makes v1.3.0 the minimum, switch enforcement on for everyone:
  `update public.reward_config set value = jsonb_set(value, '{enforce_legacy}', 'true') where key = 'anticheat';`
* Constants live in `reward_config.anticheat` and can be tuned without an app update.
* Review: `select * from zp_private.ac_events order by created_at desc limit 50;`

### Myket purchases

The native shell now returns Myket's signed receipt (`originalJson` + `signature`). The app keeps
it in a local queue and sends it to `/api/purchases/verify`; the Worker checks the RSA (SHA1withRSA)
signature with the Worker secret `MYKET_RSA_PUBLIC_KEY` (the same public key the app ships with),
package name, SKU and purchase state; SQL enforces unique `purchase_token` and `order_id` and credits
the ledger once. A definitive rejection drops the receipt; a network error keeps it (idempotent
retries, max 40). Cloud sync waits while a receipt is unverified, so a fresh purchase is never
clamped. Myket's developer server API (purchase-token lookup) needs a console access token and is not
used.

### Rewarded ads

Signed-in players ask `zp_ad_quota()` before a coin-paying video and report completion with
`zp_ad_reward(placement, nonce, coins)`. Daily caps (Tehran day) in `reward_config.ads`:
shop video 5, double chest 1, wheel bonus 6, focus refill 12, 24 in total. Offline / server errors
fail open (the save ceiling still bounds the result).

### What is really protected vs mitigated

**Server-enforced (cannot be bypassed by a modified app):**
gift codes (hash, uses, expiry, once per account, rate limits), Telegram reward (membership checked
by the server, once per account and per Telegram user), referral and account bonuses, every server
grant paid once (unique `ref_key`), Myket purchase receipts (signature + unique token/order before
a ledger credit), direct table writes (no insert/update grants on rewards tables), replayed reward
requests, **the coin balance stored in the cloud** for v1.3.0 saves (bounded by the ceiling).

**Mitigated only:**
the local balance on the phone (Lucky Patcher / memory editors can change it offline and can fake a
local Myket "success" — the cloud copy is clamped but the offline game still uses the local number);
gameplay earnings (cases, chest, wheel, ads) are bounded by generous per-day/per-case allowances,
not proven; spend reporting relies on the client; ad completion is reported by the client (Tapsell
server-side verification is not available); v1.2.0 saves are audit-only until `enforce_legacy` is
switched on; balances inflated before v1.3.0 are grandfathered.
