/**
 * Pure helpers for the v1.3.0 reward / anti-cheat endpoints (no I/O, unit-tested in rewards.test.ts):
 * request freshness (timestamp + nonce), Myket purchase signature check, Telegram update parsing,
 * channel membership rules, gift-code normalisation and the webhook secret derivation.
 */

export const MYKET_PACKAGE_NAME = 'ir.zaviyepenhan.game';
export const MYKET_SKU_COINS: Record<string, number> = {
  coins_500: 500,
  coins_1500: 1500,
  coins_4000: 4000,
  coins_10000: 10000,
};

/** Accepted clock skew for X-ZP-Ts (ms). */
export const FRESH_WINDOW_MS = 10 * 60 * 1000;
export const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export type FreshCheck = { ok: true; nonce: string } | { ok: false; error: 'stale_request' | 'bad_nonce' };

/** Replay protection, part 1: the request must carry a recent timestamp and a well-formed nonce. */
export function checkFreshHeaders(tsHeader: string | null, nonceHeader: string | null, nowMs: number): FreshCheck {
  const ts = Number(tsHeader ?? '');
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > FRESH_WINDOW_MS) return { ok: false, error: 'stale_request' };
  const nonce = (nonceHeader ?? '').trim();
  if (!NONCE_RE.test(nonce)) return { ok: false, error: 'bad_nonce' };
  return { ok: true, nonce };
}

/** Same normalisation as zp_private.normalise_code (Persian/Arabic digits, A-Z0-9 only). */
export function normaliseGiftCode(raw: string): string {
  let out = '';
  for (const ch of String(raw ?? '')) {
    const c = ch.charCodeAt(0);
    if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else out += ch;
  }
  return out.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const GIFT_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Random, unambiguous gift code like ZP-7KQ4-M2XH-9TWA (normalised length 14). */
export function generateGiftCode(randomBytes: Uint8Array): string {
  const chars: string[] = [];
  for (let i = 0; i < 12; i++) chars.push(GIFT_ALPHABET[randomBytes[i % randomBytes.length] % GIFT_ALPHABET.length]);
  return `ZP-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

/* ----------------------------------------------------------------------------
 * Myket purchase verification (RSA SHA1withRSA over the purchase JSON, like Google IAB v3)
 * -------------------------------------------------------------------------- */
export interface MyketPurchaseData {
  orderId: string;
  packageName: string;
  productId: string;
  purchaseTime: number;
  purchaseState: number;
  purchaseToken: string;
  developerPayload?: string;
}

export type PurchaseParse = { ok: true; data: MyketPurchaseData } | { ok: false; error: string };

export function parseMyketPurchase(originalJson: string, expectedSku: string): PurchaseParse {
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(originalJson) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'bad_payload' };
  }
  if (!d || typeof d !== 'object') return { ok: false, error: 'bad_payload' };
  const productId = String(d.productId ?? '');
  const packageName = String(d.packageName ?? '');
  const purchaseToken = String(d.purchaseToken ?? d.token ?? '');
  const purchaseState = Number(d.purchaseState ?? 0);
  if (packageName !== MYKET_PACKAGE_NAME) return { ok: false, error: 'wrong_package' };
  if (!MYKET_SKU_COINS[productId] || productId !== expectedSku) return { ok: false, error: 'wrong_sku' };
  if (!purchaseToken || purchaseToken.length > 500) return { ok: false, error: 'bad_token' };
  if (purchaseState !== 0) return { ok: false, error: 'not_purchased' };
  return {
    ok: true,
    data: {
      orderId: String(d.orderId ?? ''),
      packageName,
      productId,
      purchaseTime: Number(d.purchaseTime ?? 0) || 0,
      purchaseState,
      purchaseToken,
      developerPayload: typeof d.developerPayload === 'string' ? d.developerPayload : undefined,
    },
  };
}

function b64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '==='.slice((clean.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** true only for a valid signature; any malformed input is simply false. */
export async function verifyMyketSignature(
  publicKeyB64: string,
  originalJson: string,
  signatureB64: string,
  subtle: SubtleCrypto = crypto.subtle
): Promise<boolean> {
  if (!publicKeyB64 || !originalJson || !signatureB64) return false;
  try {
    const key = await subtle.importKey(
      'spki',
      b64ToBytes(publicKeyB64),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-1' },
      false,
      ['verify']
    );
    return await subtle.verify('RSASSA-PKCS1-v1_5', key, b64ToBytes(signatureB64), new TextEncoder().encode(originalJson));
  } catch {
    return false;
  }
}

/* ----------------------------------------------------------------------------
 * Telegram
 * -------------------------------------------------------------------------- */
export const LINK_CODE_RE = /^zp[0-9a-f]{24}$/;

/** Extracts the one-time link code from "/start <code>" (also "/start@bot <code>"). */
export function parseStartCode(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?\s+(\S+)$/);
  if (!m) return null;
  return LINK_CODE_RE.test(m[1]) ? m[1] : null;
}

/** getChatMember statuses that count as "in the channel". */
export function isChannelMemberStatus(member: { status?: string; is_member?: boolean } | null | undefined): boolean {
  if (!member) return false;
  if (member.status === 'creator' || member.status === 'administrator' || member.status === 'member') return true;
  return member.status === 'restricted' && member.is_member === true;
}

/** @channel_username -> "@channel_username"; numeric ids (-100…) stay as they are. */
export function channelChatId(channel: string): string {
  const c = channel.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
  return /^-?\d+$/.test(c) ? c : `@${c}`;
}

export function validChannelUsername(channel: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(channel.replace(/^@/, ''));
}

export function validBotUsername(bot: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{3,31}bot$/i.test(bot.replace(/^@/, ''));
}

/** Webhook secret_token derived from the bot token (Telegram allows A-Z a-z 0-9 _ -, 1..256). */
export async function deriveWebhookSecret(botToken: string, subtle: SubtleCrypto = crypto.subtle): Promise<string> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`zp-tg-webhook:${botToken}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Bot replies (Persian). */
export const BOT_TEXT = {
  linked: 'حساب تلگرامت به بازی «زاویه پنهان» وصل شد ✅\nحالا به بازی برگرد و «دریافت جایزه» را بزن.',
  invalid: 'این کد اتصال معتبر نیست یا منقضی شده. در بازی دوباره «دریافت جایزه» را بزن تا کد تازه بگیری.',
  tgUsed: 'این حساب تلگرام قبلاً جایزه عضویت را برای حساب دیگری گرفته است.',
  claimed: 'جایزه عضویت این حساب قبلاً پرداخت شده است.',
  hello: 'سلام کارآگاه! برای گرفتن جایزه عضویت، از داخل بازی دکمه «دریافت جایزه» را بزن.',
  error: 'الان نتوانستم حساب را وصل کنم؛ چند دقیقه بعد دوباره امتحان کن.',
} as const;

export function botReplyFor(result: { ok?: boolean; error?: string } | null): string {
  if (!result) return BOT_TEXT.error;
  if (result.ok) return BOT_TEXT.linked;
  if (result.error === 'invalid_code') return BOT_TEXT.invalid;
  if (result.error === 'tg_already_used') return BOT_TEXT.tgUsed;
  if (result.error === 'already_claimed') return BOT_TEXT.claimed;
  return BOT_TEXT.error;
}
