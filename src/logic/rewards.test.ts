import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GIFT_ERRORS_FA,
  RECEIPT_QUEUE_MAX,
  SPEND_QUEUE_MAX,
  adoptServerClamp,
  classifyRedeemCode,
  dropSentSpends,
  enqueueReceipt,
  enqueueSpend,
  isSafeTelegramUrl,
  messageFor,
  normaliseRedeemCode,
  randomId,
  receiptOutcome,
  purchaseCreditDecision,
  isUncreditedReceipt,
  type PurchaseReceipt,
  type SpendItem,
} from './rewards';
import { VALID_GIFT_REFERRAL_CODES } from '../data/cases';

test('redeem box routing: static promo codes, 6-char invite codes, server gift codes', () => {
  assert.equal(classifyRedeemCode('', VALID_GIFT_REFERRAL_CODES), 'empty');
  assert.equal(classifyRedeemCode('  ', VALID_GIFT_REFERRAL_CODES), 'empty');
  assert.equal(classifyRedeemCode('dark2026', VALID_GIFT_REFERRAL_CODES), 'static');
  assert.equal(classifyRedeemCode('k7m2qx', VALID_GIFT_REFERRAL_CODES), 'referral');
  assert.equal(classifyRedeemCode('ZP-7KQ4-M2XH-9TWA', VALID_GIFT_REFERRAL_CODES), 'gift');
  assert.equal(classifyRedeemCode('ZP7KQ4M2XH9TWA', VALID_GIFT_REFERRAL_CODES), 'gift');
  // 6 letters/digits are always an invite code (gift codes are 8..32), separators ignored
  assert.equal(classifyRedeemCode('K7M-2QX', VALID_GIFT_REFERRAL_CODES), 'referral');
  assert.equal(classifyRedeemCode('ZPGIFT12', VALID_GIFT_REFERRAL_CODES), 'gift');
});

test('code normalisation (Persian digits, separators)', () => {
  assert.equal(normaliseRedeemCode('zp-۱۲۳۴ ab'), 'ZP1234AB');
  assert.equal(normaliseRedeemCode('٩٨'), '98');
});

test('spend queue: idempotent ids, bounded size, sanitised reasons, no zero/negative', () => {
  let q: SpendItem[] = [];
  q = enqueueSpend(q, { id: 'a1234567', amount: 40, reason: 'focus', at: 1 });
  q = enqueueSpend(q, { id: 'a1234567', amount: 40, reason: 'focus', at: 1 });
  q = enqueueSpend(q, { id: 'b1234567', amount: 0, reason: 'x', at: 1 });
  q = enqueueSpend(q, { id: 'c1234567', amount: -5, reason: 'x', at: 1 });
  q = enqueueSpend(q, { id: 'd1234567', amount: 99999999, reason: 'Gear:Clue Pack!', at: 1 });
  assert.equal(q.length, 2);
  assert.equal(q[1].amount, 20000);
  assert.equal(q[1].reason, 'gear:cluepack');
  for (let i = 0; i < SPEND_QUEUE_MAX + 20; i++) q = enqueueSpend(q, { id: `x${i}aaaaaaa`, amount: 1, reason: 'clue', at: i });
  assert.equal(q.length, SPEND_QUEUE_MAX);
  const left = dropSentSpends(q, q.slice(0, 10).map((s) => s.id));
  assert.equal(left.length, SPEND_QUEUE_MAX - 10);
});

test('receipt queue: unique by purchase token, incomplete receipts ignored, bounded', () => {
  const r = (token: string): PurchaseReceipt => ({ sku: 'coins_500', originalJson: '{}', signature: 's', token, addedAt: 0, attempts: 0 });
  let q: PurchaseReceipt[] = [];
  q = enqueueReceipt(q, r('t1'));
  q = enqueueReceipt(q, r('t1'));
  q = enqueueReceipt(q, { ...r('t2'), signature: '' });
  assert.equal(q.length, 1);
  for (let i = 0; i < RECEIPT_QUEUE_MAX + 5; i++) q = enqueueReceipt(q, r(`n${i}`));
  assert.equal(q.length, RECEIPT_QUEUE_MAX);
});

