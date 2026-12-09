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
  GIFT_ERRORS_FA,
  RECEIPT_MAX_ATTEMPTS,
  TELEGRAM_ERRORS_FA,
  dropSentSpends,
  enqueueReceipt,
  enqueueSpend,
  messageFor,
  randomId,
  receiptOutcome,
} from '../logic/rewards';

const SPEND_QUEUE_KEY = 'zavieh_penhan_spend_queue_v1';
const RECEIPT_QUEUE_KEY = 'zavieh_penhan_receipt_queue_v1';
const REWARD_CONFIG_KEY = 'zavieh_penhan_reward_config_v1';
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

async function accessToken(): Promise<string | null> {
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
 * -------------------------------------------------------------------------- */
export function queuePurchaseReceipt(r: Omit<PurchaseReceipt, 'addedAt' | 'attempts'>): void {
  writeList(RECEIPT_QUEUE_KEY, enqueueReceipt(readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY), { ...r, addedAt: Date.now(), attempts: 0 }));
}

export function pendingReceiptCount(): number {
  return readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).length;
}

let flushingReceipts: Promise<number> | null = null;
/** Verifies queued receipts (signed-in only). Returns how many are still pending. */
export function flushPurchaseReceipts(): Promise<number> {
  if (flushingReceipts) return flushingReceipts;
  flushingReceipts = (async () => {
    let queue = readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY);
    for (const r of [...queue]) {
      const { status, body } = await postWorker('/api/purchases/verify', {
        sku: r.sku,
        originalJson: r.originalJson,
        signature: r.signature,
      });
      if (status === 401) break; // signed out: keep everything for later
      const outcome = receiptOutcome(status, body as { ok?: boolean; final?: boolean } | null);
      queue = readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY);
      if (outcome === 'retry') {
        queue = queue
          .map((q) => (q.token === r.token ? { ...q, attempts: q.attempts + 1 } : q))
          .filter((q) => q.attempts < RECEIPT_MAX_ATTEMPTS);
        writeList(RECEIPT_QUEUE_KEY, queue);
        if (status === 0) break; // offline: try again later
      } else {
        writeList(RECEIPT_QUEUE_KEY, queue.filter((q) => q.token !== r.token));
      }
    }
    return readList<PurchaseReceipt>(RECEIPT_QUEUE_KEY).length;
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
export async function reportAdReward(placement: string, coins: number): Promise<'allowed' | 'denied' | 'offline'> {
  const sb = getSupabase();
  if (!sb || !(await accessToken())) return 'offline';
  try {
    const { data, error } = await sb.rpc('zp_ad_reward', { p_placement: placement, p_nonce: randomId(), p_coins: coins });
    if (error || !data) return 'offline';
    const d = data as { ok?: boolean; allowed?: boolean };
    if (d.ok && d.allowed === false) return 'denied';
    return d.ok ? 'allowed' : 'offline';
  } catch {
    return 'offline';
  }
}
