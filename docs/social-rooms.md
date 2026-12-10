# Friends & co-op rooms (1.3.3)

Server: `supabase/migrations/018_social_rooms.sql` (live 2026-12-10, rollback `018_rollback.sql`). Client:
`src/logic/social.ts` (pure), `src/services/socialApi.ts` (RPCs, cache, Realtime nudge), `src/components/SocialModal.tsx`.
Entry: profile sheet → «شناسه بازیکن» (tap = copy) and «دوستان و اتاق بازی». Signed-in players only.

* **Player id** — `profiles.player_no`, random 8 digits (10000000–99999999), unique, assigned by trigger / on first use.
  Shown as «۱۲۳۴ ۵۶۷۸». Input accepts Persian/Arabic digits, spaces, dashes.
* **Friends** — `friend_links` (pending / accepted / rejected). `zp_friend_invite` refuses invalid id, unknown id,
  self, already friends, already pending, re-invite within 24 h of a reject, >100 friends, >20 pending, >30/day, 10/min.
  Inviting someone who already invited you accepts both. `zp_friend_respond` is idempotent. `zp_friend_remove`.
  The last answer is cached in localStorage (`zavieh_penhan_social_v1`), so statuses show offline.
* **Rooms** — `game_rooms` with a 5-char code from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (referral codes are 6 chars).
  2–4 players, host = creator (moves to the earliest member when the host leaves; an empty room closes).
  Lobby expires after 30 min, a game after 120 min (lazy expiry on every call). Create 4/min + 15/day, join 12/min.
  Members must be friends to be invited by id; anyone with the code may join a lobby.
  Start: host only, ≥2 members, all ready. Joining a started room is refused, except a member reconnecting.
* **Co-op** — one shared case (picked from the host's unlocked cases). Each member asks yes/no questions through the
  normal AI path (`askInterrogator`, strict server answers) and posts question + answer to the room
  (`zp_room_post`, shared pool of 16, one post per member per 3 s, idempotent per nonce so a retry after a network
  drop applies once). A verdict is judged with `judgeFinalVerdict`; a solved verdict finishes the room.
* **Reward / economy** — a solved room grants every member still in it 40 coins through `coin_grants`
  (ledger + cloud-save ceiling apply as for every grant), at most 3 per player per Tehran day
  (`reward_config.social`). The solo case progress is not changed by co-op play.
* **Live sync** — clients poll `zp_room_state(room, since_event_id)` (2.5 s playing / 4 s lobby, ×4 when hidden,
  exponential back-off on errors, max 30 s) and send a Realtime *broadcast* «nudge» after each change so the others
  poll at once. If Realtime cannot connect the room still works by polling. Polling also refreshes presence
  (`last_seen`, online = seen in the last 25 s).
* Kill switch: `update reward_config set value = jsonb_set(value, '{enabled}', 'false') where key = 'social';`
  Live test: `at/tests/t9_social.py` (56 checks).

Known limits: verdict correctness is judged on the client (same as solo play); the co-op bonus is capped so a forged
"solved" can earn at most 120 coins/day. No matchmaking by design.
