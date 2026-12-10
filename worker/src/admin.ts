/* ----------------------------------------------------------------------------
 * Admin panel API («پنل زاویه پنهان») — /api/panel/*
 *
 * Layers (every request, every time):
 *   1. Supabase access token (Authorization: Bearer) verified by Supabase (/auth/v1/user)
 *   2. Admin allowlist (zp_private.admins) — checked inside SQL by public.zp_admin_gateway,
 *      which only service_role (Worker secret SUPABASE_SECRET_KEY) may execute and which also
 *      requires the Worker ADMIN_TOKEN hash
 *   3. Admin session (X-ZP-Admin-Session): HMAC-SHA256 token, 30 min, bound to the user id and to
 *      the admin's session epoch; issued only after the admin PIN (bcrypt in SQL, lockout) matched
 *   4. Every call is written to zp_private.admin_audit_log (denied ones too)
 * Nothing secret is ever sent to the app: no ADMIN_TOKEN, no service key.
 * -------------------------------------------------------------------------- */

export interface PanelEnv {
  ADMIN_TOKEN: string;
  TOKEN_SECRET: string;
  /** Supabase secret key (sb_secret_…, role service_role). Only used for zp_admin_gateway. */
  SUPABASE_SECRET_KEY?: string;
  /** Optional dedicated HMAC secret for admin sessions (default: derived from TOKEN_SECRET). */
  ADMIN_SESSION_SECRET?: string;
  ADMIN_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  AUTH_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}

export interface PanelDeps {
  supabaseUrl: string;
  /** Verified Supabase user id for a JWT; null = invalid token; throws on network trouble. */
  verifiedUserId(jwt: string): Promise<string | null>;
  /** Calls an existing X-Admin-Token handler in-process (the token never leaves the Worker). */
  forward(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<Response>;
  cors: Record<string, string>;
  /** Outside-game "ping" for the shipped APKs' background worker (KV, see index.ts handleContentVersion). */
  notifyPing?(label: string): Promise<{ count: number; at: string }>;
  notifyPingGet?(): Promise<{ count: number; label: string; at: string } | null>;
}

export const SESSION_TTL_SEC = 30 * 60;
const SESSION_HEADER = 'X-ZP-Admin-Session';
const enc = new TextEncoder();

/* ---------------- pure helpers (unit-tested) ---------------- */

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PIN rules (same as SQL zp_private.pin_ok): 6–12 digits, not one repeated digit, not a straight run. */
export function pinLooksOk(pin: unknown): pin is string {
  if (typeof pin !== 'string' || !/^[0-9]{6,12}$/.test(pin)) return false;
  if (/^(.)\1+$/.test(pin)) return false;
  if ('01234567890123456789'.includes(pin) || '98765432109876543210'.includes(pin)) return false;
  return true;
}

async function sessionKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', base, enc.encode('zp-admin-session-v1'));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export type SessionClaims = { v: 1; sub: string; ep: number; iat: number; exp: number };

export async function signSession(secret: string, sub: string, epoch: number, nowSec: number, ttl = SESSION_TTL_SEC): Promise<string> {
  const claims: SessionClaims = { v: 1, sub, ep: epoch, iat: nowSec, exp: nowSec + ttl };
  const payload = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await sessionKey(secret), enc.encode(`zpadm.${payload}`)));
  return `zpadm.${payload}.${b64url(sig)}`;
}

export type SessionCheck = { ok: true; claims: SessionClaims } | { ok: false; reason: 'missing' | 'malformed' | 'bad_signature' | 'expired' | 'wrong_user' };

