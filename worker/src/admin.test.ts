import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePanel, pinLooksOk, signSession, verifySession, SESSION_TTL_SEC, type PanelDeps, type PanelEnv } from './admin';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const SECRET = 'test-token-secret-0123456789';

test('PIN rules', () => {
  for (const ok of ['482915', '90817263', '120934875601']) assert.equal(pinLooksOk(ok), true, ok);
  for (const bad of ['12345', '111111', '123456', '987654', '4567890', 'abcdef', '1234567890123', 482915, null]) {
    assert.equal(pinLooksOk(bad as unknown), false, String(bad));
  }
});

test('session token: valid, tampered, expired, wrong user, bad secret', async () => {
  const now = 1_800_000_000;
  const t = await signSession(SECRET, ADMIN, 3, now);
  const ok = await verifySession(SECRET, t, ADMIN, now + 10);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.claims.ep, 3);
  assert.deepEqual(await verifySession(SECRET, t, USER, now + 10), { ok: false, reason: 'wrong_user' });
  assert.deepEqual(await verifySession(SECRET, t, ADMIN, now + SESSION_TTL_SEC), { ok: false, reason: 'expired' });
  assert.deepEqual(await verifySession('other-secret-xxxxxxxxxxxx', t, ADMIN, now), { ok: false, reason: 'bad_signature' });
  const [h, p, s] = t.split('.');
  const forged = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  forged.sub = USER;
  const p2 = Buffer.from(JSON.stringify(forged)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal((await verifySession(SECRET, `${h}.${p2}.${s}`, USER, now)).ok, false);
  assert.deepEqual(await verifySession(SECRET, null, ADMIN, now), { ok: false, reason: 'missing' });
  assert.deepEqual(await verifySession(SECRET, 'a.b', ADMIN, now), { ok: false, reason: 'malformed' });
  // a token that claims a longer lifetime than allowed is refused even if signed
  const long = await signSession(SECRET, ADMIN, 3, now, SESSION_TTL_SEC * 10);
  assert.equal((await verifySession(SECRET, long, ADMIN, now + 5)).ok, false);
});

/* ---------- route guard with a fake Supabase gateway ---------- */

type Call = { action: string; admin: string; epoch: number | null; token: string; apikey: string };
function setup(opts: { admins?: Record<string, { epoch: number; pin?: string }> } = {}) {
  const admins = opts.admins ?? { [ADMIN]: { epoch: 5, pin: '482915' } };
  const calls: Call[] = [];
  const forwards: string[] = [];
  const env: PanelEnv = { ADMIN_TOKEN: 'server-admin-token-xyz', TOKEN_SECRET: SECRET, SUPABASE_SECRET_KEY: 'sb_secret_test' };
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    const apikey = (init.headers as Record<string, string>).apikey;
    calls.push({ action: b.p_action, admin: b.p_admin, epoch: b.p_epoch, token: b.p_token, apikey });
    const a = admins[b.p_admin];
    const res = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    if (b.p_token !== env.ADMIN_TOKEN || !a) return res({ ok: false, error: 'forbidden' });
    if (b.p_action === 'auth_status') return res({ ok: true, admin: true, pinSet: true });
    if (b.p_action === 'pin_verify') return res(b.p_args.pin === a.pin ? { ok: true, epoch: a.epoch } : { ok: false, error: 'wrong_pin' });
    if (b.p_epoch !== a.epoch) return res({ ok: false, error: 'session_expired' });
    return res({ ok: true, action: b.p_action });
  }) as typeof fetch;
  const deps: PanelDeps = {
    supabaseUrl: 'https://example.supabase.co',
    verifiedUserId: async (jwt) => (jwt === 'jwt-admin-aaaaaaaaaaaaaaaaaaaa' ? ADMIN : jwt === 'jwt-user-bbbbbbbbbbbbbbbbbbbbbb' ? USER : null),
    forward: async (m, p) => {
      forwards.push(`${m} ${p}`);
      return new Response(JSON.stringify({ ok: true, config: { minVersionCode: 0 }, id: 9, display: 'ZP-AAAA-BBBB' }), { status: 200 });
    },
    cors: {},
  };
  const req = (path: string, body: unknown, jwt?: string, session?: string) =>
    handlePanel(
      new Request(`https://w.example${path}`, {
        method: 'POST',
        headers: { ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(session ? { 'X-ZP-Admin-Session': session } : {}) },
        body: JSON.stringify(body),
      }),
      env,
      deps
    );
  return { env, calls, forwards, req };
}

