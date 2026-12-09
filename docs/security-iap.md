# Purchases, rewards & balance: security audit (v1.3.0, 2026-12-09)

Scope: Myket in-app purchases, coin grants and the cloud-save balance of the released v1.3.0
(versionCode 4). Server parts are live; client parts are on branch `hardening/iap` (not released).

## 1. Path by path

| Path | Before (1.3.0 as released) | Now | Status |
|---|---|---|---|
| Myket purchase → **ledger** | Worker checks RSA signature (SHA1withRSA, key = the one in the APK, fingerprint `0c2b533645cadcd6` shown on `/health`), package, SKU, `purchaseState`; SQL: coins from a fixed server table, unique `purchase_token` + `order_id` | unchanged + every definitive rejection (bad signature, wrong package/SKU, not purchased, missing token, token/order already used) is recorded (`zp_srv_flag_receipt`) | **server-locked** |
| Myket purchase → **local balance** | credited by the app as soon as the billing bridge said "purchased", before/without the server (a Lucky-Patcher fake answer added coins on the phone) | live server: a flagged receipt's pack coins are removed from the next cloud upload; `hardening/iap` app: credits only after the server accepts the receipt (signed out: `/api/purchases/check`), offline = deferred, credited later | **mitigated** in 1.3.0, **server-gated** with the next release |
| Purchase while signed out | receipt queued, verified on sign-in | same; `hardening/iap` checks the signature before crediting even when signed out | mitigated → client update |
| Cloud save balance (`game_saves`) | clamped to a lifetime ceiling whose unused headroom grows ~1600/day; only when the save carried `acv>=1` | daily budget from the **stored** balance: + verified credits (exactly once) + 130 per newly solved case (high-water, ≤40 cases, ≤25 per save) + 1000/day gameplay budget (carry-over ≤3 days); lifetime ceiling kept as outer bound; **sticky** enforcement (no `acv` downgrade); never negative; silent clamp | **server-locked** (bounded by the budget) |
| Server wins on mismatch | upload → clamped value returned → app cuts the same amount locally (`adoptServerClamp`); sign-in on a device restores the cloud save | unchanged (no lock, no error dialog) | server-locked for signed-in players |
| Legacy (pre-1.3.0) saves | audit only (an edited balance was stored as is) | still not strict (honest 1.2.0 buyers have no receipts), but capped at lifetime ceiling + 25,000 | mitigated until `enforce_legacy` |
| Rewarded ads | coins granted locally; server cap was only advisory (`denied` ignored) | ledger rows are capped server-side (`ad:` never counts as a credit); `hardening/iap` app honours `denied` | mitigated (no server-side ad proof exists for Tapsell) |
| Daily chest, lucky wheel, case rewards, static promo codes | local | local; bounded by the daily budget / per-case allowance | **client-only** (bounded) |
| Gift codes, Telegram reward, account bonus, referrals, admin gifts (`coin_grants`) | server functions, unique `ref_key`, claimed once | unchanged | server-locked |
| Referrals (abuse) | inviter paid when the referee's save has `solved_count>=1` (client-written); 5/day, 50 total | unchanged | mitigated (max 4,000 coins per inviter) |
| Spend reporting (`zp_record_spends`) | negative ledger rows only, client-reported | no longer affects the strict bound (base = stored balance) | n/a |
| Direct table writes | RLS: no insert/update on ledger, grants, purchases; `zp_srv_*` need the admin token | re-tested live | server-locked |

## 2. Live changes (2026-12-09)

* **Supabase migration `006_iap_hardening.sql`** (applied): `ac_state` budget columns,
  `zp_private.forged_receipts`, `zp_private.ledger_counted`, `zp_srv_flag_receipt`, `zp_srv_purchase_used`,
  new `game_saves_guard` (keeps the admin panel's `zp.admin_edit` bypass, `admin_coin_debits` and
  restricted-account hold), `zp_coin_status` shows `enforced` / `budget_left`.
  Config `reward_config.anticheat`: `budget_daily 1000`, `budget_bank_days 3`, `legacy_slack 25000`,
  `max_cases 40`, `penalize_forged true` (kill switch for the receipt penalty).
* **Worker** revision `2026-12-09-iap`: forged-receipt flagging, `POST /api/purchases/check`,
  `/health.purchaseKeyFp`.

`enforce_legacy` stays **off**: Myket still lists 1.2.0 as the latest build in `/api/app/config`, and a
1.2.0 player who bought coins has no receipt the server could credit, so strict rules would cut paid
coins. Turn it on right after force update makes versionCode 4 the minimum:
`update public.reward_config set value = jsonb_set(value,'{enforce_legacy}','true') where key='anticheat';`