/** Verifies signature, expiry and that the session belongs to the (already verified) JWT user. */
export async function verifySession(secret: string, token: string | null | undefined, jwtUserId: string, nowSec: number): Promise<SessionCheck> {
  if (!token) return { ok: false, reason: 'missing' };
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'zpadm' || token.length > 600) return { ok: false, reason: 'malformed' };
  let claims: SessionClaims;
  try {
    const expected = new Uint8Array(await crypto.subtle.sign('HMAC', await sessionKey(secret), enc.encode(`zpadm.${parts[1]}`)));
    if (!safeEqual(expected, fromB64url(parts[2]))) return { ok: false, reason: 'bad_signature' };
    claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))) as SessionClaims;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (claims.v !== 1 || typeof claims.sub !== 'string' || !Number.isInteger(claims.ep) || !Number.isInteger(claims.exp)) {
    return { ok: false, reason: 'malformed' };
  }
  if (claims.exp <= nowSec || claims.iat > nowSec + 60 || claims.exp - claims.iat > SESSION_TTL_SEC) return { ok: false, reason: 'expired' };
  if (claims.sub.toLowerCase() !== jwtUserId.toLowerCase()) return { ok: false, reason: 'wrong_user' };
  return { ok: true, claims };
}

/** Actions the app may ask for; anything else is rejected before reaching SQL. */
export const DB_ACTIONS = new Set([
  'dashboard', 'gc_list', 'gc_set_active', 'gc_update', 'gc_redemptions', 'gc_failed',
  'user_search', 'user_detail', 'user_grant', 'user_adjust', 'user_save_patch', 'user_block', 'user_reset_limits',
  'notif_send', 'notif_list', 'notif_delete', 'telegram_get', 'audit_list', 'pin_change',
  'user_case_reset', 'user_sync', 'tg_rewards', 'errors', 'abuse', 'iap', 'anticheat_get', 'anticheat_set',
  // anti-tamper (009)
  'sec_feed', 'sec_flags', 'sec_flag_review', 'sec_config_get', 'sec_config_set', 'sec_device',
  'user_security', 'user_lock', 'user_kick', 'user_hardblock', 'user_unlock',
  // admin alerts + broadcast (010)
  'alerts_list', 'alerts_read', 'alerts_config_get', 'alerts_config_set', 'broadcast',
]);
export const WORKER_ACTIONS = new Set(['app_config_get', 'app_config_put', 'gc_create', 'telegram_set', 'manifest_get', 'alerts_token', 'notify_ping', 'notify_ping_get']);

/* ---------------- background alert poll token (admin phone WorkManager) ---------------- */

export const ALERT_TOKEN_TTL_SEC = 90 * 24 * 3600;
const ALERT_HEADER = 'X-ZP-Alert-Token';
export type AlertClaims = { v: 1; scope: 'alerts'; sub: string; ep: number; iat: number; exp: number };

async function alertKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derived = await crypto.subtle.sign('HMAC', base, enc.encode('zp-admin-alerts-v1'));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/** Read-only token: lets the phone poll new alert titles; revoked by admin logout / PIN change (epoch). */
export async function signAlertToken(secret: string, sub: string, epoch: number, nowSec: number): Promise<string> {
  const claims: AlertClaims = { v: 1, scope: 'alerts', sub, ep: epoch, iat: nowSec, exp: nowSec + ALERT_TOKEN_TTL_SEC };
  const payload = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await alertKey(secret), enc.encode(`zpalr.${payload}`)));
  return `zpalr.${payload}.${b64url(sig)}`;
}

export async function verifyAlertToken(secret: string, token: string | null | undefined, nowSec: number): Promise<AlertClaims | null> {
  if (!token || token.length > 600) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'zpalr') return null;
  try {
    const expected = new Uint8Array(await crypto.subtle.sign('HMAC', await alertKey(secret), enc.encode(`zpalr.${parts[1]}`)));
    if (!safeEqual(expected, fromB64url(parts[2]))) return null;
    const c = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))) as AlertClaims;
    if (c.v !== 1 || c.scope !== 'alerts' || !UUID_RE.test(c.sub) || !Number.isInteger(c.ep) || !Number.isInteger(c.exp)) return null;
    if (c.exp <= nowSec || c.iat > nowSec + 60) return null;
    return c;
  } catch {
    return null;
  }
}

