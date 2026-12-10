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
  assert.equal(await confirmPurchaseReceipt(receipt()), 'already_credited'); // 1.3.3: credited token set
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

/* ---------------------------------------------------------------------------
 * 1.3.3: native receipts persisted before consume are adopted once; a token is never paid twice.
 * ------------------------------------------------------------------------- */
const { adoptNativeReceipts, setLivePurchaseActive, isTokenCredited, pendingPurchaseSkus } = await import('./rewardsApi');

function fakeBridge(pending: Array<{ token: string; sku: string; originalJson: string; signature: string }>) {
  const acked: string[] = [];
  const left = [...pending];
  return {
    acked,
    bridge: {
      purchaseProduct: async () => ({ purchased: false, verified: false }),
      pendingPurchases: async () => left.filter((p) => !acked.includes(p.token)),
      ackPurchase: async (t: string) => void acked.push(t),
    },
  };
}

test('1.3.3 adopt: a receipt left natively (app killed after payment) is verified and credited exactly once', async () => {
  const { bridge, acked } = fakeBridge([receipt('kill-1')]);
  replies = [{ status: 200, body: { ok: true, duplicate: false, coins: 500 } }];
  assert.equal(await adoptNativeReceipts(bridge), 1);
  assert.deepEqual(credits, [[500, 'coins_500']]);
  assert.deepEqual(acked, ['kill-1']);
  assert.equal(isTokenCredited('kill-1'), true);
  // delivered again (ack lost): server would say duplicate ok — still nothing paid
  const again = fakeBridge([receipt('kill-1')]);
  replies = [{ status: 200, body: { ok: true, duplicate: true, coins: 500 } }];
  assert.equal(await adoptNativeReceipts(again.bridge), 0);
  assert.deepEqual(again.acked, ['kill-1']);
  assert.deepEqual(credits, [[500, 'coins_500']]);
});

test('1.3.3 adopt: offline → queued uncredited («در حال بررسی»), credited by the next flush once', async () => {
  const { bridge } = fakeBridge([receipt('off-1')]);
  replies = ['network-error'];
  assert.equal(await adoptNativeReceipts(bridge), 1);
  assert.deepEqual(credits, []);
  assert.deepEqual(pendingPurchaseSkus(), ['coins_500']);
  replies = [{ status: 200, body: { ok: true, coins: 500 } }];
  await flushPurchaseReceipts();
  replies = [{ status: 200, body: { ok: true, duplicate: true, coins: 500 } }];
  await flushPurchaseReceipts();
  assert.deepEqual(credits, [[500, 'coins_500']]);
  assert.deepEqual(pendingPurchaseSkus(), []);
});

test('1.3.3 adopt waits while the live purchase flow owns the receipt', async () => {
  const { bridge, acked } = fakeBridge([receipt('live-1')]);
  setLivePurchaseActive(true);
  assert.equal(await adoptNativeReceipts(bridge), 0);
  assert.deepEqual(acked, []);
  setLivePurchaseActive(false);
});

test('1.3.3 confirm: an already credited token is never paid again (live flow after adoption)', async () => {
  replies = [{ status: 200, body: { ok: true, coins: 500 } }];
  assert.equal(await confirmPurchaseReceipt(receipt('twice-1')), 'credit');
  replies = [{ status: 200, body: { ok: true, duplicate: true, coins: 500 } }];
  assert.equal(await confirmPurchaseReceipt(receipt('twice-1')), 'already_credited');
  assert.equal(calls.length, 1);
});

test('1.3.3 locked account (423) keeps the receipt queued and pays nothing yet', async () => {
  replies = [{ status: 423, body: { ok: false, error: 'account_locked' } }];
  assert.equal(await confirmPurchaseReceipt(receipt('lock-1')), 'defer');
  assert.deepEqual(credits, []);
  assert.equal(queue().some((q) => q.token === 'lock-1' && q.credited === false), true);
});
