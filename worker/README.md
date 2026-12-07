# Zaviye Penhan — Cloudflare Worker backend

Live URL: https://zaviye-penhan-api.hh09981960321.workers.dev

| Route | Method | What |
|---|---|---|
| `/health` | GET | status (+ whether the Gemini secret is set) |
| `/api/ai/test`, `/api/ai/interrogate`, `/api/ai/verdict` | POST | Gemini proxy, fallback chain `gemini-3.1-flash-lite` → `gemini-2.5-flash` → `gemini-flash-latest` (any 429 / error / timeout moves to the next model) |
| `/api/content/manifest` | GET | online stages/seasons manifest (KV) read by the game on launch |
| `/api/content/version` | GET | lightweight version check used by the Android notification worker |
| `/api/content/manifest` | PUT | publish new stages (header `X-Admin-Token`) |
| `/api/auth/register`, `/api/auth/login` | POST | mobile + password accounts (PBKDF2-SHA256, 100k iterations, random salt, lockout after 8 failures) |
| `/api/cloud/sync` | POST | save progress (Bearer token) |
| `/api/cloud/save` | GET | read progress (Bearer token) |

Bindings: D1 `zaviye-penhan-db` (table in `schema.sql`), KV `zaviye-penhan-content`, rate limiters.
Secrets (Cloudflare, never in git): `GEMINI_API_KEY`, `TOKEN_SECRET`, `ADMIN_TOKEN`.

## Publishing a new stage / Season 2 without a Myket update

Body = the same `RemoteContentPayload` shape the game uses (`src/types/game.ts`):

```bash
curl -X PUT https://zaviye-penhan-api.hh09981960321.workers.dev/api/content/manifest \
  -H "X-Admin-Token: <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  --data @content-v2.json
```

`version` must be higher than the current one, and each stage needs `id, title, narrative, hiddenTruth` and exactly 5 `clues`.
Players get it on next launch; players in the "تموم‌کرده" segment also get a notification.

## Redeploy

`npx wrangler deploy` from this folder (wrangler.toml has all bindings). Secrets persist across deploys.