const ROUTES: Array<[string, unknown]> = [
  ['/api/panel/auth/status', {}],
  ['/api/panel/auth/pin', { pin: '482915' }],
  ['/api/panel/auth/pin', { pin: '482915', setup: true }],
  ['/api/panel/auth/logout', {}],
  ['/api/panel/rpc', { action: 'dashboard' }],
  ['/api/panel/rpc', { action: 'user_grant', args: { id: ADMIN, amount: 1000 } }],
  ['/api/panel/rpc', { action: 'app_config_put', args: { minVersionCode: 99 } }],
  ['/api/panel/rpc', { action: 'gc_create', args: { coins: 1000, maxUses: 1 } }],
];

test('no token → 401 everywhere, nothing forwarded', async () => {
  const s = setup();
  for (const [p, b] of ROUTES) assert.equal((await s.req(p, b)).status, 401, p);
  assert.equal(s.forwards.length, 0);
});

test('normal signed-in user → 403 on every admin route, even with a forged/foreign session', async () => {
  const s = setup();
  const adminSession = await signSession(SECRET, ADMIN, 5, Math.floor(Date.now() / 1000));
  const userSession = await signSession(SECRET, USER, 5, Math.floor(Date.now() / 1000));
  for (const [p, b] of ROUTES) {
    assert.equal((await s.req(p, b, 'jwt-user-bbbbbbbbbbbbbbbbbbbbbb')).status, 403, p);
    assert.equal((await s.req(p, b, 'jwt-user-bbbbbbbbbbbbbbbbbbbbbb', adminSession)).status, 403, `${p} + admin session`);
    assert.equal((await s.req(p, b, 'jwt-user-bbbbbbbbbbbbbbbbbbbbbb', userSession)).status, 403, `${p} + own signed session`);
  }
  assert.equal(s.forwards.length, 0);
});

test('admin: PIN → session → actions; epoch bump kills the session; wrong PIN gives no session', async () => {
  const s = setup();
  const J = 'jwt-admin-aaaaaaaaaaaaaaaaaaaa';
  const bad = await (await s.req('/api/panel/auth/pin', { pin: '000001' }, J)).json();
  assert.equal(bad.ok, false);
  assert.equal(bad.session, undefined);
  assert.equal((await s.req('/api/panel/rpc', { action: 'dashboard' }, J)).status, 401); // admin without session
  const good = await (await s.req('/api/panel/auth/pin', { pin: '482915' }, J)).json();
  assert.equal(good.ok, true);
  const r = await s.req('/api/panel/rpc', { action: 'dashboard' }, J, good.session);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).action, 'dashboard');
  const last = s.calls[s.calls.length - 1];
  assert.equal(last.epoch, 5);
  assert.equal(last.apikey, 'sb_secret_test');
  // worker-side action: authz first, then forward
  const cfg = await s.req('/api/panel/rpc', { action: 'app_config_put', args: { minVersionCode: 0, evil: 1 } }, J, good.session);
  assert.equal(cfg.status, 200);
  assert.equal(s.calls[s.calls.length - 1].action, 'authz');
  assert.deepEqual(s.forwards, ['PUT /api/app/config']);
  assert.equal((await s.req('/api/panel/rpc', { action: 'drop_everything' }, J, good.session)).status, 400);
  // old session after an epoch bump (logout / PIN change elsewhere)
  const stale = await signSession(SECRET, ADMIN, 4, Math.floor(Date.now() / 1000));
  assert.equal((await s.req('/api/panel/rpc', { action: 'dashboard' }, J, stale)).status, 401);
  // a session copied to another admin's JWT is refused
  assert.equal((await s.req('/api/panel/rpc', { action: 'dashboard' }, J, await signSession(SECRET, USER, 5, Math.floor(Date.now() / 1000)))).status, 403);
});

test('setup refuses weak PINs before reaching SQL', async () => {
  const s = setup();
  const r = await (await s.req('/api/panel/auth/pin', { pin: '123456', setup: true }, 'jwt-admin-aaaaaaaaaaaaaaaaaaaa')).json();
  assert.equal(r.error, 'weak_pin');
  assert.equal(s.calls.some((c) => c.action === 'pin_set'), false);
});
