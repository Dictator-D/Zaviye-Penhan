import test from 'node:test';
import assert from 'node:assert/strict';
import { ALERT_FROM, alertEmail, sendResend } from './alerts';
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

test('alert e-mail: subject/body, HTML escaped, Resend request', async () => {
  const one = alertEmail([{ id: 1, kind: 'purchase', severity: 2, title: 'خرید تأیید شد', body: 'a@b <x>' }], 'digest', 3);
  assert.equal(one.subject, 'زاویه پنهان: خرید تأیید شد');
  assert.match(one.html, /a@b &lt;x&gt;/);
  assert.match(one.text, /نخوانده در پنل: 3/);
  const many = alertEmail([{ id: 1, kind: 'lock', severity: 3, title: 'L' }, { id: 2, kind: 'signup', severity: 1, title: 'S' }], 'urgent');
  assert.equal(many.subject, '🔴 زاویه پنهان: 2 هشدار (1 مهم)');
  let seen: { url: string; init: RequestInit } | null = null;
  const fake = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response('{"id":"x"}', { status: 200 }); }) as unknown as typeof fetch;
  const r = await sendResend('re_test', 'hh@example.com', one, fake);
  assert.equal(r.ok, true);
  assert.equal(seen!.url, 'https://api.resend.com/emails');
  assert.equal((seen!.init.headers as Record<string, string>).Authorization, 'Bearer re_test');
  const body = JSON.parse(String(seen!.init.body));
  assert.equal(body.from, ALERT_FROM);
  assert.deepEqual(body.to, ['hh@example.com']);
  const boom = (async () => { throw new Error('net'); }) as unknown as typeof fetch;
  assert.deepEqual(await sendResend('k', 't@x.io', one, boom), { ok: false, status: 0 });
});
