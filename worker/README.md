# Zaviye Penhan — Cloudflare Worker backend

Live URL: https://zaviye-penhan-api.hh09981960321.workers.dev

| Route | Method | What |
|---|---|---|
| `/health` | GET | status, revision, whether the Gemini / notification secrets are set |
| `/api/ai/test`, `/api/ai/interrogate`, `/api/ai/verdict` | POST | Gemini proxy, fallback chain `gemini-3.1-flash-lite` → `gemini-flash-lite-latest` → `gemini-3-flash-preview` → `gemini-flash-latest` (any 404 / 429 / 5xx / timeout / off-schema reply moves to the next model; if the first model is silent for 2.8 s the next one is started in parallel and the first valid answer wins; whole chain capped at 8.2 s) |
| `/api/content/manifest` | GET | online stages/seasons manifest (KV) read by the game on launch — `ETag` + `If-None-Match` → `304` |
| `/api/content/version` | GET | lightweight version check used by the Android notification worker (`ETag`/`304`) |
| `/api/notifications/broadcast` | GET | broadcast notifications for signed-out players (`?since=&since_id=`, `ETag`/`304`) |
| `/api/app/config` | GET / PUT | force-update / update-available gate (`ETag`/`304`; PUT needs `X-Admin-Token`) — see `docs/force-update.md` |
| `/api/admin/notify` | POST | create a notification (header `X-Admin-Token`) — see `docs/notifications.md` |
| `/api/content/manifest` | PUT | publish new stages (header `X-Admin-Token`) |
| `/api/rewards/config` | GET | gift-code / Telegram-reward config for the app — see `docs/rewards.md` |
| `/api/rewards/redeem`, `/api/rewards/telegram/start`, `/api/rewards/telegram/claim` | POST | player rewards (Supabase JWT + `X-ZP-Ts` + `X-ZP-Nonce`, per-IP/per-user limits) |
| `/api/purchases/verify` | POST | Myket receipt RSA check → ledger credit (unique purchase token); forged / reused receipts are flagged |
| `/api/purchases/check` | POST | receipt signature check without a ledger write (signed-out players); `/health.purchaseKeyFp` = key fingerprint |
| `/api/telegram/webhook` | POST | Telegram bot webhook (secret_token derived from `TELEGRAM_BOT_TOKEN`) |
| `/api/admin/gift-codes`, `/api/admin/telegram/setup` | POST | admin (`X-Admin-Token`) |
| `/api/panel/auth/status`, `/api/panel/auth/pin`, `/api/panel/auth/logout`, `/api/panel/rpc` | POST | private admin app: Supabase JWT + allowlist + PIN session (`X-ZP-Admin-Session`) — see `docs/admin-panel.md` |
| `/api/auth/register`, `/api/auth/login` | POST | mobile + password accounts (PBKDF2-SHA256, 100k iterations, random salt, lockout after 8 failures) |
| `/api/cloud/sync` | POST | save progress (Bearer token) |
| `/api/cloud/save` | GET | read progress (Bearer token) |

Bindings: D1 `zaviye-penhan-db` (tables in `schema.sql`: `users`, `ai_replies`, `req_nonces`), KV `zaviye-penhan-content`, rate limiters.
Secrets (Cloudflare, never in git): `GEMINI_API_KEY`, `TOKEN_SECRET`, `ADMIN_TOKEN`, `SUPABASE_ANON_KEY`,
`SUPABASE_PUBLISHABLE_KEY`, `MYKET_RSA_PUBLIC_KEY` (set 2026-12-09), `TELEGRAM_BOT_TOKEN` (not set yet = channel reward off).

## Publishing a new stage / Season 2 without a Myket update

Body = the same `RemoteContentPayload` shape the game uses (`src/types/game.ts`):

```bash
curl -X PUT https://zaviye-penhan-api.hh09981960321.workers.dev/api/content/manifest \
  -H "X-Admin-Token: <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  --data @content-v2.json
```

`version` must be higher than the current one, and each stage needs `id, title, narrative, hiddenTruth` and exactly 5 `clues`.
Players get it on next launch; players in the "تموم‌کرده" segment also get a notification.
A successful PUT also creates one broadcast inbox notification (`kind: case`, `refKey: manifest:<version>`);
add `?notify=0` to the URL to publish silently.

## Chat message envelope (AI replies)

The v1.2.0 app reads only `verdict, hint, source, modelUsed` (interrogate) and
`solved, warmth, feedback, source, modelUsed` (verdict). Those fields keep their meaning. Added fields:

| field | meaning |
|---|---|
| `id` | server message id (uuid), also sent as `X-Request-Id` |
| `clientMsgId` | echo of the optional client id (`[A-Za-z0-9_-]{6,64}`) |
| `serverTime` | ms epoch when the reply was produced |
| `latencyMs` | Worker processing time |

Text is normalised server-side: no markdown / emoji / wrapping quotes, whitespace collapsed,
cut at a sentence end or word boundary (`hint` ≤ 140, `feedback` ≤ 220 chars) — never mid-word.

**Idempotency:** a request carrying `clientMsgId` is stored in D1 `ai_replies` for 30 min; a retry
with the same id (same case) replays the stored reply (`X-Idempotent-Replay: 1`) instead of asking
the model again. Requests without `clientMsgId` (v1.2.0) behave exactly as before.

**Failure contract:** if no model gives a valid answer within 8.2 s the Worker returns
`502 {"error":"AI_UNAVAILABLE"}` (before the client's 9 s abort), and the app answers with its
offline judge — so a reply always arrives.

Admin diagnostics: with `X-Admin-Token`, error responses include `detail`, and an
`X-Probe: {"models":["…"],"thinking":{…}|null}` header forces a model / thinking config (used for latency probing).

## Notifications (inbox)

See `../docs/notifications.md`. Quick version:

```bash
curl -X POST https://zaviye-penhan-api.hh09981960321.workers.dev/api/admin/notify \
  -H "X-Admin-Token: <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"رویداد آخر هفته","body":"جمعه سکه دوبرابر!","kind":"event","refKey":"event-2026-12-11"}'
```

## Redeploy

`npx wrangler deploy` from this folder (wrangler.toml has all bindings). Secrets persist across deploys.

Without wrangler (Cloudflare API): bundle with
`npx esbuild worker/src/index.ts --bundle --format=esm --platform=neutral --target=es2022 --outfile=index.js`
and `PUT /accounts/<id>/workers/scripts/zaviye-penhan-api` as multipart (`metadata` + `index.js`).
The metadata **must** contain `"keep_bindings": ["secret_text"]` (otherwise the secrets are wiped)
and list the D1, KV and ratelimit bindings explicitly. Typecheck with `npm run lint:worker`.