/** Text the shipped game APK shows outside the game for a ping (fixed template in ZaviehNotificationWorker). */
export function pingPreview(label: string): string {
  return `${label} منتظر کارآگاه است. بیا حلش کن.`;
}

export function sessionSecret(env: PanelEnv): string {
  return (env.ADMIN_SESSION_SECRET || '').trim() || env.TOKEN_SECRET;
}

/* ---------------- HTTP ---------------- */

function bearer(req: Request): string | null {
  const m = (req.headers.get('Authorization') ?? '').match(/^Bearer\s+([A-Za-z0-9._-]{20,4096})$/);
  return m ? m[1] : null;
}

async function limited(l: PanelEnv['ADMIN_LIMITER'], key: string): Promise<boolean> {
  if (!l) return false;
  try {
    return !(await l.limit({ key })).success;
  } catch {
    return false;
  }
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const t = await req.text();
    if (t.length > 32 * 1024) return {};
    const v = t ? JSON.parse(t) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

type Gate = Record<string, unknown> & { ok?: boolean; error?: string };

async function gateway(env: PanelEnv, deps: PanelDeps, userId: string, epoch: number | null, action: string, args: Record<string, unknown>, ip: string): Promise<Gate | null> {
  if (!env.SUPABASE_SECRET_KEY) return { ok: false, error: 'admin_unconfigured' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 9000);
  try {
    const res = await fetch(`${deps.supabaseUrl}/rest/v1/rpc/zp_admin_gateway`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: env.ADMIN_TOKEN, p_admin: userId, p_epoch: epoch, p_action: action, p_args: args, p_ip: ip }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as Gate;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function handlePanel(req: Request, env: PanelEnv, deps: PanelDeps): Promise<Response> {
  const out = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...deps.cors },
    });
  const { pathname } = new URL(req.url);
  if (req.method !== 'POST') return out({ ok: false, error: 'method_not_allowed' }, 405);
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';

  // 0) background alert poll from the admin phone: read-only token instead of JWT + PIN session
  if (pathname === '/api/panel/alerts/poll') {
    if (await limited(env.ADMIN_LIMITER, `adm:poll:${ip}`)) return out({ ok: false, error: 'rate_limited' }, 429);
    const claims = await verifyAlertToken(sessionSecret(env), req.headers.get(ALERT_HEADER), Math.floor(Date.now() / 1000));
    if (!claims) return out({ ok: false, error: 'not_authenticated' }, 401);
    const b = await readBody(req);
    const since = typeof b.sinceId === 'number' && Number.isInteger(b.sinceId) && b.sinceId >= 0 ? b.sinceId : 0;
    const r = await gateway(env, deps, claims.sub, claims.ep, 'alerts_poll', { sinceId: since }, ip);
    if (!r) return out({ ok: false, error: 'unavailable' }, 503);
    if (r.error === 'forbidden' || r.error === 'session_expired') return out({ ok: false, error: 'revoked' }, 401);
    return out(r);
  }

  // 1) Supabase JWT
  const jwt = bearer(req);
  if (!jwt) return out({ ok: false, error: 'not_authenticated' }, 401);
  if ((await limited(env.ADMIN_LIMITER, `adm:ip:${ip}`)) || (await limited(env.ADMIN_LIMITER, `adm:jwt:${jwt.slice(-24)}`))) {
    return out({ ok: false, error: 'rate_limited' }, 429);
  }
  let userId: string | null;
  try {
    userId = await deps.verifiedUserId(jwt);
  } catch {
    return out({ ok: false, error: 'unavailable' }, 503);
  }
  if (!userId) return out({ ok: false, error: 'not_authenticated' }, 401);
  const body = await readBody(req);
  const call = (action: string, args: Record<string, unknown>, epoch: number | null) => gateway(env, deps, userId!, epoch, action, args, ip);

  // 2) allowlist + PIN (auth routes)
  if (pathname === '/api/panel/auth/status' || pathname === '/api/panel/auth/pin') {
    if (pathname === '/api/panel/auth/pin' && (await limited(env.AUTH_LIMITER, `adm:pin:${userId}`))) {
      return out({ ok: false, error: 'rate_limited' }, 429);
    }
    const st = await call('auth_status', {}, null);
    if (!st) return out({ ok: false, error: 'unavailable' }, 503);
    if (st.error === 'forbidden' || st.admin !== true) return out({ ok: false, error: 'forbidden' }, 403);
    if (pathname === '/api/panel/auth/status') return out(st);

    const pin = body.pin;
    const setup = body.setup === true;
    if (setup && !pinLooksOk(pin)) return out({ ok: false, error: 'weak_pin' });
    if (typeof pin !== 'string' || !/^[0-9]{6,12}$/.test(pin)) return out({ ok: false, error: 'wrong_pin' });
    const r = await call(setup ? 'pin_set' : 'pin_verify', { pin }, null);
    if (!r) return out({ ok: false, error: 'unavailable' }, 503);
    if (!r.ok || typeof r.epoch !== 'number') return out(r);
    const now = Math.floor(Date.now() / 1000);
    return out({ ok: true, session: await signSession(sessionSecret(env), userId, r.epoch, now), expiresAt: (now + SESSION_TTL_SEC) * 1000 });
  }

  if (pathname !== '/api/panel/rpc' && pathname !== '/api/panel/auth/logout') return out({ ok: false, error: 'not_found' }, 404);

  // 3) admin session (a non-admin is told 403, an admin without a valid session 401)
  const now = Math.floor(Date.now() / 1000);
  const sess = await verifySession(sessionSecret(env), req.headers.get(SESSION_HEADER), userId, now);
  if (!sess.ok) {
    if (sess.reason === 'wrong_user') {
      await call('denied_session', { why: 'wrong_user' }, null);
      return out({ ok: false, error: 'forbidden' }, 403);
    }
    const st = await call('auth_status', {}, null);
    if (!st) return out({ ok: false, error: 'unavailable' }, 503);
    if (st.admin !== true) return out({ ok: false, error: 'forbidden' }, 403);
    return out({ ok: false, error: 'session_expired' }, 401);
  }
  const epoch = sess.claims.ep;

  if (pathname === '/api/panel/auth/logout') {
    const r = await call('logout', {}, epoch);
    return out(r ?? { ok: false, error: 'unavailable' }, r?.error === 'forbidden' ? 403 : 200);
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
  const fail = (r: Gate | null): Response | null => {
    if (!r) return out({ ok: false, error: 'unavailable' }, 503);
    if (r.error === 'forbidden') return out({ ok: false, error: 'forbidden' }, 403);
    if (r.error === 'session_expired') return out({ ok: false, error: 'session_expired' }, 401);
    return null;
  };

  if (DB_ACTIONS.has(action)) {
    const r = await call(action, args, epoch);
    return fail(r) ?? out(r);
  }
  if (!WORKER_ACTIONS.has(action)) return out({ ok: false, error: 'unknown_action' }, 400);

  // Worker-side actions: the gateway authorises + audits first, then the Worker acts.
  const auth = await call('authz', { ...args, _op: action }, epoch);
  const denied = fail(auth);
  if (denied) return denied;
  if (!auth?.ok) return out(auth);

  if (action === 'app_config_get') {
    const r = await deps.forward('GET', '/api/app/config');
    return out({ ok: r.ok, config: await r.json().catch(() => null) });
  }
  if (action === 'manifest_get') {
    const r = await deps.forward('GET', '/api/content/manifest');
    const m = (await r.json().catch(() => null)) as { version?: number; stages?: unknown[]; seasons?: unknown[]; updatedAt?: string } | null;
    return out({
      ok: r.ok,
      manifest: m ? { version: m.version ?? null, stages: Array.isArray(m.stages) ? m.stages.length : 0, seasons: Array.isArray(m.seasons) ? m.seasons.length : 0, updatedAt: m.updatedAt ?? null } : null,
    });
  }
  if (action === 'app_config_put') {
    const allowed = ['minVersionCode', 'latestVersionCode', 'latestVersionName', 'storeUrl', 'storeDeepLink', 'title', 'message', 'softTitle', 'softMessage', 'changelog'];
    const patch: Record<string, unknown> = {};
    for (const k of allowed) if (k in args) patch[k] = args[k];
    const r = await deps.forward('PUT', '/api/app/config', patch);
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    return out(r.ok ? { ok: true, config: j?.config } : { ok: false, error: (j?.error as string) || 'rejected' });
  }
  if (action === 'gc_create') {
    const coins = Number(args.coins);
    const maxUses = Number(args.maxUses);
    if (!Number.isInteger(coins) || coins < 1 || coins > 1000) return out({ ok: false, error: 'bad_coins' });
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000) return out({ ok: false, error: 'bad_maxUses' });
    const code = typeof args.code === 'string' && args.code.trim() ? args.code.trim().slice(0, 40) : undefined;
    const payload: Record<string, unknown> = { coins, maxUses, label: typeof args.label === 'string' && args.label.trim() ? args.label.trim().slice(0, 60) : 'کد هدیه' };
    if (code) payload.code = code;
    if (typeof args.expiresAt === 'string' && args.expiresAt) payload.expiresAt = args.expiresAt;
    if (typeof args.note === 'string' && args.note.trim()) payload.note = args.note.trim().slice(0, 200);
    const r = await deps.forward('POST', '/api/admin/gift-codes', payload);
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !j?.ok) {
      const raw = String(j?.error ?? j?.message ?? 'rejected');
      return out({ ok: false, error: /duplicate|unique/i.test(raw) ? 'duplicate_code' : raw.slice(0, 120) });
    }
    const display = String(j.display ?? j.code ?? code ?? '');
    if (typeof j.id === 'number' && display) await call('gc_remember', { id: j.id, code: display }, epoch);
    return out({ ok: true, id: j.id, code: display });
  }
  if (action === 'alerts_token') {
    const now = Math.floor(Date.now() / 1000);
    return out({ ok: true, token: await signAlertToken(sessionSecret(env), userId, epoch, now), expiresAt: (now + ALERT_TOKEN_TTL_SEC) * 1000 });
  }
  if (action === 'notify_ping_get') {
    return out({ ok: true, ping: deps.notifyPingGet ? await deps.notifyPingGet() : null });
  }
  if (action === 'notify_ping') {
    const label = typeof args.label === 'string' ? args.label.replace(/\s+/g, ' ').trim() : '';
    if (label.length < 2 || label.length > 60) return out({ ok: false, error: 'bad_label' });
    if (!deps.notifyPing) return out({ ok: false, error: 'unavailable' });
    const r = await deps.notifyPing(label);
    return out({ ok: true, ...r, preview: pingPreview(label) });
  }
  if (action === 'telegram_set') {
    if (args.enabled === true) {
      // enabling needs the bot token secret + the bot being admin of the channel (checked by the existing handler)
      const r = await deps.forward('POST', '/api/admin/telegram/setup', {
        enabled: true,
        ...(typeof args.channel === 'string' ? { channel: args.channel } : {}),
        ...(typeof args.reward === 'number' ? { reward: args.reward } : {}),
      });
      const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
      return out(r.ok && j?.ok ? { ok: true, config: (j.config as Record<string, unknown> | undefined)?.config ?? j.config } : { ok: false, error: String(j?.error ?? 'rejected') });
    }
    const patch: Record<string, unknown> = {};
    if ('channel' in args) patch.channel = args.channel;
    if ('reward' in args) patch.reward = args.reward;
    if (args.enabled === false) patch.enabled = false;
    const r = await call('telegram_set', patch, epoch);
    return fail(r) ?? out(r);
  }
  return out({ ok: false, error: 'unknown_action' }, 400);
}
