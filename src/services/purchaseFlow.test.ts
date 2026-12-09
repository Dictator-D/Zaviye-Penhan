/**
 * hardening/iap (v1.3.1): server-authoritative crediting of Myket purchases and the rewarded-ad cap.
 * Runs the real rewardsApi queue code against an in-memory localStorage and a mocked Worker.
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// --- browser shims (installed before rewardsApi touches window.localStorage) ---
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
};

const {
  __setAccessTokenProviderForTests,
  confirmPurchaseReceipt,
  flushPurchaseReceipts,
  setPurchaseCreditHandler,
} = await import('./rewardsApi');
const { adRewardGrantDecision, interpretAdRewardRpc, enqueueReceipt, RECEIPT_QUEUE_MAX } = await import('../logic/rewards');
type PurchaseReceipt = import('../logic/rewards').PurchaseReceipt;

const QUEUE_KEY = 'zavieh_penhan_receipt_queue_v1';
const queue = () => JSON.parse(store.get(QUEUE_KEY) ?? '[]') as Array<{ token: string; credited?: boolean }>;

type Reply = { status: number; body: unknown } | 'network-error' | (() => Promise<{ status: number; body: unknown }>);
let replies: Reply[] = [];
let calls: string[] = [];
(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  calls.push(String(url).replace(/^https?:\/\/[^/]+/, ''));
  const next = replies.shift() ?? 'network-error';
  if (next === 'network-error') throw new TypeError('Failed to fetch');
  const r = typeof next === 'function' ? await next() : next;
  return { status: r.status, json: async () => r.body } as unknown as Response;
};

let credits: Array<[number, string]> = [];
let signedIn = true;
const receipt = (token = 'tok-1') => ({
  sku: 'coins_500',
  originalJson: JSON.stringify({ productId: 'coins_500', purchaseToken: token }),
  signature: 'sig',
  token,
  coins: 500,
});

beforeEach(() => {
  store.clear();
  replies = [];
  calls = [];
  credits = [];
  signedIn = true;
  __setAccessTokenProviderForTests(async () => (signedIn ? 'jwt' : null));
  setPurchaseCreditHandler((coins, sku) => credits.push([coins, sku]));
});

test('verify success: credited once by the caller, nothing left to credit later', async () => {
  replies = [{ status: 200, body: { ok: true } }];
  assert.equal(await confirmPurchaseReceipt(receipt()), 'credit');
  assert.deepEqual(calls, ['/api/purchases/verify']);
  assert.equal(queue().length, 0);
  await flushPurchaseReceipts();
  assert.deepEqual(credits, []); // the flush never pays it a second time
});

test('network failure: purchase stays pending (persisted) and is credited once on a later retry', async () => {
  replies = ['network-error'];
  assert.equal(await confirmPurchaseReceipt(receipt()), 'defer');
  assert.deepEqual(queue().map((q) => [q.token, q.credited]), [['tok-1', false]]);

  replies = ['network-error'];
  assert.equal(await flushPurchaseReceipts(), 0); // uncredited does not block the cloud save
  assert.equal(queue().length, 1);
  assert.deepEqual(credits, []);

  // many failed attempts never drop a purchase whose coins are owed
  for (let i = 0; i < 45; i++) {
    replies = [{ status: 503, body: { ok: false } }];
    await flushPurchaseReceipts();
  }
  assert.equal(queue().length, 1);

  replies = [{ status: 200, body: { ok: true } }];
  await flushPurchaseReceipts();
  assert.deepEqual(credits, [[500, 'coins_500']]);
  assert.equal(queue().length, 0);

  replies = [{ status: 200, body: { ok: true, duplicate: true } }];
  await flushPurchaseReceipts();
  assert.deepEqual(credits, [[500, 'coins_500']]);
});

test('signed out offline purchase is checked and credited later, then verified for the ledger after sign-in', async () => {
  signedIn = false;
  replies = ['network-error'];
  assert.equal(await confirmPurchaseReceipt(receipt()), 'defer');
  replies = [{ status: 200, body: { ok: true, valid: true } }];
  await flushPurchaseReceipts();
  assert.deepEqual(calls, ['/api/purchases/check', '/api/purchases/check']);
  assert.deepEqual(credits, [[500, 'coins_500']]);
  assert.deepEqual(queue().map((q) => q.credited), [true]); // kept for the ledger

  signedIn = true;
  replies = [{ status: 200, body: { ok: true } }];
  await flushPurchaseReceipts();
  assert.deepEqual(credits, [[500, 'coins_500']]);
  assert.equal(queue().length, 0);
});

test('duplicate answers and repeated tokens credit nothing extra', async () => {
  // signed out: credited by the caller, receipt kept for later verification
  signedIn = false;
  replies = [{ status: 200, body: { ok: true, valid: true } }];
  assert.equal(await confirmPurchaseReceipt(receipt()), 'credit');
  // the same purchase reported again on this device
  assert.equal(await confirmPurchaseReceipt(receipt()), 'duplicate');
  await flushPurchaseReceipts(); // let the background flush it started finish
  // after sign-in the server answers duplicate (already in the ledger)
  signedIn = true;
  replies = [{ status: 200, body: { ok: true, duplicate: true } }];
  await flushPurchaseReceipts();
  assert.deepEqual(credits, []);
  assert.equal(queue().length, 0);
});

test('a flush running while the purchase is being confirmed does not credit it a second time', async () => {
  let release!: () => void;
  replies = [() => new Promise((res) => (release = () => res({ status: 200, body: { ok: true } })))];
  const pending = confirmPurchaseReceipt(receipt());
  await new Promise((r) => setTimeout(r, 5));
  await flushPurchaseReceipts(); // skips the in-flight token
  release();
  assert.equal(await pending, 'credit');
  assert.deepEqual(credits, []);
  assert.deepEqual(calls, ['/api/purchases/verify']);
});

test('rejected receipt credits nothing and is dropped', async () => {
  replies = [{ status: 400, body: { ok: false, final: true, error: 'bad_signature' } }];
  assert.equal(await confirmPurchaseReceipt(receipt('t-bad')), 'reject');
  assert.equal(queue().length, 0);

  signedIn = false;
  replies = [{ status: 200, body: { ok: true, valid: false } }];
  assert.equal(await confirmPurchaseReceipt(receipt('t-bad2')), 'reject');
  assert.equal(queue().length, 0);
  assert.deepEqual(credits, []);

  // a deferred one that the server later rejects is removed without credit
  signedIn = true;
  replies = ['network-error'];
  await confirmPurchaseReceipt(receipt('t-bad3'));
  replies = [{ status: 409, body: { ok: false, final: true, error: 'token_used' } }];
  await flushPurchaseReceipts();
  assert.equal(queue().length, 0);
  assert.deepEqual(credits, []);
});

test('receipt without a signed receipt (fake billing answer) is rejected without a network call', async () => {
  assert.equal(await confirmPurchaseReceipt({ ...receipt(), signature: '' }), 'reject');
  assert.deepEqual(calls, []);
});

test('queue trimming never evicts a purchase whose coins are still owed', () => {
  const base = { sku: 'coins_500', originalJson: '{}', signature: 's', addedAt: 0, attempts: 0 };
  let q: PurchaseReceipt[] = [{ ...base, token: 'owed', credited: false, coins: 500 }];
  for (let i = 0; i < RECEIPT_QUEUE_MAX + 5; i++) q = enqueueReceipt(q, { ...base, token: `old-${i}`, credited: true });
  assert.equal(q.length, RECEIPT_QUEUE_MAX);
  assert.ok(q.some((r) => r.token === 'owed'));
});

test('rewarded ad: server limit reached grants nothing; offline fails open', () => {
  assert.equal(interpretAdRewardRpc({ ok: true, allowed: false }, null), 'denied');
  assert.equal(adRewardGrantDecision(interpretAdRewardRpc({ ok: true, allowed: false }, null)), 'limit');
  assert.equal(adRewardGrantDecision(interpretAdRewardRpc({ ok: true, allowed: true }, null)), 'grant');
  assert.equal(adRewardGrantDecision(interpretAdRewardRpc(null, { message: 'network' })), 'grant');
  assert.equal(interpretAdRewardRpc({ ok: false }, null), 'offline');
});
