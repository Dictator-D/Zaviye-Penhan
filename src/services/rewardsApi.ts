/**
 * v1.3.0 rewards & anti-cheat client (docs/rewards.md).
 *
 *  - Gift codes and the Telegram channel reward go through the Worker (per-IP + per-user rate
 *    limits, timestamp + nonce replay protection) which calls SECURITY DEFINER SQL functions.
 *    Coins arrive through the existing zp_claim_coin_grants() claim, so a retry never pays twice.
 *  - Myket receipts are verified on the server (RSA signature + unique purchase token) and
 *    recorded in the coin ledger; they are queued locally until a definitive answer arrives.
 *  - Local coin spends of signed-in players are reported to the ledger (idempotent ids).
 *  - Rewarded ads ask the server for today's quota (fail-open offline: the save ceiling bounds it).
 */
import { CLOUD_API_BASE_URL } from '../config/cloudConfig';
import { getSupabase } from './supabaseClient';
import {
  type PurchaseReceipt,
  type SpendItem,
  type PurchaseCreditDecision,
  GIFT_ERRORS_FA,
  RECEIPT_MAX_ATTEMPTS,
  TELEGRAM_ERRORS_FA,
  dropSentSpends,
  enqueueReceipt,
  enqueueSpend,
  interpretAdRewardRpc,
  isUncreditedReceipt,
  messageFor,
  purchaseCreditDecision,
  randomId,
  receiptOutcome,
} from '../logic/rewards';
import {
  interpretChestRpc,
  interpretWheelRpc,
  withFallbackTimeout,
  type ServerChestResult,
  type ServerWheelMode,
  type ServerWheelResult,
} from '../logic/serverRewards';
import { interpretSkipRpc, type SkipServerAnswer } from '../logic/caseSkip';
import { addCreditedToken, hasCreditedToken, planNativeAdoption } from '../logic/purchaseLedger';
import type { ExternalMyketBillingBridge } from './myketBilling';

const SPEND_QUEUE_KEY = 'zavieh_penhan_spend_queue_v1';
const RECEIPT_QUEUE_KEY = 'zavieh_penhan_receipt_queue_v1';
const REWARD_CONFIG_KEY = 'zavieh_penhan_reward_config_v1';
/** 1.3.3: purchase tokens whose coins were already added on this device (exactly-once crediting) */
const CREDITED_TOKENS_KEY = 'zavieh_penhan_credited_tokens_v1';
const COIN_SKU_COINS: Record<string, number> = { coins_500: 500, coins_1500: 1500, coins_4000: 4000, coins_10000: 10000 };
const REQUEST_TIMEOUT_MS = 9000;

function readList<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}
function writeList<T>(key: string, list: T[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // storage full / private mode: the server ceiling still bounds the balance
  }
}

let tokenProvider: () => Promise<string | null> = sessionAccessToken;
/** Tests only: replace the session lookup (no Supabase in unit tests). Pass null to restore. */
export function __setAccessTokenProviderForTests(fn: (() => Promise<string | null>) | null): void {
  tokenProvider = fn ?? sessionAccessToken;
}
function accessToken(): Promise<string | null> {
  return tokenProvider();
}

async function sessionAccessToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

type ApiResult = { status: number; body: Record<string, unknown> | null };

