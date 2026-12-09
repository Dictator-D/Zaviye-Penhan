/**
 * Pure rules for v1.3.0 rewards & anti-cheat on the client (unit-tested in rewards.test.ts).
 * The server (Supabase SQL + Worker) is the authority; these helpers only decide what to send,
 * what to show, and how to adopt a balance the server clamped.
 */

/** Same normalisation as the server (Persian/Arabic digits → ASCII, A-Z0-9 only). */
export function normaliseRedeemCode(raw: string): string {
  let out = '';
  for (const ch of String(raw ?? '')) {
    const c = ch.charCodeAt(0);
    if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else out += ch;
  }
  return out.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export type RedeemCodeKind = 'empty' | 'static' | 'referral' | 'gift';

/**
 * Where a typed code goes: the 4 built-in promo codes stay local, 6-char codes are friend invite
 * codes, everything else (8..32 chars, e.g. ZP-7KQ4-M2XH-9TWA) is a server gift code.
 */
export function classifyRedeemCode(raw: string, staticCodes: Record<string, unknown>): RedeemCodeKind {
  const trimmed = String(raw ?? '').trim().toUpperCase();
  if (!trimmed) return 'empty';
  if (staticCodes[trimmed]) return 'static';
  const norm = normaliseRedeemCode(trimmed);
  if (/^[A-Z0-9]{6}$/.test(norm)) return 'referral';
  return 'gift';
}

export const GIFT_ERRORS_FA: Record<string, string> = {
  not_authenticated: 'برای ثبت کد هدیه اول از تنظیمات با حساب گوگل وارد شو.',
  invalid_code: 'این کد هدیه معتبر نیست یا دیگر قابل استفاده نیست.',
  rate_limited: 'تعداد تلاش‌ها زیاد شد؛ کمی بعد دوباره امتحان کن.',
  replayed_request: 'درخواست تکراری بود؛ دوباره امتحان کن.',
  stale_request: 'ساعت گوشی با زمان واقعی فاصله دارد؛ تنظیم خودکار زمان را روشن کن و دوباره امتحان کن.',
  unavailable: 'اتصال به سرور برقرار نشد؛ هیچ سکه‌ای کم یا زیاد نشد. کمی بعد دوباره امتحان کن.',
};

export const TELEGRAM_ERRORS_FA: Record<string, string> = {
  not_authenticated: 'برای گرفتن جایزه کانال اول از تنظیمات با حساب گوگل وارد شو.',
  disabled: 'جایزه کانال فعلاً فعال نیست.',
  not_member: 'هنوز عضو کانال نشده‌ای؛ اول «عضویت در کانال» را بزن و بعد دوباره امتحان کن.',
  already_claimed: 'جایزه عضویت این حساب قبلاً پرداخت شده است.',
  tg_already_used: 'این حساب تلگرام قبلاً جایزه را برای حساب دیگری گرفته است.',
  rate_limited: 'تعداد تلاش‌ها زیاد شد؛ کمی بعد دوباره امتحان کن.',
  stale_request: GIFT_ERRORS_FA.stale_request,
  replayed_request: GIFT_ERRORS_FA.replayed_request,
  unavailable: 'اتصال به سرور یا تلگرام برقرار نشد؛ کمی بعد دوباره امتحان کن.',
};

export function messageFor(table: Record<string, string>, code: string | undefined, fallback: string): string {
  return (code && table[code]) || fallback;
}

/* ----------------------------------------------------------------------------
 * Local spend queue (signed-in players): reported to the server ledger so the cloud-save
 * ceiling stays honest. Idempotent by id; bounded so storage can never grow without limit.
 * -------------------------------------------------------------------------- */
export interface SpendItem {
  id: string;
  amount: number;
  reason: string;
  at: number;
}

export const SPEND_QUEUE_MAX = 300;

export function enqueueSpend(queue: SpendItem[], item: SpendItem): SpendItem[] {
  if (!Number.isFinite(item.amount) || item.amount <= 0) return queue;
  if (queue.some((q) => q.id === item.id)) return queue;
  const amount = Math.min(20000, Math.round(item.amount));
  const reason = item.reason.toLowerCase().replace(/[^a-z0-9_:-]/g, '').slice(0, 40) || 'other';
  const next = [...queue, { ...item, amount, reason }];
  return next.length > SPEND_QUEUE_MAX ? next.slice(next.length - SPEND_QUEUE_MAX) : next;
}

/** Removes the items the server acknowledged (by id). */
export function dropSentSpends(queue: SpendItem[], sentIds: string[]): SpendItem[] {
  const sent = new Set(sentIds);
  return queue.filter((q) => !sent.has(q.id));
}

/* ----------------------------------------------------------------------------
 * Myket receipts waiting for server verification (idempotent by purchase token).
 * -------------------------------------------------------------------------- */
export interface PurchaseReceipt {
  sku: string;
  originalJson: string;
  signature: string;
  token: string;
  addedAt: number;
  attempts: number;
  /**
   * hardening/iap: false = the coins of this purchase were NOT added locally yet (they are added only
   * after the server accepted the receipt). Missing (1.3.0 queues) = already credited at purchase time.
   */
  credited?: boolean;
  /** coins of the pack (from the app's fixed table, used when a deferred receipt is credited later) */
  coins?: number;
}

export const RECEIPT_QUEUE_MAX = 50;
export const RECEIPT_MAX_ATTEMPTS = 40;

export function enqueueReceipt(queue: PurchaseReceipt[], r: PurchaseReceipt): PurchaseReceipt[] {
  if (!r.token || !r.originalJson || !r.signature) return queue;
  if (queue.some((q) => q.token === r.token)) return queue;
  const next = [...queue, r];
  if (next.length <= RECEIPT_QUEUE_MAX) return next;
  // trim the oldest already-credited receipts only: a purchase whose coins are still owed is never evicted
  let excess = next.length - RECEIPT_QUEUE_MAX;
  return next.filter((q) => {
    if (excess > 0 && q.credited !== false) {
      excess -= 1;
      return false;
    }
    return true;
  });
}

export type ReceiptOutcome = 'verified' | 'rejected' | 'retry';

/** HTTP result → what to do with the receipt. Only a definitive answer removes it. */
export function receiptOutcome(status: number, body: { ok?: boolean; final?: boolean } | null): ReceiptOutcome {
  if (status === 200 && body?.ok) return 'verified';
  if (body?.final && (status === 400 || status === 409)) return 'rejected';
  return 'retry';
}

export type PurchaseCreditDecision = 'credit' | 'reject' | 'defer';

/**
 * hardening/iap: what to do with a fresh Myket purchase before any coin is added locally.
 *  - signed in: POST /api/purchases/verify → ok (also duplicate) = credit; definitive rejection = reject
 *  - signed out: POST /api/purchases/check → valid = credit; valid:false = reject
 *  - no answer (offline, server trouble, rate limit): defer — the receipt stays queued and the coins are
 *    added when a later flush gets a definitive "ok".
 */
export function purchaseCreditDecision(
  mode: 'verify' | 'check',
  status: number,
  body: { ok?: boolean; final?: boolean; valid?: boolean } | null
): PurchaseCreditDecision {
  if (mode === 'verify') {
    const o = receiptOutcome(status, body);
    return o === 'verified' ? 'credit' : o === 'rejected' ? 'reject' : 'defer';
  }
  if (status === 200 && body?.ok && body.valid === true) return 'credit';
  if (status === 200 && body?.ok && body.valid === false) return 'reject';
  return 'defer';
}

/** A receipt whose coins still have to be added locally once the server accepts it. */
export function isUncreditedReceipt(r: PurchaseReceipt): boolean {
  return r.credited === false;
}

/* ----------------------------------------------------------------------------
 * Clamp adoption: the server stored `serverCoins` for a snapshot that had `uploadedCoins`.
 * Apply the same reduction to the live balance (which may have moved meanwhile). Never negative.
 * -------------------------------------------------------------------------- */
export function adoptServerClamp(currentCoins: number, uploadedCoins: number, serverCoins: number): number {
  if (!Number.isFinite(serverCoins) || serverCoins >= uploadedCoins) return currentCoins;
  const cut = uploadedCoins - Math.max(0, serverCoins);
  return Math.max(0, currentCoins - cut);
}

/** Random id for nonces / spend ids / ad nonces ([A-Za-z0-9_-], 22 chars). */
export function randomId(bytes: Uint8Array = randomBytes(22)): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < 22; i++) out += alphabet[(bytes[i % bytes.length] ?? 0) & 63];
  return out;
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  try {
    crypto.getRandomValues(out);
  } catch {
    for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

/** Telegram deep links are only ever opened for t.me. */
export function isSafeTelegramUrl(url: string): boolean {
  return /^https:\/\/t\.me\/[A-Za-z0-9_]{4,64}(\?start=zp[0-9a-f]{24})?$/.test(url);
}

/* ----------------------------------------------------------------------------
 * hardening/iap: rewarded ads. The server's daily cap (zp_ad_reward) is binding; offline or server
 * trouble fails open (the cloud-save budget bounds that case).
 * -------------------------------------------------------------------------- */
export type AdRewardReport = 'allowed' | 'denied' | 'offline';

export function interpretAdRewardRpc(data: unknown, error: unknown): AdRewardReport {
  if (error || !data) return 'offline';
  const d = data as { ok?: boolean; allowed?: boolean };
  if (d.ok && d.allowed === false) return 'denied';
  return d.ok ? 'allowed' : 'offline';
}

/** 'limit' = show the gentle «سقف ویدیوهای جایزه‌دار امروز پر شده» message and grant nothing. */
export function adRewardGrantDecision(report: AdRewardReport): 'grant' | 'limit' {
  return report === 'denied' ? 'limit' : 'grant';
}

export const AD_DAILY_LIMIT_TOAST_FA = 'سقف ویدیوهای جایزه‌دار امروز پر شده؛ فردا دوباره سر بزن.';
