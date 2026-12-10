# Force update / "update available" (server-controlled)

The app asks the Worker for a small version-gate config on startup and when it comes back to the
foreground (throttled: every 15 min, every 60 s while blocked). Implemented in
`src/logic/forceUpdate.ts` (pure rules, shared with the Worker), `src/services/appVersionGate.ts`
(fetch + cache), `src/components/useAppVersionGate.ts` and `src/components/ForceUpdateModal.tsx`.

| running versionCode | what the player sees |
|---|---|
| `< minVersionCode` | **hard gate**: full-screen modal, no close button, Android back only sends the app to the background |
| `>= minVersionCode` and `< latestVersionCode` | **soft card**: same modal with «بعداً یادم بنداز» / ✕, shown once per `latestVersionCode` |
| `>= latestVersionCode` | nothing |

The running versionCode comes from Capacitor `App.getInfo().build` on Android (fallback: the
`versionCode` in `android/app/build.gradle`, baked in at build time). Unknown version = never gated.

**Fail-open:** a failed / offline / timed-out (4 s) request never blocks. The last good answer is
cached in `localStorage` (`zavieh_penhan_app_config_v1`); offline, only a cached answer that says
"blocked" and is younger than 24 h keeps the gate up. A soft card is never shown from cache.
An online answer always wins, so lowering `minVersionCode` un-blocks players on their next resume.

The store button opens Myket via the native `ZaviehNative.openStore` (intent `myket://details?id=…`
to package `ir.mservices.market`, then any app for that link, then the https page).

## Endpoint

* `GET  /api/app/config` — public, `ETag` + `If-None-Match` → `304`, `Cache-Control: public, max-age=60`
* `PUT  /api/app/config` — header `X-Admin-Token`; **partial update** (fields you leave out keep their value)

Fields: `minVersionCode`, `latestVersionCode`, `latestVersionName`, `storeUrl` (https myket.ir only),
`storeDeepLink` (`myket://…` only), `title` / `message` (hard gate), `softTitle` / `softMessage`,
`changelog` (array of short Persian lines, max 12 × 140 chars, shown as a numbered list), `updatedAt` (set by the server).
`latestVersionCode` is raised to `minVersionCode` automatically if you only raise the minimum.
Stored in KV `zaviye-penhan-content` under `config:app`. Edge KV caching means a change can take up to ~1 min to show.

Live values at Stage 6 (nothing shown to anyone): `minVersionCode 0`, `latestVersionCode 3`
(= v1.2.0), changelog pre-filled with the next version's features.

## Flipping the gate

```bash
API=https://zaviye-penhan-api.hh09981960321.workers.dev
TOKEN="<ADMIN_TOKEN>"   # from your password manager, never commit it

# 1) After the new build (e.g. versionCode 4 / 1.3.0) is LIVE on Myket: soft "update available"
curl -X PUT "$API/api/app/config" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"latestVersionCode":4,"latestVersionName":"1.3.0"}'

# 2) When older builds must stop (e.g. legacy Supabase key revoked): hard gate
curl -X PUT "$API/api/app/config" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"minVersionCode":4}'

# Undo / emergency off
curl -X PUT "$API/api/app/config" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"minVersionCode":0,"latestVersionCode":3}'

# Edit the changelog
curl -X PUT "$API/api/app/config" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" \
  -d '{"changelog":["خط اول","خط دوم"]}'

# Check
curl -s "$API/api/app/config"
```

Only raise `minVersionCode` / `latestVersionCode` once Myket has **approved and published** that
versionCode, otherwise players are sent to a store page that still has the old build.
v1.2.0 (versionCode 3) has no gate code at all; the gate works from the first build that contains it.

## 1.3.3: release.json (single source of the newest version's info)

`release.json` (repo root) holds `versionCode`, `versionName`, `changelog`, `storeUrl`, `storeDeepLink`, `message`,
`storePublished`. The Worker bundles it (rev 2026-12-10-v133-r2+) and merges it into `/api/app/config`
(`latestVersionCode`, `latestVersionName`, `changelog`, soft message, store link) **only after the store publish**:
either `storePublished: true` in release.json (needs a Worker deploy) or, without a deploy,

```bash
curl -X PUT "$API/api/app/config" -H "X-Admin-Token: $TOKEN" -H "Content-Type: application/json" -d '{"publishedVersionCode":7}'
```

It never lowers an admin `latestVersionCode` and never touches `minVersionCode` (the hard gate stays manual), so a
forced lock can never happen automatically. Older apps (1.2.0–1.3.2) read the same fields as before.
`src/logic/releaseInfo.test.ts` checks release.json and that `android/app/build.gradle` matches it.