test('receipt outcome: only definitive answers remove a receipt; network trouble retries', () => {
  assert.equal(receiptOutcome(200, { ok: true }), 'verified');
  assert.equal(receiptOutcome(200, { ok: true, final: false }), 'verified');
  assert.equal(receiptOutcome(400, { ok: false, final: true }), 'rejected');
  assert.equal(receiptOutcome(409, { ok: false, final: true }), 'rejected');
  assert.equal(receiptOutcome(400, { ok: false }), 'retry'); // e.g. stale timestamp
  assert.equal(receiptOutcome(503, { ok: false }), 'retry');
  assert.equal(receiptOutcome(0, null), 'retry');
  assert.equal(receiptOutcome(429, { ok: false }), 'retry');
});

test('server clamp adoption keeps local movement, never goes negative, ignores non-clamps', () => {
  // uploaded 99999, server stored 5000 -> cut 94999 from whatever the balance is now
  assert.equal(adoptServerClamp(99999, 99999, 5000), 5000);
  assert.equal(adoptServerClamp(100030, 99999, 5000), 5031); // +31 earned while syncing
  assert.equal(adoptServerClamp(10, 99999, 5000), 0);
  assert.equal(adoptServerClamp(700, 700, 700), 700);
  assert.equal(adoptServerClamp(700, 500, 900), 700);
  assert.equal(adoptServerClamp(700, 700, Number.NaN), 700);
});

test('random ids satisfy the server nonce / spend id format', () => {
  const a = randomId();
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(a, randomId());
});

test('only t.me links (channel or bot start code) are opened', () => {
  assert.equal(isSafeTelegramUrl('https://t.me/zaviye_news'), true);
  assert.equal(isSafeTelegramUrl(`https://t.me/ZaviyeBot?start=zp${'0a'.repeat(12)}`), true);
  assert.equal(isSafeTelegramUrl('https://evil.example/zaviye'), false);
  assert.equal(isSafeTelegramUrl('https://t.me/zaviye_news?start=../../x'), false);
  assert.equal(isSafeTelegramUrl('javascript:alert(1)'), false);
});

test('generic gift error messages do not reveal why a code failed', () => {
  assert.equal(messageFor(GIFT_ERRORS_FA, 'invalid_code', 'x'), GIFT_ERRORS_FA.invalid_code);
  assert.equal(messageFor(GIFT_ERRORS_FA, 'expired', 'fallback'), 'fallback');
  assert.equal(messageFor(GIFT_ERRORS_FA, undefined, 'fallback'), 'fallback');
});

test('hardening/iap: a purchase is credited only on a definitive server ok', () => {
  // signed in (/verify)
  assert.equal(purchaseCreditDecision('verify', 200, { ok: true }), 'credit');
  assert.equal(purchaseCreditDecision('verify', 200, { ok: true, duplicate: true } as { ok: boolean }), 'credit');
  assert.equal(purchaseCreditDecision('verify', 400, { ok: false, final: true }), 'reject'); // bad signature etc.
  assert.equal(purchaseCreditDecision('verify', 409, { ok: false, final: true }), 'reject'); // token used by another account
  assert.equal(purchaseCreditDecision('verify', 0, null), 'defer');
  assert.equal(purchaseCreditDecision('verify', 503, { ok: false }), 'defer');
  assert.equal(purchaseCreditDecision('verify', 429, { ok: false }), 'defer');
  // signed out (/check)
  assert.equal(purchaseCreditDecision('check', 200, { ok: true, valid: true }), 'credit');
  assert.equal(purchaseCreditDecision('check', 200, { ok: true, valid: false }), 'reject');
  assert.equal(purchaseCreditDecision('check', 400, { ok: false, valid: false, final: true }), 'defer');
  assert.equal(purchaseCreditDecision('check', 0, null), 'defer');
});

test('hardening/iap: receipts queued by 1.3.0 (no credited flag) count as already credited', () => {
  const base: PurchaseReceipt = { sku: 'coins_500', originalJson: '{}', signature: 's', token: 't', addedAt: 0, attempts: 0 };
  assert.equal(isUncreditedReceipt(base), false);
  assert.equal(isUncreditedReceipt({ ...base, credited: true }), false);
  assert.equal(isUncreditedReceipt({ ...base, credited: false, coins: 500 }), true);
});
