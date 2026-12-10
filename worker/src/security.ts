/* ----------------------------------------------------------------------------
 * Anti-tamper helpers for the Worker (docs/security-anti-tamper.md)
 *  - security events → public.zp_srv_sec_log (service_role only; SQL decides the severity, flags, auto-lock)
 *  - lock answers of gated SQL RPCs (423 lock JSON / 503 network-style / 401 revoked) → Worker responses
 *  - Myket server-to-server purchase verification adapter (off | shadow | enforce, needs MYKET_ACCESS_TOKEN)
 * Pure helpers are exported for unit tests.
 * -------------------------------------------------------------------------- */

export const SEC_KINDS = new Set([
  'replayed_request', 'stale_request', 'bad_nonce', 'rate_limited', 'payload_tamper', 'purchase_rejected',
  'myket_api_rejected', 'myket_api_unverified', 'nonce_store_down', 'purchase_while_locked', 'check_invalid_receipt',
]);

export type SecRow = {
  kind: string;
  route: string;
  userId?: string | null;
  sessionId?: string | null;
  ip?: string | null;
  build?: string | null;
  device?: string | null;
  detail?: Record<string, unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Unverified claims of a Supabase JWT (sub, session_id) — only for logging / rate-limit keys. */
export function jwtClaims(jwt: string | null): { sub: string | null; sid: string | null } {
  if (!jwt) return { sub: null, sid: null };
  try {
    const p = JSON.parse(b64urlDecode(jwt.split('.')[1] ?? '')) as { sub?: unknown; session_id?: unknown };
    return {
      sub: typeof p.sub === 'string' && UUID.test(p.sub) ? p.sub : null,
      sid: typeof p.session_id === 'string' ? p.session_id.slice(0, 64) : null,
    };
  } catch {
    return { sub: null, sid: null };
  }
}

/** Builds a log row from a request (client IP is hashed in SQL with a private salt, never stored raw). */
export function secRow(req: Request, kind: string, route: string, jwt: string | null, detail?: Record<string, unknown>, userId?: string | null): SecRow | null {
  if (!SEC_KINDS.has(kind)) return null;
  const c = jwtClaims(jwt);
  const build = req.headers.get('X-ZP-Build');
  const device = req.headers.get('X-ZP-Device');
  return {
    kind,
    route: route.slice(0, 60),
    userId: userId ?? c.sub,
    sessionId: c.sid,
    ip: req.headers.get('cf-connecting-ip'),
    build: build && /^[0-9]{1,6}$/.test(build) ? build : null,
    device: device && /^[A-Za-z0-9_.:-]{6,128}$/.test(device) ? device : null,
    detail: detail ?? undefined,
  };
}

export async function postSecRows(supabaseUrl: string, secretKey: string | undefined, adminToken: string, rows: SecRow[]): Promise<void> {
  if (!secretKey || !adminToken || rows.length === 0) return;
  try {
    await fetch(`${supabaseUrl}/rest/v1/rpc/zp_srv_sec_log`, {
      method: 'POST',
      headers: { apikey: secretKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: adminToken, p_rows: rows.slice(0, 20) }),
    });
  } catch {
    /* logging never breaks a response */
  }
}

export type LockAnswer = { status: number; body: Record<string, unknown> };

/**
 * Maps the answer of a gated SQL RPC (called with the player's JWT) to the Worker answer.
 * 423 → lock JSON (future lock screen); 503 → the same "unavailable" the app shows for an outage;
 * 401 session_revoked → not_authenticated (the app asks to sign in again). null = not a security refusal.
 */
export async function lockAnswerFromRpc(res: Response): Promise<LockAnswer | null> {
  if (res.status !== 423 && res.status !== 503 && res.status !== 401 && res.status !== 429 && res.status !== 409) return null;
  let j: { code?: string; message?: string; details?: string | null } = {};
  try {
    j = (await res.clone().json()) as typeof j;
  } catch {
    /* empty */
  }
  if (res.status === 423 && j.message === 'account_locked') {
    let lock: unknown = null;
    try {
      lock = j.details ? JSON.parse(j.details) : null;
    } catch {
      lock = null;
    }
    return { status: 423, body: { ok: false, error: 'account_locked', lock } };
  }
  if (res.status === 401 && j.message === 'session_revoked') return { status: 401, body: { ok: false, error: 'not_authenticated' } };
  if (res.status === 429 && j.message === 'rate_limited') return { status: 429, body: { ok: false, error: 'rate_limited' } };
  if (res.status === 409 && j.message === 'rejected') return { status: 409, body: { ok: false, error: 'rejected', final: true } };
  if (res.status === 503) return { status: 503, body: { ok: false, error: 'unavailable' } };
  return null;
}

