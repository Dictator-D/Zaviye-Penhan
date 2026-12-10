import test from 'node:test';
import assert from 'node:assert/strict';
import { alertText, normaliseIrMobile, smsProvider, smsRequest, smsText } from './alerts';
import { ALERT_TOKEN_TTL_SEC, DB_ACTIONS, WORKER_ACTIONS, handlePanel, pingPreview, signAlertToken, signSession, verifyAlertToken, type PanelDeps } from './admin';

const SECRET = 'test-token-secret-0123456789';
const ADMIN = '11111111-1111-4111-8111-111111111111';

test('alert poll token: valid, tampered, expired, not interchangeable with a session token', async () => {
  const now = 1_800_000_000;
  const t = await signAlertToken(SECRET, ADMIN, 4, now);
  const c = await verifyAlertToken(SECRET, t, now + 100);
  assert.equal(c?.sub, ADMIN);
  assert.equal(c?.ep, 4);
  assert.equal(await verifyAlertToken(SECRET, t, now + ALERT_TOKEN_TTL_SEC + 1), null);
  assert.equal(await verifyAlertToken('other-secret-0123456789', t, now + 1), null);
  const parts = t.split('.');
  assert.equal(await verifyAlertToken(SECRET, `${parts[0]}.${parts[1]}x.${parts[2]}`, now + 1), null);
  const sess = await signSession(SECRET, ADMIN, 4, now);
  assert.equal(await verifyAlertToken(SECRET, sess, now + 1), null);
});

test('alerts poll route: 401 without/with bad token, forwards to the gateway with the token epoch', async () => {
  const calls: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ ok: true, unread: 2, items: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    const env = { ADMIN_TOKEN: 'admintoken-0123456789', TOKEN_SECRET: SECRET, SUPABASE_SECRET_KEY: 'sb_secret_x' };
    const deps: PanelDeps = { supabaseUrl: 'https://sb', verifiedUserId: async () => null, forward: async () => new Response('{}'), cors: {} };
    const r1 = await handlePanel(new Request('https://w/api/panel/alerts/poll', { method: 'POST', body: '{}' }), env, deps);
    assert.equal(r1.status, 401);
    const tok = await signAlertToken(SECRET, ADMIN, 7, Math.floor(Date.now() / 1000));
    const r2 = await handlePanel(new Request('https://w/api/panel/alerts/poll', { method: 'POST', body: '{"sinceId":5}', headers: { 'X-ZP-Alert-Token': tok } }), env, deps);
    assert.equal(r2.status, 200);
    assert.equal(((await r2.json()) as { unread: number }).unread, 2);
    const sent = calls[0] as { p_action: string; p_epoch: number; p_admin: string; p_args: { sinceId: number } };
    assert.equal(sent.p_action, 'alerts_poll');
    assert.equal(sent.p_epoch, 7);
    assert.equal(sent.p_admin, ADMIN);
    assert.equal(sent.p_args.sinceId, 5);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('broadcast + alerts actions are routed', () => {
  for (const a of ['alerts_list', 'alerts_read', 'alerts_config_get', 'alerts_config_set', 'broadcast']) assert.equal(DB_ACTIONS.has(a), true, a);
  for (const a of ['alerts_token', 'notify_ping', 'notify_ping_get']) assert.equal(WORKER_ACTIONS.has(a), true, a);
  assert.equal(pingPreview('فصل دوم'), 'فصل دوم منتظر کارآگاه است. بیا حلش کن.');
});

test('outbound alert text + SMS adapters (pure)', () => {
  assert.match(alertText({ id: 1, kind: 'purchase', severity: 3, title: 'T', body: 'B' }), /🔴 زاویه پنهان — T\nB/);
  assert.equal(smsText([{ id: 1, kind: 'x', severity: 2, title: 'A' }, { id: 2, kind: 'x', severity: 2, title: 'B' }]).startsWith('زاویه پنهان: 2 هشدار'), true);
  assert.equal(normaliseIrMobile('+989121234567'), '09121234567');
  assert.equal(normaliseIrMobile('0912123'), null);
  assert.equal(smsProvider('kavenegar'), 'kavenegar');
  assert.equal(smsProvider('twilio'), null);
  const k = smsRequest('kavenegar', 'KEY', '1000', '09121234567', 'hi');
  assert.equal(k?.url, 'https://api.kavenegar.com/v1/KEY/sms/send.json');
  const i = smsRequest('ippanel', 'KEY', '+983000', '09121234567', 'hi');
  assert.equal((i?.init.headers as Record<string, string>).apikey, 'KEY');
  const s = smsRequest('smsir', 'KEY', '3000', '09121234567', 'hi');
  assert.deepEqual(JSON.parse(String(s?.init.body)), { lineNumber: 3000, messageText: 'hi', mobiles: ['09121234567'] });
  assert.equal(smsRequest('smsir', '', '3000', '09121234567', 'hi'), null);
});