/** POST to the Worker with JWT + X-ZP-Ts + X-ZP-Nonce. status 0 = network failure (ambiguous). */
async function postWorker(path: string, payload: Record<string, unknown>): Promise<ApiResult> {
  const jwt = await accessToken();
  if (!jwt) return { status: 401, body: { ok: false, error: 'not_authenticated' } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${CLOUD_API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
        'X-ZP-Ts': String(Date.now()),
        'X-ZP-Nonce': randomId(),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

/* ----------------------------------------------------------------------------
 * Config
 * -------------------------------------------------------------------------- */
export interface RewardConfig {
  telegram: { enabled: boolean; channel?: string; bot?: string; reward?: number };
}

export function cachedRewardConfig(): RewardConfig {
  try {
    const raw = window.localStorage.getItem(REWARD_CONFIG_KEY);
    if (raw) return JSON.parse(raw) as RewardConfig;
  } catch {
    // ignore
  }
  return { telegram: { enabled: false } };
}

export async function fetchRewardConfig(): Promise<RewardConfig> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${CLOUD_API_BASE_URL}/api/rewards/config`, { signal: controller.signal });
    if (!res.ok) return cachedRewardConfig();
    const d = (await res.json()) as { telegram?: RewardConfig['telegram'] };
    const cfg: RewardConfig = {
      telegram:
        d.telegram && d.telegram.enabled && d.telegram.channel && d.telegram.bot
          ? { enabled: true, channel: d.telegram.channel, bot: d.telegram.bot, reward: Number(d.telegram.reward) || 100 }
          : { enabled: false },
    };
    try {
      window.localStorage.setItem(REWARD_CONFIG_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
    return cfg;
  } catch {
    return cachedRewardConfig();
  } finally {
    clearTimeout(timer);
  }
}

/* ----------------------------------------------------------------------------
 * A. Gift codes
 * -------------------------------------------------------------------------- */
export type GiftRedeemResult =
  | { ok: true; reward: number; duplicate: boolean; label: string }
  | { ok: false; error: string; message: string };

export async function redeemGiftCode(code: string): Promise<GiftRedeemResult> {
  const { status, body } = await postWorker('/api/rewards/redeem', { code });
  if (status === 200 && body?.ok) {
    return {
      ok: true,
      reward: Number(body.reward) || 0,
      duplicate: Boolean(body.duplicate),
      label: typeof body.label === 'string' ? body.label : 'کد هدیه',
    };
  }
  const error = (status === 0 ? 'unavailable' : (body?.error as string | undefined)) || 'unavailable';
  return { ok: false, error, message: messageFor(GIFT_ERRORS_FA, error, GIFT_ERRORS_FA.invalid_code) };
}

/* ----------------------------------------------------------------------------
 * B. Telegram channel reward
 * -------------------------------------------------------------------------- */
export type TelegramClaimResult =
  | { ok: true; reward: number; duplicate: boolean }
  | { ok: false; error: string; message: string };

export async function claimTelegramReward(): Promise<TelegramClaimResult> {
  const { status, body } = await postWorker('/api/rewards/telegram/claim', {});
  if (status === 200 && body?.ok) {
    return { ok: true, reward: Number(body.reward) || 0, duplicate: Boolean(body.duplicate) };
  }
  const error = (status === 0 ? 'unavailable' : (body?.error as string | undefined)) || 'unavailable';
  return { ok: false, error, message: messageFor(TELEGRAM_ERRORS_FA, error, TELEGRAM_ERRORS_FA.unavailable) };
}

/** true when this account already got the channel reward (hides the buttons). */
export async function fetchTelegramRewarded(): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { data, error } = await sb.rpc('zp_telegram_status');
    return !error && Boolean((data as { rewarded?: boolean } | null)?.rewarded);
  } catch {
    return false;
  }
}

export async function startTelegramLink(): Promise<
  { ok: true; botUrl: string; channelUrl: string } | { ok: false; error: string; message: string }
> {
  const { status, body } = await postWorker('/api/rewards/telegram/start', {});
  if (status === 200 && body?.ok && typeof body.botUrl === 'string' && typeof body.channelUrl === 'string') {
    return { ok: true, botUrl: body.botUrl, channelUrl: body.channelUrl };
  }
  const error = (status === 0 ? 'unavailable' : (body?.error as string | undefined)) || 'unavailable';
  return { ok: false, error, message: messageFor(TELEGRAM_ERRORS_FA, error, TELEGRAM_ERRORS_FA.unavailable) };
}

/* ----------------------------------------------------------------------------
 * C. Myket receipts
 *  hardening/iap: a pack's coins are added locally only after the server accepted its receipt
 *  (signed in: /verify, which also credits the ledger; signed out: /check). A receipt the server
 *  could not answer yet stays queued uncredited and is credited by a later flush.
 * -------------------------------------------------------------------------- */
export function queuePurchaseReceipt(r: Omit<PurchaseReceipt, 'addedAt' | 'attempts'>): void {
  writeList(RECEIPT_QUEUE_KEY, enqueueReceipt(readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY), { ...r, addedAt: Date.now(), attempts: 0 }));
}

export function pendingReceiptCount(): number {
  return readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).length;
}

function updateReceipt(token: string, patch: Partial<PurchaseReceipt>): void {
  writeList(RECEIPT_QUEUE_KEY, readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).map((q) => (q.token === token ? { ...q, ...patch } : q)));
}
function removeReceipt(token: string): void {
  writeList(RECEIPT_QUEUE_KEY, readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).filter((q) => q.token !== token));
}

/** 1.3.3: was this purchase token already paid out on this device? */
export function isTokenCredited(token: string): boolean {
  return hasCreditedToken(readList<string>(CREDITED_TOKENS_KEY), token);
}
/** 1.3.3: written BEFORE the coins are added (a crash can lose a credit, never pay twice). */
function markTokenCredited(token: string): void {
  writeList(CREDITED_TOKENS_KEY, addCreditedToken(readList<string>(CREDITED_TOKENS_KEY), token));
}

/** 1.3.3: SKUs with a paid purchase whose coins still wait for the server («در حال بررسی»). */
export function pendingPurchaseSkus(): string[] {
  return [...new Set(readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).filter(isUncreditedReceipt).map((q) => q.sku))];
}

/** Called when a deferred purchase was accepted by the server: add its coins locally (once). */
export type PurchaseCreditHandler = (coins: number, sku: string) => void;
let creditHandler: PurchaseCreditHandler | null = null;
export function setPurchaseCreditHandler(fn: PurchaseCreditHandler | null): void {
  creditHandler = fn;
}

function currentReceipt(token: string): PurchaseReceipt | undefined {
  return readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).find((q) => q.token === token);
}

function creditDeferred(snapshot: PurchaseReceipt): boolean {
  const r = currentReceipt(snapshot.token);
  if (!r || !isUncreditedReceipt(r)) return true; // already credited (or gone): never pay twice
  if (isTokenCredited(r.token)) {
    updateReceipt(r.token, { credited: true }); // paid before (e.g. adopted twice): never again
    return true;
  }
  if (!creditHandler || !(Number(r.coins) > 0)) return false;
  markTokenCredited(r.token);
  updateReceipt(r.token, { credited: true }); // mark first: a crash can never pay twice
  creditHandler(Number(r.coins), r.sku);
  return true;
}

async function checkReceiptSignedOut(r: PurchaseReceipt): Promise<ApiResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${CLOUD_API_BASE_URL}/api/purchases/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku: r.sku, originalJson: r.originalJson, signature: r.signature }),
      signal: controller.signal,
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the server about one fresh purchase before anything is credited.
 * 'credit' → the caller adds the coins now (the receipt is marked credited / removed);
 * 'reject' → nothing is added; 'defer' → the receipt stays queued uncredited (a later flush credits it).
 */
/** Receipts a confirmPurchaseReceipt() call is answering right now (a concurrent flush skips them). */
const confirmingTokens = new Set<string>();

/**
 * 'duplicate' = this purchase token is already known on this device (queued or being confirmed):
 * nothing is added here; a queued uncredited receipt is credited by the flush, exactly once.
 */
export type ConfirmPurchaseDecision = PurchaseCreditDecision | 'duplicate' | 'already_credited';

export async function confirmPurchaseReceipt(r: Omit<PurchaseReceipt, 'addedAt' | 'attempts'>): Promise<ConfirmPurchaseDecision> {
  if (!r.token || !r.originalJson || !r.signature) return 'reject';
  if (isTokenCredited(r.token)) return 'already_credited'; // 1.3.3: this receipt was paid out before
  if (confirmingTokens.has(r.token) || readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).some((q) => q.token === r.token)) {
    flushPurchaseReceipts().catch(() => {});
    return 'duplicate';
  }
  confirmingTokens.add(r.token); // before queueing, so no flush can pick it up mid-flight
  try {
    // persisted BEFORE any network call: a paid (consumed) purchase survives a crash, kill or offline
    const full: PurchaseReceipt = { ...r, credited: false, addedAt: Date.now(), attempts: 0 };
    queuePurchaseReceipt(full);
    const jwt = await accessToken();
    const payload = { sku: r.sku, originalJson: r.originalJson, signature: r.signature };
    const { status, body } = jwt ? await postWorker('/api/purchases/verify', payload) : await checkReceiptSignedOut(full);
    const decision = purchaseCreditDecision(jwt ? 'verify' : 'check', status, body as { ok?: boolean; final?: boolean; valid?: boolean } | null);
    if (decision === 'reject') removeReceipt(r.token);
    else if (decision === 'credit') {
      markTokenCredited(r.token); // the caller adds the coins right after this returns
      if (jwt && status === 200) removeReceipt(r.token); // verified and recorded in the ledger
      else updateReceipt(r.token, { credited: true }); // signed out: still verified for an account after sign-in
    }
    return decision;
  } finally {
    confirmingTokens.delete(r.token);
  }
}

/* 1.3.3: the live purchase flow owns its receipt until it returns; adoption leaves it alone meanwhile. */
let livePurchaseActive = false;
export function setLivePurchaseActive(active: boolean): void {
  livePurchaseActive = active;
}

let adopting: Promise<number> | null = null;
/**
 * 1.3.3: takes receipts the native shell persisted before consume (app killed before the game saw
 * them, crash, offline) into the JS queue as uncredited, drops the native copies, then flushes.
 * Returns how many were adopted. Safe to call any time (launch, resume, online).
 */
export function adoptNativeReceipts(bridge: ExternalMyketBillingBridge | null): Promise<number> {
  if (!bridge?.pendingPurchases || livePurchaseActive) return Promise.resolve(0);
  if (adopting) return adopting;
  adopting = (async () => {
    const pending = await bridge.pendingPurchases!().catch(() => []);
    if (!pending.length || livePurchaseActive) return 0;
    const plan = planNativeAdoption(
      pending,
      readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).map((q) => q.token),
      readList<string>(CREDITED_TOKENS_KEY),
      Object.keys(COIN_SKU_COINS),
      [...confirmingTokens]
    );
    for (const r of plan.toQueue) {
      queuePurchaseReceipt({ ...r, credited: false, coins: COIN_SKU_COINS[r.sku] });
    }
    for (const t of plan.toAck) await bridge.ackPurchase?.(t).catch(() => undefined);
    if (plan.toQueue.length) await flushPurchaseReceipts().catch(() => 0);
    return plan.toQueue.length;
  })()
    .catch(() => 0)
    .finally(() => {
      adopting = null;
    });
  return adopting;
}

let flushingReceipts: Promise<number> | null = null;
/** Verifies queued receipts and credits deferred ones. Returns how many are still pending. */
export function flushPurchaseReceipts(): Promise<number> {
  if (flushingReceipts) return flushingReceipts;
  flushingReceipts = (async () => {
    const signedIn = Boolean(await accessToken());
    for (const snap of [...readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY)]) {
      if (confirmingTokens.has(snap.token)) continue; // being answered by confirmPurchaseReceipt()
      const r = currentReceipt(snap.token); // fresh state: it may have been credited/removed meanwhile
      if (!r) continue;
      if (!signedIn) {
        // signed out: only deferred purchases are checked (so their coins can be added)
        if (!isUncreditedReceipt(r)) continue;
        const { status, body } = await checkReceiptSignedOut(r);
        const d = purchaseCreditDecision('check', status, body as { ok?: boolean; valid?: boolean } | null);
        if (d === 'credit') creditDeferred(r);
        else if (d === 'reject') removeReceipt(r.token);
        else if (status === 0) break;
        continue;
      }
      const { status, body } = await postWorker('/api/purchases/verify', {
        sku: r.sku,
        originalJson: r.originalJson,
        signature: r.signature,
      });
      if (status === 401) break; // signed out: keep everything for later
      const outcome = receiptOutcome(status, body as { ok?: boolean; final?: boolean } | null);
      if (outcome === 'retry') {
        if (isUncreditedReceipt(r)) {
          updateReceipt(r.token, { attempts: r.attempts + 1 }); // never dropped while its coins are owed
        } else {
          writeList(
            RECEIPT_QUEUE_KEY,
            readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY)
              .map((q) => (q.token === r.token ? { ...q, attempts: q.attempts + 1 } : q))
              .filter((q) => q.attempts < RECEIPT_MAX_ATTEMPTS || isUncreditedReceipt(q))
          );
        }
        if (status === 0) break; // offline: try again later
      } else if (outcome === 'verified') {
        if (creditDeferred(r)) removeReceipt(r.token);
      } else {
        removeReceipt(r.token);
      }
    }
    // uncredited receipts do not hold back the cloud save (their coins are not in the balance yet)
    return readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).filter((q) => !isUncreditedReceipt(q)).length;
  })().finally(() => {
    flushingReceipts = null;
  });
  return flushingReceipts;
}

/* ----------------------------------------------------------------------------
 * C. Spends (signed-in players only)
 * -------------------------------------------------------------------------- */
export function recordCoinSpend(amount: number, reason: string, nowMs: number = Date.now()): void {
  if (!(amount > 0)) return;
  const item: SpendItem = { id: randomId(), amount, reason, at: nowMs };
  writeList(SPEND_QUEUE_KEY, enqueueSpend(readList<SpendItem>(SPEND_QUEUE_KEY), item));
}

export function clearSpendQueue(): void {
  writeList<SpendItem>(SPEND_QUEUE_KEY, []);
}

let flushingSpends: Promise<void> | null = null;
export function flushCoinSpends(): Promise<void> {
  if (flushingSpends) return flushingSpends;
  flushingSpends = (async () => {
    const sb = getSupabase();
    const queue = readList<SpendItem>(SPEND_QUEUE_KEY);
    if (!sb || queue.length === 0) return;
    const batch = queue.slice(0, 200);
    try {
      const { data, error } = await sb.rpc('zp_record_spends', { p_items: batch });
      if (error || !(data as { ok?: boolean } | null)?.ok) return;
      writeList(SPEND_QUEUE_KEY, dropSentSpends(readList<SpendItem>(SPEND_QUEUE_KEY), batch.map((b) => b.id)));
    } catch {
      // keep the queue; next sync retries (ids make it idempotent)
    }
  })().finally(() => {
    flushingSpends = null;
  });
  return flushingSpends;
}

/* ----------------------------------------------------------------------------
 * C. Rewarded ads: server daily caps for signed-in players
 * -------------------------------------------------------------------------- */
/** false only when the server definitively says today's cap is used up (fail-open otherwise). */
export async function adQuotaAllows(placement: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !(await accessToken())) return true;
  try {
    const { data, error } = await sb.rpc('zp_ad_quota');
    if (error || !data) return true;
    const d = data as { ok?: boolean; remaining?: Record<string, number>; total_remaining?: number };
    if (!d.ok) return true;
    if (typeof d.total_remaining === 'number' && d.total_remaining <= 0) return false;
    const left = d.remaining?.[placement];
    return typeof left !== 'number' || left > 0;
  } catch {
    return true;
  }
}

/** Records a completed rewarded ad. 'denied' = over today's server cap (do not grant). */
export async function reportAdReward(placement: string, coins: number, nonce: string = randomId()): Promise<'allowed' | 'denied' | 'offline'> {
  const sb = getSupabase();
  if (!sb || !(await accessToken())) return 'offline';
  try {
    const call = sb.rpc('zp_ad_reward', { p_placement: placement, p_nonce: nonce, p_coins: coins }) as unknown as Promise<{ data: unknown; error: unknown }>;
    const { data, error } = await withFallbackTimeout(call, { data: null, error: 'timeout' });
    return interpretAdRewardRpc(data, error);
  } catch {
    return 'offline';
  }
}

/** 1.3.3: today's remaining rewarded videos of one placement (null = unknown / signed out / offline). */
export async function adRemainingToday(placement: string): Promise<number | null> {
  const sb = getSupabase();
  if (!sb || !(await accessToken())) return null;
  try {
    const call = sb.rpc('zp_ad_quota') as unknown as Promise<{ data: unknown; error: unknown }>;
    const { data, error } = await withFallbackTimeout(call, { data: null, error: 'timeout' });
    const d = data as { ok?: boolean; remaining?: Record<string, number>; total_remaining?: number } | null;
    if (error || !d?.ok) return null;
    const left = d.remaining?.[placement];
    if (typeof left !== 'number') return null;
    return typeof d.total_remaining === 'number' ? Math.min(left, d.total_remaining) : left;
  } catch {
    return null;
  }
}

/** 1.3.3: records a case skipped with three server-counted rewarded ads (idempotent per user + case). */
export async function skipCaseOnServer(caseId: number, nonces: string[]): Promise<SkipServerAnswer> {
  const sb = getSupabase();
  if (!sb || !looksOnline() || !(await accessToken())) return 'offline';
  try {
    const call = sb.rpc('zp_skip_case', { p_case_id: caseId, p_nonces: nonces }) as unknown as Promise<{ data: unknown; error: unknown }>;
    const { data, error } = await withFallbackTimeout(call, { data: null, error: 'timeout' });
    return interpretSkipRpc(data, error);
  } catch {
    return 'offline';
  }
}

/* ----------------------------------------------------------------------------
 * D. 1.3.2: server-picked daily chest + lucky wheel (migration 014)
 *    Only when signed in and online; anything else → 'fallback' (local behaviour).
 * -------------------------------------------------------------------------- */
function looksOnline(): boolean {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
}

export async function claimDailyChestOnServer(dayHint: number): Promise<ServerChestResult> {
  const sb = getSupabase();
  if (!sb || !looksOnline() || !(await accessToken())) return { status: 'fallback' };
  const call = (async (): Promise<ServerChestResult> => {
    const { data, error } = await sb.rpc('zp_claim_daily_chest', { p_key: randomId(), p_day: dayHint });
    return interpretChestRpc(data, error);
  })();
  return withFallbackTimeout<ServerChestResult>(call, { status: 'fallback' });
}

export async function spinWheelOnServer(mode: ServerWheelMode): Promise<ServerWheelResult> {
  const sb = getSupabase();
  if (!sb || !looksOnline() || !(await accessToken())) return { status: 'fallback' };
  const call = (async (): Promise<ServerWheelResult> => {
    const { data, error } = await sb.rpc('zp_spin_wheel', { p_key: randomId(), p_mode: mode });
    return interpretWheelRpc(data, error);
  })();
  return withFallbackTimeout<ServerWheelResult>(call, { status: 'fallback' });
}
