import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretMyketApi, jwtClaims, lockAnswerFromRpc, myketApiDecision, myketApiMode, secRow, verifyWithMyketApi } from './security';
import { DB_ACTIONS } from './admin';

const UID = '33333333-3333-4333-8333-333333333333';
function fakeJwt(claims: Record<string, unknown>): string {
  const b = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b({ alg: 'HS256' })}.${b(claims)}.sig`;
}

test('jwtClaims: sub + session id, garbage tolerated', () => {
  assert.deepEqual(jwtClaims(fakeJwt({ sub: UID, session_id: 'sess-1' })), { sub: UID, sid: 'sess-1' });
  assert.deepEqual(jwtClaims(fakeJwt({ sub: 'not-a-uuid' })), { sub: null, sid: null });
  assert.deepEqual(jwtClaims('x.y.z'), { sub: null, sid: null });
  assert.deepEqual(jwtClaims(null), { sub: null, sid: null });
});

test('secRow: only whitelisted kinds, headers validated, raw IP passed to SQL for hashing', () => {
  const req = new Request('https://x/api/rewards/redeem', {
    headers: { 'cf-connecting-ip': '1.2.3.4', 'X-ZP-Build': '6', 'X-ZP-Device': 'dev_abcdef12' },
  });
  const r = secRow(req, 'replayed_request', '/api/rewards/redeem', fakeJwt({ sub: UID, session_id: 's' }));
  assert.equal(r?.userId, UID);
  assert.equal(r?.sessionId, 's');
  assert.equal(r?.build, '6');
  assert.equal(r?.device, 'dev_abcdef12');
  assert.equal(r?.ip, '1.2.3.4');
  assert.equal(secRow(req, 'made_up_kind', '/x', null), null);
  const bad = new Request('https://x/', { headers: { 'X-ZP-Build': '6; drop', 'X-ZP-Device': '<script>' } });
  const r2 = secRow(bad, 'stale_request', '/x', null);
  assert.equal(r2?.build, null);
  assert.equal(r2?.device, null);
});

test('lockAnswerFromRpc: 423 lock JSON, 503 network-style, 401 revoked, normal answers untouched', async () => {
  const lock = await lockAnswerFromRpc(new Response(JSON.stringify({ code: 'ZP423', message: 'account_locked', details: '{"level":"lock","until":null}' }), { status: 423 }));
  assert.equal(lock?.status, 423);
  assert.equal(lock?.body.error, 'account_locked');
  assert.deepEqual(lock?.body.lock, { level: 'lock', until: null });
  const net = await lockAnswerFromRpc(new Response(JSON.stringify({ code: 'PGRST000', message: 'Service temporarily unavailable' }), { status: 503 }));
  assert.deepEqual(net, { status: 503, body: { ok: false, error: 'unavailable' } });
  const rev = await lockAnswerFromRpc(new Response(JSON.stringify({ code: 'ZP401', message: 'session_revoked' }), { status: 401 }));
  assert.equal(rev?.body.error, 'not_authenticated');
  assert.equal(await lockAnswerFromRpc(new Response('{"ok":true}', { status: 200 })), null);
  // a plain 401 (expired JWT) keeps the old handling
  assert.equal(await lockAnswerFromRpc(new Response('{"message":"JWT expired"}', { status: 401 })), null);
});

test('Myket API mode: off without token, explicit opt-in only', () => {
  assert.equal(myketApiMode('enforce', undefined), 'off');
  assert.equal(myketApiMode(undefined, 'tok'), 'off');
  assert.equal(myketApiMode('shadow', 'tok'), 'shadow');
  assert.equal(myketApiMode('enforce', 'tok'), 'enforce');
  assert.equal(myketApiMode('yes', 'tok'), 'off');
});

test('Myket API answer interpretation', () => {
  assert.deepEqual(interpretMyketApi(200, { purchaseState: 0, consumptionState: 1, purchaseTime: 5 }), { state: 'purchased', consumed: true, purchaseTime: 5 });
  assert.equal(interpretMyketApi(200, { purchaseState: 1 }).state, 'not_purchased');
  assert.equal(interpretMyketApi(404, { messageCode: 'NotFound' }).state, 'not_purchased');
  assert.equal(interpretMyketApi(400, { code: 400, messageCode: 'InvalidToken' }).state, 'not_purchased'); // seen live
  assert.equal(interpretMyketApi(400, { messageCode: 'PurchaseNotFound' }).state, 'not_purchased');
  assert.equal(interpretMyketApi(500, { code: 500, messageCode: 'InternalError' }).state, 'unknown');
  assert.equal(interpretMyketApi(502, null).state, 'unknown');
  assert.equal(interpretMyketApi(429, { messageCode: 'TooManyRequests' }).state, 'unknown');
  // bad access token = our config problem, never the player's
  assert.equal(interpretMyketApi(401, null).state, 'auth_error');
  assert.equal(interpretMyketApi(403, { messageCode: 'Forbidden' }).state, 'auth_error');
  assert.equal(interpretMyketApi(400, { messageCode: 'InvalidAccessToken' }).state, 'auth_error');
  // not definitive: unknown codes, 404 without a code (URL moved), 200 with an unexpected shape
  assert.equal(interpretMyketApi(400, { messageCode: 'InvalidPackageName' }).state, 'unknown');
  assert.equal(interpretMyketApi(400, { messageCode: 'ValidationError' }).state, 'unknown');
  assert.equal(interpretMyketApi(400, null).state, 'unknown');
  assert.equal(interpretMyketApi(404, '<html>').state, 'unknown');
  assert.equal(interpretMyketApi(200, { ok: true }).state, 'unknown');
});

test('Myket API request: URL, header, body; network error = unknown', async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ purchaseState: 0, consumptionState: 0 }), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await verifyWithMyketApi('ir.zaviyepenhan.game', 'coins_500', 'TOKEN1', 'acc', fake);
  assert.equal(r.state, 'purchased');
  assert.equal(seen!.url, 'https://developer.myket.ir/api/partners/applications/ir.zaviyepenhan.game/purchases/products/coins_500/verify');
  assert.equal((seen!.init.headers as Record<string, string>)['X-Access-Token'], 'acc');
  assert.equal(seen!.init.body, '{"tokenId":"TOKEN1"}');
  const boom = (async () => { throw new Error('net'); }) as unknown as typeof fetch;
  assert.equal((await verifyWithMyketApi('p', 's', 't', 'a', boom)).state, 'unknown');
});

test('admin panel exposes the anti-tamper actions', () => {
  for (const a of ['sec_feed', 'sec_flags', 'sec_flag_review', 'sec_config_get', 'sec_config_set', 'user_security', 'user_lock', 'user_kick', 'user_hardblock', 'user_unlock']) {
    assert.equal(DB_ACTIONS.has(a), true, a);
  }
});

test('Myket API balanced enforce: refuse only a definitive not_purchased, everything else fails open', () => {
  const np = interpretMyketApi(400, { messageCode: 'InvalidToken' });
  assert.equal(myketApiDecision('enforce', np), 'refuse');
  assert.equal(myketApiDecision('shadow', np), 'grant');
  assert.equal(myketApiDecision('off', np), 'grant');
  assert.equal(myketApiDecision('enforce', interpretMyketApi(200, { purchaseState: 1 })), 'refuse');
  for (const r of [
    interpretMyketApi(200, { purchaseState: 0, consumptionState: 1 }),
    interpretMyketApi(500, null), interpretMyketApi(503, null), interpretMyketApi(429, null),
    interpretMyketApi(401, null), interpretMyketApi(403, null), interpretMyketApi(404, null),
    interpretMyketApi(400, { messageCode: 'SomethingNew' }),
    { state: 'unknown' as const, detail: 'network' },
  ]) assert.equal(myketApiDecision('enforce', r), 'grant', JSON.stringify(r));
});

test('Myket API request: timeout aborts quickly and fails open', async () => {
  const hang = ((_u: string, init: RequestInit) =>
    new Promise<Response>((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
  const t0 = Date.now();
  const r = await verifyWithMyketApi('pkg', 'coins_500', 'tok', 'acc', hang, 50);
  assert.equal(r.state, 'unknown');
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(myketApiDecision('enforce', r), 'grant');
});
