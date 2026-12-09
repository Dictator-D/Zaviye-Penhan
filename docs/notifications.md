# Notification inbox

The bell on the HUD (a small chip on the avatar) opens the in-game inbox. Its content comes from
the Supabase table `public.notifications`, so the server can send coins news, new-case alerts,
system messages and events **without an app update**.

Schema and functions: `supabase/migrations/002_notifications.sql`.

| column | meaning |
|---|---|
| `user_id` | `NULL` = broadcast to every player, otherwise one player (`auth.users.id`) |
| `kind` | `coin` · `case` · `system` · `event` · `message` (icon in the app) |
| `title` | 1–120 chars (required) |
| `body` | up to 1000 chars |
| `payload` | free JSON (e.g. `{"amount":50}`) |
| `ref_key` | optional unique idempotency key — sending the same key twice creates one row |
| `starts_at` | scheduled delivery (default now) |
| `expires_at` | optional; expired rows disappear from every inbox |
| `deleted_at` | soft delete; clients drop the row on their next sync |

Players can only **read** (row-level security: broadcast rows + their own rows, through the
`zp_notifications_sync` function). Nobody can insert/update from the app.

## Sending a notification

### 1. SQL (Supabase SQL editor / Management API)

```sql
-- broadcast to everyone
insert into public.notifications (kind, title, body, ref_key)
values ('system', 'به‌روزرسانی سرور', 'بازجویی‌ها حالا سریع‌تر پاسخ می‌گیرند.', 'sys-2026-12-09');

-- one player
insert into public.notifications (user_id, kind, title, body)
values ('00000000-0000-0000-0000-000000000000', 'message', 'سلام کارآگاه', 'پیام شخصی برای تو.');

-- scheduled + expiring event
insert into public.notifications (kind, title, body, starts_at, expires_at)
values ('event', 'آخر هفته سکه دوبرابر', 'جمعه همه جوایز دوبرابر است.',
        '2026-12-11 08:00+03:30', '2026-12-12 00:00+03:30');

-- take one back
update public.notifications set deleted_at = now() where id = 42;
```

### 2. Worker admin endpoint

```bash
curl -X POST https://zaviye-penhan-api.hh09981960321.workers.dev/api/admin/notify \
  -H "X-Admin-Token: <ADMIN_TOKEN>" -H "Content-Type: application/json" \
  -d '{"title":"…","body":"…","kind":"system","userId":null,"refKey":"optional-unique-key",
       "payload":{},"startsAt":null,"expiresAt":null}'
```

The Worker forwards to `zp_admin_notify(...)`, which checks the token against a SHA-256 hash kept
in `zp_private.admin_config` (not exposed through the API, not in git).

### 3. Automatic notifications

* **Coins:** every insert into `public.coin_grants` (account bonus, referrals, `admin_gift`, …)
  creates a per-user `coin` notification (trigger `coin_grants_notify`). Giving coins is therefore
  one SQL statement and the player is told about it:
  ```sql
  insert into public.coin_grants (user_id, amount, reason, ref_key)
  values ('<user uuid>', 50, 'admin_gift', 'gift-<unique>');
  ```
  The app collects the coins on its next sync (outside a case), with the usual celebration.
* **New content:** `PUT /api/content/manifest` creates one broadcast `case` notification per new
  manifest version (`ref_key = manifest:<version>`; add `?notify=0` to skip).

## How the app syncs (next release)

* signed in → RPC `zp_notifications_sync(p_since, p_since_id, p_limit)`; signed out → Worker
  `GET /api/notifications/broadcast` (ETag / 304, 30 s edge memo)
* incremental cursor `(sync_at, id)` kept as the exact server string; tombstones remove rows
* polls only while the app is visible and online: every 60 s signed in, 5 min signed out,
  exponential backoff up to 15 min on errors; first sync 2.5 s after launch
* read marks are local first, then batched to `zp_notifications_mark_read` (retried when offline);
  broadcast read state is stored per player in `notification_reads`
* the first sync on a device only sets the badge; later new rows show the compact preview