### Tuning / rollback

```sql
-- disable the forged-receipt penalty (flags are still logged)
update public.reward_config set value = jsonb_set(value,'{penalize_forged}','false') where key='anticheat';
-- looser daily budget
update public.reward_config set value = jsonb_set(value,'{budget_daily}','1500') where key='anticheat';
-- review
select kind, detail, created_at from zp_private.ac_events order by id desc limit 50;
select * from zp_private.forged_receipts order by created_at desc;
```

## 3. What still needs a client update (`hardening/iap`, not released)

1. Credit a pack only after the server accepted its receipt (`confirmPurchaseReceipt`), no receipt =
   nothing credited, offline = deferred and credited by a later flush (never dropped while owed).
2. Rewarded ads: a server `denied` grants nothing.
3. Remaining client-only by design: chest / wheel / case rewards and the local balance of players who
   never sign in (an offline-only game cannot be server-authoritative; their coins never reach the server).
4. Optional later: Myket developer API check (`POST developer.myket.ir/api/partners/applications/
   ir.zaviyepenhan.game/purchases/products/{sku}/verify` with `X-Access-Token` from the Myket console →
   in-app products → «توکن صحت‌سنجی») as a second opinion that also sees refunds. Needs the console
   token stored as Worker secret `MYKET_ACCESS_TOKEN`; not implemented.

## 4. Live tests (throwaway users, deleted afterwards)

| Test | Result |
|---|---|
| forged signature / wrong package / SKU mismatch / unknown SKU / purchaseState≠0 | 400 `bad_signature` / `wrong_package` / `wrong_sku` / `bad_request` / `not_purchased` |
| replayed request nonce / stale timestamp / no JWT / forged JWT | 409 / 400 / 401 / 401 |
| signed-out `/api/purchases/check` with forged receipt | `valid:false` |
| insert into `coin_ledger`, `coin_grants`, `myket_purchases` | 403 (42501) |
| `zp_srv_record_purchase` / `zp_srv_flag_receipt` without admin token | `unauthorized` |
| negative spend items | `recorded: 0` |
| valid purchase recorded (SQL, test token, rolled back) | credited once; same user retry `duplicate`; other user `token_used`; new token + same order `order_used`; unknown SKU rejected |
| honest save after a verified 10,000 pack (+50 gameplay) | stored in full (10,300) |
| save 800 → fake +5,000 | 1,500 (rest of the day's budget) |
| same account, save without `acv`, 999,999 | unchanged (sticky) |
| negative balance | 0 |
| solved_count 1 → 40 with 99,999 | 3,250 (25 cases × 130) |
| forged coins_1500 receipt, then upload 1000+1500+100 | 1,100 (fake pack removed, legit 100 kept) |
| legacy client, brand-new account, 1e9 | 30,510 (lifetime ceiling + legacy slack), was 1e9 before |
| admin debit 300 / restricted account | 870 / growth held (admin panel behaviour intact) |
| Worker crypto accept path | unit test with a generated RSA key (`worker/src/rewards.test.ts`) |

## 5. Real purchase test (coins_500, phone only)

Use v1.3.0 installed from Myket (Myket app signed in), Google sign-in in the game.

1. Note the balance in the game. Settings → cloud sync («همگام‌سازی») once.
2. Shop → «کیسه سکه» (coins_500, 19,000 toman) → pay in Myket.
3. Expected in the app: celebration, +500 coins. Wait ~10 s, sync again.
4. Expected in the database (SQL editor or admin panel):

```sql
select purchase_token, order_id, sku, coins, user_id, verified_at from public.myket_purchases order by verified_at desc limit 3;
-- exactly 1 new row, sku coins_500, coins 500, your user id
select delta, reason, ref_key, created_at from public.coin_ledger where reason like 'myket:%' order by id desc limit 3;
-- exactly 1 row +500 'myket:coins_500'
select coins from public.game_saves where user_id = '<your id>';      -- old balance + 500 (+ anything earned)
select kind, detail from zp_private.ac_events where user_id = '<your id>' order by id desc limit 5;
-- no 'forged_receipt', no 'clamped'
```

5. Duplicates: close and reopen the game twice and sync again → still exactly one `myket_purchases`
   row and one `myket:` ledger row (retries answer `duplicate:true`). The app removes the receipt after
   the first success, so a second credit cannot come from the same device; a replay of the same
   receipt from another account answers `token_used` and is flagged (tested above with a test token).
6. If something looks wrong: `select * from zp_private.forged_receipts where user_id = '<your id>';`
   should be empty. If not, switch `penalize_forged` off and report it.