/* ---------------- Myket server API (https://myket.ir/docs/en/technical/services/purchase-validation/) ---------------- */

export type MyketApiMode = 'off' | 'shadow' | 'enforce';
export function myketApiMode(v: string | undefined, token: string | undefined): MyketApiMode {
  if (!token) return 'off';
  return v === 'enforce' || v === 'shadow' ? v : 'off';
}

export type MyketApiResult =
  | { state: 'purchased'; consumed: boolean; purchaseTime: number | null }
  | { state: 'not_purchased'; detail: string }
  | { state: 'auth_error'; detail: string }
  | { state: 'unknown'; detail: string };

/**
 * Myket error codes that definitively mean "this purchase token is not a real purchase of this sku".
 * Seen live: 400 {messageCode: "InvalidToken"} for a made-up purchase token with a valid access token.
 * Anything about the ACCESS token / auth is never the player's fault (handled as auth_error).
 */
const MYKET_DEFINITIVE_CODE = /^(invalid[-_]?(purchase[-_]?)?token(id)?|(purchase|token|order)[-_]?not[-_]?found|not[-_]?found|invalid[-_]?purchase|purchase[-_]?not[-_]?exist(s)?|token[-_]?not[-_]?exist(s)?)$/i;
const MYKET_AUTH_CODE = /access|auth|forbidden|permission|unauthori[sz]ed|credential/i;

/**
 * Pure interpretation of the verify API answer (unit-tested). Balanced:
 *  - not_purchased ONLY for a definitive answer (purchaseState != 0, or 400/404 with a token/purchase messageCode);
 *  - auth_error for 401/403 (our access token: never the player's fault);
 *  - unknown for everything else (5xx, 429, unexpected shape/codes, a 404 without a known code = URL moved).
 */
export function interpretMyketApi(status: number, body: unknown): MyketApiResult {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const code = typeof b.messageCode === 'string' ? b.messageCode.trim() : '';
  if (status === 200 && typeof b.purchaseState === 'number') {
    if (b.purchaseState === 0) {
      return { state: 'purchased', consumed: b.consumptionState === 1, purchaseTime: typeof b.purchaseTime === 'number' ? b.purchaseTime : null };
    }
    return { state: 'not_purchased', detail: `purchaseState_${b.purchaseState}` };
  }
  if (status === 401 || status === 403) return { state: 'auth_error', detail: `http_${status}_${code}`.slice(0, 60) };
  if ((status === 400 || status === 404) && code && !MYKET_AUTH_CODE.test(code) && MYKET_DEFINITIVE_CODE.test(code)) {
    return { state: 'not_purchased', detail: `http_${status}_${code}`.slice(0, 60) };
  }
  if ((status === 400 || status === 404) && code && MYKET_AUTH_CODE.test(code)) {
    return { state: 'auth_error', detail: `http_${status}_${code}`.slice(0, 60) };
  }
  return { state: 'unknown', detail: `http_${status}${code ? '_' + code : ''}`.slice(0, 60) };
}

export type MyketDecision = 'grant' | 'refuse';
/** Balanced enforce: refuse ONLY a definitive "not purchased" in enforce mode; every other outcome fails open. */
export function myketApiDecision(mode: MyketApiMode, r: MyketApiResult): MyketDecision {
  return mode === 'enforce' && r.state === 'not_purchased' ? 'refuse' : 'grant';
}

export async function verifyWithMyketApi(
  pkg: string, sku: string, purchaseToken: string, accessToken: string,
  fetcher: typeof fetch = fetch, timeoutMs = 5000
): Promise<MyketApiResult> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetcher(
      `https://developer.myket.ir/api/partners/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(sku)}/verify`,
      {
        method: 'POST',
        headers: { 'X-Access-Token': accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenId: purchaseToken }),
        signal: ctl.signal,
      }
    );
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return interpretMyketApi(res.status, body);
  } catch {
    return { state: 'unknown', detail: 'network' };
  } finally {
    clearTimeout(t);
  }
}
