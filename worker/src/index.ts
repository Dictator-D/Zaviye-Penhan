/**
 * «زاویه پنهان» — Unified Cloudflare Worker backend
 *
 *  1. AI proxy (Gemini) with automatic fallback chain:
 *       gemini-3.1-flash-lite  ->  gemini-2.5-flash  ->  gemini-flash-latest
 *  2. Online stage / season updates (Cloudflare KV, no Myket update needed)
 *  3. Mobile-number + password accounts & cloud save (Cloudflare D1, PBKDF2 hashes)
 *
 * Secrets (never in source):  GEMINI_API_KEY, TOKEN_SECRET, ADMIN_TOKEN
 * Bindings:                   DB (D1), CONTENT (KV), AI_LIMITER / AUTH_LIMITER (rate limit, optional)
 */
import { MYSTERY_CASES } from '../../src/data/cases';
import { SEASON_TWO_SAMPLE_CASES } from '../../src/data/seasonTwoCases';
import {
  cleanModelText,
  etagMatches,
  normaliseInterrogation,
  normaliseVerdict,
  validClientMsgId,
} from './text';
import { type AppVersionConfig, DEFAULT_APP_CONFIG, normaliseAppConfig } from '../../src/logic/forceUpdate';

interface RateLimiter {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  CONTENT: KVNamespace;
  GEMINI_API_KEY: string;
  TOKEN_SECRET: string;
  ADMIN_TOKEN: string;
  /** Public Supabase anon key (Worker secret, not in git) — used for notification RPCs. */
  SUPABASE_ANON_KEY?: string;
  /** New sb_publishable_... key; preferred over the legacy JWT anon key (docs/key-rotation.md). */
  SUPABASE_PUBLISHABLE_KEY?: string;
  AI_LIMITER?: RateLimiter;
  AUTH_LIMITER?: RateLimiter;
}

/**
 * Live-probed 2026-12-09: gemini-2.5-flash now answers HTTP 404 for this key (dead fallback),
 * gemini-flash-latest is often 503/slow. 3.1-flash-lite with thinkingLevel "low" answers in ~1.7s
 * instead of ~3-5s with default thinking. A 404/429/5xx moves to the next model instantly.
 */
const MODEL_CHAIN = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-flash-latest'] as const;
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
/** First model gets up to this long; later models share what is left of AI_DEADLINE_MS. */
const MODEL_TIMEOUT_MS = 6000;
/**
 * Whole-request budget for the fallback chain. The shipped client aborts after 9.0s
 * (interrogate) / 9.5s (verdict), so the Worker must answer (or fail fast with 502,
 * which makes the client use its offline judge) before that — never 3 x 8s = 24s.
 */
const AI_DEADLINE_MS = 8200;
/** Per-model thinking settings (lower latency for a one-word verdict). Filled after live probing. */
const MODEL_THINKING: Record<string, Record<string, unknown> | undefined> = {
  'gemini-3.1-flash-lite': { thinkingLevel: 'low' },
  'gemini-flash-lite-latest': { thinkingLevel: 'minimal' },
  'gemini-3-flash-preview': { thinkingLevel: 'minimal' },
};
const SUPABASE_URL = 'https://upfacxrhhpjevcreuwft.supabase.co';
const API_REVISION = '2026-12-09-s6';

const PBKDF2_ITERATIONS = 100_000; // Workers WebCrypto maximum
const TOKEN_TTL_SEC = 60 * 60 * 24 * 180; // 180 days
const MAX_SAVE_BYTES = 256 * 1024;
const CONTENT_KEY = 'content:manifest';
/** Force-update / update-available gate (docs/force-update.md). */
const APP_CONFIG_KEY = 'config:app';
const APP_CONFIG_CACHE_CONTROL = 'public, max-age=60';

type CaseLike = { id: number; title: string; narrative: string; hiddenTruth: string };
const BUILT_IN_CASES: CaseLike[] = [...MYSTERY_CASES, ...SEASON_TWO_SAMPLE_CASES];

/* ----------------------------------------------------------------------------
 * HTTP helpers + CORS (Capacitor Android serves from https://localhost)
 * -------------------------------------------------------------------------- */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, If-None-Match, X-Client-Msg-Id',
  'Access-Control-Expose-Headers': 'ETag, X-Request-Id, X-Idempotent-Replay',
  'Access-Control-Max-Age': '86400',
};

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS, ...extra },
  });
}

async function readJson<T>(req: Request, maxBytes = 64 * 1024): Promise<T | null> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > maxBytes) return null;
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}

async function allow(limiter: RateLimiter | undefined, key: string): Promise<boolean> {
  if (!limiter) return true;
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return true;
  }
}

/* ----------------------------------------------------------------------------
 * Crypto helpers
 * -------------------------------------------------------------------------- */
const enc = new TextEncoder();

function toB64Url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hashPassword(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

async function signToken(env: Env, phone: string, tokenVersion: number): Promise<string> {
  const payload = toB64Url(
    enc.encode(JSON.stringify({ p: phone, v: tokenVersion, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC }))
  );
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env.TOKEN_SECRET), enc.encode(payload));
  return `${payload}.${toB64Url(sig)}`;
}

async function verifyToken(env: Env, token: string): Promise<{ p: string; v: number } | null> {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const ok = await crypto.subtle.verify(
    'HMAC',
    await hmacKey(env.TOKEN_SECRET),
    fromB64Url(sig),
    enc.encode(payload)
  );
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64Url(payload))) as { p: string; v: number; exp: number };
    if (!data.p || data.exp < Math.floor(Date.now() / 1000)) return null;
    return { p: data.p, v: data.v ?? 0 };
  } catch {
    return null;
  }
}

/* ----------------------------------------------------------------------------
 * Validation (mirrors the client rules in src/services/cloudAccount.ts)
 * -------------------------------------------------------------------------- */
function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let out = '';
  for (const ch of raw) {
    const c = ch.charCodeAt(0);
    if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else if (ch >= '0' && ch <= '9') out += ch;
  }
  return /^09\d{9}$/.test(out) ? out : null;
}

function validPassword(p: unknown): p is string {
  return typeof p === 'string' && p.length >= 6 && p.length <= 128;
}

/* ----------------------------------------------------------------------------
 * Gemini proxy with automatic fallback chain
 * -------------------------------------------------------------------------- */
interface GeminiCallResult<T> {
  value: T;
  modelUsed: string;
}

/** Admin-only probe override (X-Admin-Token + X-Probe header): {"models":[...],"thinking":{...}} */
interface ProbeOverride {
  models?: string[];
  thinking?: Record<string, unknown> | null;
}

/** If the first model has not answered after this long, the next model is started in parallel. */
const HEDGE_AFTER_MS = 2800;

class ModelError extends Error {}

/** One model call (headers + body under one timer). Retries once without thinkingConfig on HTTP 400. */
async function callOneModel<T>(
  env: Env,
  model: string,
  body: Record<string, unknown>,
  accept: (text: string) => T | null,
  thinking: Record<string, unknown> | null | undefined,
  budgetMs: number,
  outer: AbortSignal
): Promise<T> {
  const startedAt = Date.now();
  let useThinking = thinking;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = budgetMs - (Date.now() - startedAt);
    if (remaining < 300) throw new ModelError(`${model}: deadline`);
    const controller = new AbortController();
    const onOuter = () => controller.abort();
    outer.addEventListener('abort', onOuter);
    const timer = setTimeout(() => controller.abort(), remaining);
    const genCfg = (body.generationConfig as Record<string, unknown> | undefined) ?? {};
    const requestBody = useThinking ? { ...body, generationConfig: { ...genCfg, thinkingConfig: useThinking } } : body;
    try {
      const res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      if (!res.ok) {
        // a 400 while a thinkingConfig was sent: this model may not support it -> retry without
        if (res.status === 400 && useThinking && attempt === 0) {
          useThinking = null;
          continue;
        }
        // 404 (model gone), 429 (quota), 5xx (overloaded) -> next model
        throw new ModelError(`${model}: HTTP ${res.status}`);
      }
      // the body read is covered by the same timer (a stalled body must not hang the reply)
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('')
        .trim();
      if (!text) throw new ModelError(`${model}: empty response`);
      const value = accept(text);
      if (value === null) throw new ModelError(`${model}: unusable response`);
      return value;
    } catch (err) {
      if (err instanceof ModelError) throw err;
      throw new ModelError(`${model}: ${err instanceof Error ? err.message : 'network error'}`);
    } finally {
      clearTimeout(timer);
      outer.removeEventListener('abort', onOuter);
    }
  }
  throw new ModelError(`${model}: failed`);
}

/**
 * Calls the model chain until one returns a usable answer (validated by `accept`).
 *  - unparseable / off-schema output moves to the next model (never a silent default verdict)
 *  - a failing model hands over to the next one immediately
 *  - hedging: if the first model is still silent after HEDGE_AFTER_MS, the next model starts in
 *    parallel and the first usable answer wins (the loser is aborted). This cuts the tail
 *    latency when Google's primary model is overloaded (observed 2026-12-09: 3-6 s, 503s).
 *  - the whole chain respects AI_DEADLINE_MS (the shipped client aborts at 9 s)
 */
async function callGeminiWithFallback<T>(
  env: Env,
  body: Record<string, unknown>,
  accept: (text: string) => T | null,
  probe?: ProbeOverride | null
): Promise<GeminiCallResult<T>> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_KEY_UNCONFIGURED');
  const startedAt = Date.now();
  const chain: readonly string[] = probe?.models?.length ? probe.models : MODEL_CHAIN;
  const all = new AbortController();

  return new Promise<GeminiCallResult<T>>((resolve, reject) => {
    let next = 0;
    let active = 0;
    let done = false;
    let lastError = 'AI_ERROR';
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      all.abort();
      fn();
    };

    const launch = () => {
      if (done) return;
      const remaining = AI_DEADLINE_MS - (Date.now() - startedAt);
      if (next >= chain.length || remaining < 700) {
        if (active === 0) finish(() => reject(new Error(lastError)));
        return;
      }
      const index = next++;
      const model = chain[index];
      const thinking = probe && 'thinking' in probe ? probe.thinking : MODEL_THINKING[model];
      const budget = index === 0 ? Math.min(MODEL_TIMEOUT_MS, remaining) : remaining;
      active++;
      callOneModel(env, model, body, accept, thinking, budget, all.signal).then(
        (value) => finish(() => resolve({ value, modelUsed: model })),
        (err) => {
          active--;
          lastError = err instanceof Error ? err.message : String(err);
          launch();
        }
      );
      if (index === 0 && chain.length > 1) {
        hedgeTimer = setTimeout(() => {
          if (!done && active > 0 && next === 1) launch();
        }, HEDGE_AFTER_MS);
      }
    };

    launch();
  });
}

let parsedStagesMemo: { etag: string; stages: CaseLike[] } | null = null;

async function resolveCase(env: Env, caseId: unknown, caseContext: unknown): Promise<CaseLike | null> {
  const id = Number(caseId);
  if (!Number.isInteger(id)) return null;
  const builtIn = BUILT_IN_CASES.find((c) => c.id === id);
  if (builtIn) return builtIn;

  // Stages published online through the KV content manifest (parsed once per manifest change)
  try {
    const m = await loadManifest(env);
    if (!parsedStagesMemo || parsedStagesMemo.etag !== m.etag) {
      const manifest = JSON.parse(m.raw) as { stages?: CaseLike[] } | null;
      parsedStagesMemo = { etag: m.etag, stages: Array.isArray(manifest?.stages) ? manifest!.stages : [] };
    }
    const remote = parsedStagesMemo.stages.find((s) => s && s.id === id);
    if (remote && typeof remote.hiddenTruth === 'string') return remote;
  } catch {
    // ignore
  }

  const ctx = caseContext as Partial<CaseLike> | undefined;
  if (
    ctx &&
    typeof ctx.title === 'string' &&
    typeof ctx.narrative === 'string' &&
    typeof ctx.hiddenTruth === 'string'
  ) {
    return {
      id,
      title: ctx.title.slice(0, 120),
      narrative: ctx.narrative.slice(0, 900),
      hiddenTruth: ctx.hiddenTruth.slice(0, 600),
    };
  }
  return null;
}

const INTERROGATE_SYSTEM = `تو بازپرس ارشد یک بازی کارآگاهی تفکر جانبی به زبان فارسی به نام «زاویه پنهان» هستی.
قوانین حیاتی:
1. بازیکن یک سؤال بله/خیر برای کشف حقیقت پنهان پرونده می‌پرسد.
2. بر اساس «داستان پرونده» و «حقیقت پنهان»، فقط یکی از چهار برچسب دقیق را انتخاب کن:
   - "yes": پاسخ سؤال بازیکن بله است.
   - "no": پاسخ سؤال بازیکن خیر است.
   - "close": بازیکن به نکته مهمی نزدیک شده ولی سؤال دقیقاً بله یا خیر قطعی نیست یا بخشی از آن درست است.
   - "irrelevant": سؤال به حل معما ربطی ندارد.
3. در فیلد "hint" فقط یک جمله کوتاه و اتمسفریک کارآگاهی به فارسی (حداکثر ۱۲ کلمه) بنویس که هرگز حقیقت پنهان را لو ندهد.
4. هرگز از ایموجی استفاده نکن.`;

const VERDICT_SYSTEM = `تو داور معنایی بازی کارآگاهی فارسی «زاویه پنهان» هستی.
پاسخ نهایی بازیکن را از نظر معنایی با «حقیقت پنهان» مقایسه کن.
قوانین حیاتی:
1. تطابق دقیق واژگان لازم نیست؛ اگر بازیکن اصل و هسته مرکزی حقیقت پنهان را درک و بیان کرده باشد، solved را true بگذار.
2. اگر نزدیک است ولی هسته اصلی را نگفته، solved را false و warmth را "hot" یا "warm" بگذار و یک راهنمایی کوتاه بدون لو دادن جواب بنویس.
3. اگر دور است، solved را false و warmth را "cold" بگذار و بدون لو دادن حقیقت او را به پرسش بیشتر هدایت کن.
4. زبان خروجی کاملاً فارسی و بدون هیچ‌گونه ایموجی باشد.`;

async function handleAiTest(env: Env): Promise<Response> {
  try {
    const { value, modelUsed } = await callGeminiWithFallback(
      env,
      { contents: [{ role: 'user', parts: [{ text: 'فقط کلمه «آماده» را به فارسی برگردان.' }] }] },
      (text) => cleanModelText(text, 40) || null
    );
    return json({ ok: true, modelUsed, reply: value || 'آماده' }, 200, { 'Cache-Control': 'no-store' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    if (msg === 'GEMINI_KEY_UNCONFIGURED') {
      return json({ ok: false, error: 'کلید سرور Gemini هنوز تنظیم نشده است.' }, 503);
    }
    return json({ ok: false, error: 'اتصال به سرور هوش مصنوعی برقرار نشد.' }, 502);
  }
}

/* ----------------------------------------------------------------------------
 * Chat message envelope + idempotency
 *
 * Every AI reply carries (in addition to the fields the shipped v1.2.0 client reads:
 * verdict/hint/source/modelUsed or solved/warmth/feedback/source/modelUsed):
 *   id          server message id (uuid)
 *   clientMsgId echo of the client's id (newer clients send one per question)
 *   serverTime  ms epoch when the reply was produced (display ordering / timing)
 *   latencyMs   server-side processing time
 * When a client retries with the same clientMsgId (weak network), the stored reply is
 * replayed instead of asking the model again, so a retry never yields a different answer
 * and never counts twice.
 * -------------------------------------------------------------------------- */
function readProbe(req: Request, env: Env): ProbeOverride | null {
  const raw = req.headers.get('X-Probe');
  if (!raw || !isAdmin(req, env)) return null;
  try {
    return JSON.parse(raw) as ProbeOverride;
  } catch {
    return null;
  }
}

const IDEMPOTENCY_TTL_MS = 30 * 60 * 1000;

async function readReplay(env: Env, key: string): Promise<Record<string, unknown> | null> {
  try {
    const row = await env.DB.prepare('SELECT body, created_at FROM ai_replies WHERE k = ?')
      .bind(key)
      .first<{ body: string; created_at: number }>();
    if (!row || Date.now() - row.created_at > IDEMPOTENCY_TTL_MS) return null;
    return JSON.parse(row.body) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function storeReplay(env: Env, ctx: ExecutionContext, key: string, body: Record<string, unknown>): void {
  const now = Date.now();
  ctx.waitUntil(
    (async () => {
      try {
        await env.DB.prepare('INSERT OR IGNORE INTO ai_replies (k, body, created_at) VALUES (?, ?, ?)')
          .bind(key, JSON.stringify(body), now)
          .run();
        if (Math.random() < 0.02) {
          await env.DB.prepare('DELETE FROM ai_replies WHERE created_at < ?').bind(now - IDEMPOTENCY_TTL_MS).run();
        }
      } catch {
        // idempotency is best-effort
      }
    })()
  );
}

function aiReply(body: Record<string, unknown>, status = 200, replay = false): Response {
  return json(body, status, {
    'Cache-Control': 'no-store',
    'X-Request-Id': String(body.id ?? ''),
    ...(replay ? { 'X-Idempotent-Replay': '1' } : {}),
  });
}

async function handleInterrogate(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const startedAt = Date.now();
  const body = await readJson<{ caseId?: unknown; question?: unknown; caseContext?: unknown; clientMsgId?: unknown }>(req);
  const question = typeof body?.question === 'string' ? body.question.replace(/\s+/g, ' ').trim() : '';
  if (!body || !question || question.length > 350) return json({ error: 'درخواست نامعتبر است.' }, 400);
  const clientMsgId = validClientMsgId(body.clientMsgId ?? req.headers.get('X-Client-Msg-Id'));
  const idemKey = clientMsgId ? `q:${String(body.caseId)}:${clientMsgId}` : null;
  if (idemKey) {
    const replay = await readReplay(env, idemKey);
    if (replay) return aiReply(replay, 200, true);
  }
  const caseItem = await resolveCase(env, body.caseId, body.caseContext);
  if (!caseItem) return json({ error: 'پرونده مورد نظر یافت نشد.' }, 404);

  const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان (فقط برای قضاوت تو - هرگز لو نده): ${caseItem.hiddenTruth}
سؤال بازیکن: ${question}`;

  try {
    const { value, modelUsed } = await callGeminiWithFallback(
      env,
      {
        systemInstruction: { parts: [{ text: INTERROGATE_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              verdict: { type: 'STRING', enum: ['yes', 'no', 'close', 'irrelevant'] },
              hint: { type: 'STRING' },
            },
            required: ['verdict', 'hint'],
          },
        },
      },
      normaliseInterrogation,
      readProbe(req, env)
    );
    const now = Date.now();
    const reply: Record<string, unknown> = {
      verdict: value.verdict,
      hint: value.hint,
      source: 'gemini',
      modelUsed,
      id: crypto.randomUUID(),
      clientMsgId,
      serverTime: now,
      latencyMs: now - startedAt,
    };
    if (idemKey) storeReplay(env, ctx, idemKey, reply);
    return aiReply(reply);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    return json(
      {
        error: msg === 'GEMINI_KEY_UNCONFIGURED' ? msg : 'AI_UNAVAILABLE',
        clientMsgId,
        serverTime: Date.now(),
        ...(isAdmin(req, env) ? { detail: msg } : {}),
      },
      msg === 'GEMINI_KEY_UNCONFIGURED' ? 503 : 502,
      { 'Cache-Control': 'no-store' }
    );
  }
}

async function handleVerdict(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const startedAt = Date.now();
  const body = await readJson<{ caseId?: unknown; answer?: unknown; caseContext?: unknown; clientMsgId?: unknown }>(req);
  const answer = typeof body?.answer === 'string' ? body.answer.trim() : '';
  if (!body || !answer || answer.length > 600) return json({ error: 'پاسخ نامعتبر است.' }, 400);
  const clientMsgId = validClientMsgId(body.clientMsgId ?? req.headers.get('X-Client-Msg-Id'));
  const idemKey = clientMsgId ? `v:${String(body.caseId)}:${clientMsgId}` : null;
  if (idemKey) {
    const replay = await readReplay(env, idemKey);
    if (replay) return aiReply(replay, 200, true);
  }
  const caseItem = await resolveCase(env, body.caseId, body.caseContext);
  if (!caseItem) return json({ error: 'پرونده مورد نظر یافت نشد.' }, 404);

  const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان اصلی: ${caseItem.hiddenTruth}
پاسخ نهایی بازیکن: ${answer}`;

  try {
    const { value, modelUsed } = await callGeminiWithFallback(
      env,
      {
        systemInstruction: { parts: [{ text: VERDICT_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              solved: { type: 'BOOLEAN' },
              warmth: { type: 'STRING', enum: ['solved', 'hot', 'warm', 'cold'] },
              feedback: { type: 'STRING' },
            },
            required: ['solved', 'warmth', 'feedback'],
          },
        },
      },
      normaliseVerdict,
      readProbe(req, env)
    );
    const now = Date.now();
    const reply: Record<string, unknown> = {
      solved: value.solved,
      warmth: value.warmth,
      feedback:
        value.feedback ||
        (value.solved
          ? `آفرین کارآگاه! حقیقت پنهان: ${caseItem.hiddenTruth}`
          : 'هنوز به هسته اصلی ماجرا نرسیده‌ای؛ زاویه دیگری را امتحان کن.'),
      source: 'gemini',
      modelUsed,
      id: crypto.randomUUID(),
      clientMsgId,
      serverTime: now,
      latencyMs: now - startedAt,
    };
    if (idemKey) storeReplay(env, ctx, idemKey, reply);
    return aiReply(reply);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    return json(
      {
        error: msg === 'GEMINI_KEY_UNCONFIGURED' ? msg : 'AI_UNAVAILABLE',
        clientMsgId,
        serverTime: Date.now(),
        ...(isAdmin(req, env) ? { detail: msg } : {}),
      },
      msg === 'GEMINI_KEY_UNCONFIGURED' ? 503 : 502,
      { 'Cache-Control': 'no-store' }
    );
  }
}

/* ----------------------------------------------------------------------------
 * Online content updates (KV)
 * -------------------------------------------------------------------------- */
const EMPTY_MANIFEST = { version: 1, stages: [] as unknown[] };
/**
 * Manifest caching: the WebView HTTP cache keeps it for 5 minutes (unchanged from v1.2.0),
 * then revalidates with If-None-Match and gets a body-less 304 while nothing changed.
 * KV reads are edge-cached for 60s (a publish is visible everywhere within ~1 minute).
 */
const MANIFEST_CACHE_CONTROL = 'public, max-age=300';
const KV_CACHE_TTL = 60;

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let manifestMemo: { raw: string; etag: string; version: number } | null = null;

async function loadManifest(env: Env): Promise<{ raw: string; etag: string; version: number }> {
  const raw = (await env.CONTENT.get(CONTENT_KEY, { cacheTtl: KV_CACHE_TTL })) ?? JSON.stringify(EMPTY_MANIFEST);
  if (manifestMemo && manifestMemo.raw === raw) return manifestMemo;
  let version = 1;
  try {
    version = Number((JSON.parse(raw) as { version?: number }).version) || 1;
  } catch {
    // keep 1
  }
  const etag = `"v${version}-${(await sha256Hex(raw)).slice(0, 20)}"`;
  manifestMemo = { raw, etag, version };
  return manifestMemo;
}

function notModified(etag: string, cacheControl: string): Response {
  return new Response(null, {
    status: 304,
    headers: { ETag: etag, 'Cache-Control': cacheControl, ...CORS_HEADERS },
  });
}

async function handleContentGet(req: Request, env: Env): Promise<Response> {
  const m = await loadManifest(env);
  if (etagMatches(req.headers.get('If-None-Match'), m.etag)) return notModified(m.etag, MANIFEST_CACHE_CONTROL);
  return new Response(m.raw, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': MANIFEST_CACHE_CONTROL,
      ETag: m.etag,
      ...CORS_HEADERS,
    },
  });
}

async function handleContentVersion(req: Request, env: Env): Promise<Response> {
  const m = await loadManifest(env);
  let announcementLabel: string | null = null;
  let stageCount = 0;
  try {
    const parsed = JSON.parse(m.raw) as { announcementLabel?: string; stages?: unknown[] };
    announcementLabel = parsed.announcementLabel ?? null;
    stageCount = Array.isArray(parsed.stages) ? parsed.stages.length : 0;
  } catch {
    // ignore
  }
  const etag = `"ver-${m.etag.slice(1, -1)}"`;
  if (etagMatches(req.headers.get('If-None-Match'), etag)) return notModified(etag, 'public, max-age=300');
  return json({ version: m.version, announcementLabel, etag: m.etag, stageCount }, 200, {
    'Cache-Control': 'public, max-age=300',
    ETag: etag,
  });
}

function isAdmin(req: Request, env: Env): boolean {
  const provided = req.headers.get('X-Admin-Token') ?? '';
  if (!env.ADMIN_TOKEN || !provided) return false;
  return timingSafeEqual(enc.encode(provided), enc.encode(env.ADMIN_TOKEN));
}

function validStage(s: unknown): boolean {
  if (!s || typeof s !== 'object') return false;
  const c = s as Record<string, unknown>;
  return (
    typeof c.id === 'number' &&
    typeof c.title === 'string' &&
    typeof c.narrative === 'string' &&
    typeof c.hiddenTruth === 'string' &&
    Array.isArray(c.clues) &&
    c.clues.length === 5
  );
}

async function handleContentPut(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!isAdmin(req, env)) return json({ error: 'unauthorized' }, 401);
  const url = new URL(req.url);
  const body = await readJson<{ version?: number; stages?: unknown[]; announcementLabel?: string; seasonTwoTitle?: string }>(
    req,
    2 * 1024 * 1024
  );
  if (!body || typeof body.version !== 'number' || !Array.isArray(body.stages)) {
    return json({ error: 'manifest must include numeric version and stages[]' }, 400);
  }
  const bad = body.stages.findIndex((s) => !validStage(s));
  if (bad !== -1) return json({ error: `stage #${bad} is invalid (needs id,title,narrative,hiddenTruth,5 clues)` }, 400);
  const current = (await env.CONTENT.get(CONTENT_KEY, 'json')) as { version?: number; stages?: { id?: number }[] } | null;
  if (current?.version && body.version <= current.version) {
    return json({ error: `version must be greater than current (${current.version})` }, 409);
  }
  await env.CONTENT.put(CONTENT_KEY, JSON.stringify(body));
  manifestMemo = null;

  // Automatic broadcast notification for the new content version (?notify=0 to skip).
  let notification: unknown = 'skipped';
  if (url.searchParams.get('notify') !== '0') {
    const previousIds = new Set((current?.stages ?? []).map((st) => st?.id));
    const added = body.stages.filter((st) => !previousIds.has((st as { id: number }).id)).length;
    const label = (body.announcementLabel || body.seasonTwoTitle || '').trim();
    const title = added > 0 ? 'پرونده‌های تازه رسید' : 'به‌روزرسانی پرونده‌ها';
    const text =
      added > 0
        ? `${toFaDigits(added)} پرونده تازه${label ? ` در «${label}»` : ''} آماده بازجویی است.`
        : `پرونده‌ها${label ? ` در «${label}»` : ''} به‌روزرسانی شد.`;
    notification = await adminNotify(env, {
      title,
      body: text,
      kind: 'case',
      payload: { version: body.version, added, stageIds: body.stages.map((st) => (st as { id: number }).id) },
      refKey: `manifest:${body.version}`,
    });
  }
  return json({ ok: true, version: body.version, stages: body.stages.length, notification });
}

/* ----------------------------------------------------------------------------
 * App version gate (force update / update available), docs/force-update.md
 * -------------------------------------------------------------------------- */
let appConfigMemo: { raw: string; body: string; etag: string; config: AppVersionConfig } | null = null;

async function loadAppConfig(env: Env): Promise<{ body: string; etag: string; config: AppVersionConfig }> {
  const raw = (await env.CONTENT.get(APP_CONFIG_KEY, { cacheTtl: KV_CACHE_TTL })) ?? '';
  if (appConfigMemo && appConfigMemo.raw === raw) return appConfigMemo;
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const config = normaliseAppConfig(parsed ?? DEFAULT_APP_CONFIG);
  const body = JSON.stringify(config);
  const etag = `"app-${config.minVersionCode}-${config.latestVersionCode}-${(await sha256Hex(body)).slice(0, 16)}"`;
  appConfigMemo = { raw, body, etag, config };
  return appConfigMemo;
}

async function handleAppConfigGet(req: Request, env: Env): Promise<Response> {
  const c = await loadAppConfig(env);
  if (etagMatches(req.headers.get('If-None-Match'), c.etag)) return notModified(c.etag, APP_CONFIG_CACHE_CONTROL);
  return new Response(c.body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': APP_CONFIG_CACHE_CONTROL,
      ETag: c.etag,
      ...CORS_HEADERS,
    },
  });
}

/** Partial update: fields not in the body keep their current value. */
async function handleAppConfigPut(req: Request, env: Env): Promise<Response> {
  if (!isAdmin(req, env)) return json({ error: 'unauthorized' }, 401);
  const body = await readJson<Record<string, unknown>>(req, 32 * 1024);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'JSON object expected' }, 400);
  for (const k of ['minVersionCode', 'latestVersionCode']) {
    if (k in body && !(typeof body[k] === 'number' && Number.isInteger(body[k]) && (body[k] as number) >= 0)) {
      return json({ error: `${k} must be a non-negative integer` }, 400);
    }
  }
  if ('changelog' in body && !Array.isArray(body.changelog)) return json({ error: 'changelog must be an array of strings' }, 400);
  const current = (await loadAppConfig(env)).config;
  const next = normaliseAppConfig(body, current);
  if (
    typeof body.latestVersionCode === 'number' &&
    typeof body.minVersionCode === 'number' &&
    body.latestVersionCode < body.minVersionCode
  ) {
    return json({ error: 'latestVersionCode must be >= minVersionCode' }, 400);
  }
  next.updatedAt = new Date().toISOString();
  await env.CONTENT.put(APP_CONFIG_KEY, JSON.stringify(next));
  appConfigMemo = null;
  return json({ ok: true, config: next });
}

/* ----------------------------------------------------------------------------
 * Notification inbox (Supabase table public.notifications, see docs/notifications.md)
 * -------------------------------------------------------------------------- */
function toFaDigits(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

function supabaseKey(env: Env): string {
  return (env.SUPABASE_PUBLISHABLE_KEY || '').trim() || (env.SUPABASE_ANON_KEY || '').trim();
}

async function supabaseRpc(env: Env, fn: string, args: Record<string, unknown>, timeoutMs = 6000): Promise<Response> {
  const key = supabaseKey(env);
  if (!key) throw new Error('SUPABASE_UNCONFIGURED');
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  // Publishable keys are not JWTs: send them only as `apikey` (the gateway maps them to the anon role).
  // The legacy anon key is a JWT and is also sent as the bearer token.
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(args),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

interface NotifyInput {
  title: string;
  body?: string;
  kind?: string;
  userId?: string | null;
  payload?: Record<string, unknown>;
  refKey?: string | null;
  startsAt?: string | null;
  expiresAt?: string | null;
}

async function adminNotify(env: Env, n: NotifyInput): Promise<unknown> {
  try {
    const res = await supabaseRpc(env, 'zp_admin_notify', {
      p_token: env.ADMIN_TOKEN,
      p_title: n.title,
      p_body: n.body ?? '',
      p_kind: n.kind ?? 'system',
      p_user_id: n.userId ?? null,
      p_payload: n.payload ?? {},
      p_ref_key: n.refKey ?? null,
      p_starts_at: n.startsAt ?? null,
      p_expires_at: n.expiresAt ?? null,
    });
    const data = (await res.json().catch(() => null)) as unknown;
    return res.ok ? data : { ok: false, status: res.status, error: data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'notify_failed' };
  }
}

const NOTIFICATION_KINDS = new Set(['coin', 'case', 'system', 'event', 'message']);

async function handleAdminNotify(req: Request, env: Env): Promise<Response> {
  if (!isAdmin(req, env)) return json({ error: 'unauthorized' }, 401);
  const b = await readJson<Record<string, unknown>>(req);
  const title = typeof b?.title === 'string' ? b.title.trim() : '';
  if (!b || !title || title.length > 120) return json({ error: 'title (1..120 chars) is required' }, 400);
  const kind = typeof b.kind === 'string' ? b.kind : 'system';
  if (!NOTIFICATION_KINDS.has(kind)) return json({ error: `kind must be one of ${[...NOTIFICATION_KINDS].join(', ')}` }, 400);
  const userId = typeof b.userId === 'string' && /^[0-9a-f-]{36}$/i.test(b.userId) ? b.userId : null;
  if (b.userId != null && !userId) return json({ error: 'userId must be a uuid or omitted (broadcast)' }, 400);
  const result = await adminNotify(env, {
    title,
    body: typeof b.body === 'string' ? b.body : '',
    kind,
    userId,
    payload: b.payload && typeof b.payload === 'object' ? (b.payload as Record<string, unknown>) : {},
    refKey: typeof b.refKey === 'string' ? b.refKey : null,
    startsAt: typeof b.startsAt === 'string' ? b.startsAt : null,
    expiresAt: typeof b.expiresAt === 'string' ? b.expiresAt : null,
  });
  const ok = Boolean(result && typeof result === 'object' && (result as { ok?: boolean }).ok);
  return json(result ?? { ok: false }, ok ? 200 : 502);
}

/**
 * Broadcast-only feed for signed-out players: GET /api/notifications/broadcast?since=&since_id=
 * Same JSON shape as the zp_notifications_sync RPC. ETag/304 + a short in-isolate memo so
 * many signed-out clients do not each hit the database.
 */
const broadcastMemo = new Map<string, { at: number; body: string; etag: string }>();
const BROADCAST_MEMO_MS = 30_000;

async function handleBroadcast(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const since = url.searchParams.get('since');
  const sinceId = Number(url.searchParams.get('since_id') ?? '0');
  if (since && Number.isNaN(Date.parse(since))) return json({ error: 'bad since' }, 400);
  const key = `${since ?? ''}|${Number.isFinite(sinceId) ? sinceId : 0}`;
  const cacheControl = 'public, max-age=60';
  let hit = broadcastMemo.get(key);
  if (!hit || Date.now() - hit.at > BROADCAST_MEMO_MS) {
    let res: Response;
    try {
      res = await supabaseRpc(env, 'zp_notifications_sync', {
        p_since: since || null,
        p_since_id: Number.isFinite(sinceId) ? sinceId : 0,
        p_limit: 50,
      });
    } catch {
      return json({ error: 'notifications_unavailable' }, 503, { 'Cache-Control': 'no-store' });
    }
    if (!res.ok) return json({ error: 'notifications_unavailable' }, 503, { 'Cache-Control': 'no-store' });
    const data = (await res.json()) as Record<string, unknown>;
    // stable body for ETag: drop the per-request server_time
    const stable = JSON.stringify({ ...data, server_time: undefined });
    const etag = `"nb-${(await sha256Hex(stable)).slice(0, 20)}"`;
    hit = { at: Date.now(), body: JSON.stringify(data), etag };
    if (broadcastMemo.size > 200) broadcastMemo.clear();
    broadcastMemo.set(key, hit);
  }
  if (etagMatches(req.headers.get('If-None-Match'), hit.etag)) return notModified(hit.etag, cacheControl);
  return new Response(hit.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl, ETag: hit.etag, ...CORS_HEADERS },
  });
}

/* ----------------------------------------------------------------------------
 * Accounts & cloud save (D1)
 * -------------------------------------------------------------------------- */
interface UserRow {
  phone: string;
  pass_hash: string;
  salt: string;
  iterations: number;
  token_version: number;
  save_data: string | null;
  failed_attempts: number;
  locked_until: number;
}

async function handleRegister(req: Request, env: Env): Promise<Response> {
  if (!(await allow(env.AUTH_LIMITER, `reg:${clientIp(req)}`))) {
    return json({ error: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کن.' }, 429);
  }
  const body = await readJson<{ phone?: unknown; password?: unknown; saveData?: unknown }>(req, MAX_SAVE_BYTES);
  const phone = normalizePhone(body?.phone);
  if (!phone) return json({ error: 'شماره موبایل باید ۱۱ رقم باشد و با ۰۹ شروع شود.' }, 400);
  if (!validPassword(body?.password)) return json({ error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.' }, 400);

  const exists = await env.DB.prepare('SELECT phone FROM users WHERE phone = ?').bind(phone).first();
  if (exists) {
    return json({ error: 'این شماره موبایل قبلاً ثبت شده است؛ از تب «ورود به حساب» وارد شو.' }, 409);
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(body!.password as string, salt, PBKDF2_ITERATIONS);
  const saveJson = body?.saveData ? JSON.stringify(body.saveData) : null;
  if (saveJson && saveJson.length > MAX_SAVE_BYTES) return json({ error: 'حجم داده ذخیره زیاد است.' }, 413);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO users (phone, pass_hash, salt, iterations, token_version, save_data, created_at, updated_at, failed_attempts, locked_until)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, 0, 0)`
  )
    .bind(phone, toB64Url(hash), toB64Url(salt), PBKDF2_ITERATIONS, saveJson, now, now)
    .run();

  const token = await signToken(env, phone, 0);
  return json({ token, saveData: body?.saveData ?? null });
}

async function handleLogin(req: Request, env: Env): Promise<Response> {
  if (!(await allow(env.AUTH_LIMITER, `login:${clientIp(req)}`))) {
    return json({ error: 'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کن.' }, 429);
  }
  const body = await readJson<{ phone?: unknown; password?: unknown }>(req);
  const phone = normalizePhone(body?.phone);
  if (!phone || !validPassword(body?.password)) {
    return json({ error: 'شماره موبایل یا رمز عبور اشتباه است.' }, 401);
  }
  const user = await env.DB.prepare('SELECT * FROM users WHERE phone = ?').bind(phone).first<UserRow>();
  if (!user) {
    return json({ error: 'حسابی با این شماره موبایل پیدا نشد؛ ابتدا از تب «ساخت حساب جدید» ثبت‌نام کن.' }, 404);
  }
  const now = Date.now();
  if (user.locked_until > now) {
    return json({ error: 'به دلیل تلاش‌های ناموفق زیاد، ورود موقتاً قفل شده است؛ چند دقیقه بعد امتحان کن.' }, 429);
  }
  const candidate = await hashPassword(body!.password as string, fromB64Url(user.salt), user.iterations);
  if (!timingSafeEqual(candidate, fromB64Url(user.pass_hash))) {
    const attempts = user.failed_attempts + 1;
    const lockedUntil = attempts >= 8 ? now + 15 * 60 * 1000 : 0;
    await env.DB.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE phone = ?')
      .bind(attempts >= 8 ? 0 : attempts, lockedUntil, phone)
      .run();
    return json({ error: 'رمز عبور وارد شده صحیح نیست.' }, 401);
  }
  await env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE phone = ?').bind(phone).run();
  const token = await signToken(env, phone, user.token_version);
  let saveData: unknown = null;
  try {
    saveData = user.save_data ? JSON.parse(user.save_data) : null;
  } catch {
    saveData = null;
  }
  return json({ token, saveData });
}

async function authedUser(req: Request, env: Env): Promise<UserRow | null> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return null;
  const claims = await verifyToken(env, token);
  if (!claims) return null;
  const user = await env.DB.prepare('SELECT * FROM users WHERE phone = ?').bind(claims.p).first<UserRow>();
  if (!user || user.token_version !== claims.v) return null;
  return user;
}

async function handleSync(req: Request, env: Env): Promise<Response> {
  const user = await authedUser(req, env);
  if (!user) return json({ error: 'نشست منقضی شده است؛ دوباره وارد حساب شو.' }, 401);
  const body = await readJson<{ saveData?: unknown }>(req, MAX_SAVE_BYTES);
  if (!body || !body.saveData || typeof body.saveData !== 'object') return json({ error: 'داده نامعتبر است.' }, 400);
  const saveJson = JSON.stringify(body.saveData);
  if (saveJson.length > MAX_SAVE_BYTES) return json({ error: 'حجم داده ذخیره زیاد است.' }, 413);
  const now = Date.now();
  await env.DB.prepare('UPDATE users SET save_data = ?, updated_at = ? WHERE phone = ?').bind(saveJson, now, user.phone).run();
  return json({ ok: true, syncedAt: now });
}

async function handleCloudGet(req: Request, env: Env): Promise<Response> {
  const user = await authedUser(req, env);
  if (!user) return json({ error: 'unauthorized' }, 401);
  let saveData: unknown = null;
  try {
    saveData = user.save_data ? JSON.parse(user.save_data) : null;
  } catch {
    saveData = null;
  }
  return json({ saveData });
}

/* ----------------------------------------------------------------------------
 * Router
 * -------------------------------------------------------------------------- */
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const { pathname } = new URL(req.url);

    try {
      if (pathname === '/' || pathname === '/health') {
        return json(
          {
            ok: true,
            service: 'zaviye-penhan-api',
            revision: API_REVISION,
            models: MODEL_CHAIN,
            gemini: Boolean(env.GEMINI_API_KEY),
            notifications: Boolean(supabaseKey(env)),
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (pathname.startsWith('/api/ai/')) {
        if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
        if (!(await allow(env.AI_LIMITER, `ai:${clientIp(req)}`))) {
          return json({ error: 'RATE_LIMITED' }, 429);
        }
        if (pathname === '/api/ai/test') return handleAiTest(env);
        if (pathname === '/api/ai/interrogate') return handleInterrogate(req, env, ctx);
        if (pathname === '/api/ai/verdict') return handleVerdict(req, env, ctx);
      }

      if (pathname === '/api/content/manifest' && req.method === 'GET') return handleContentGet(req, env);
      if (pathname === '/api/content/version' && req.method === 'GET') return handleContentVersion(req, env);
      if (pathname === '/api/content/manifest' && req.method === 'PUT') return handleContentPut(req, env, ctx);

      if (pathname === '/api/app/config' && req.method === 'GET') return handleAppConfigGet(req, env);
      if (pathname === '/api/app/config' && req.method === 'PUT') return handleAppConfigPut(req, env);

      if (pathname === '/api/notifications/broadcast' && req.method === 'GET') return handleBroadcast(req, env);
      if (pathname === '/api/admin/notify' && req.method === 'POST') return handleAdminNotify(req, env);

      if (pathname === '/api/auth/register' && req.method === 'POST') return handleRegister(req, env);
      if (pathname === '/api/auth/login' && req.method === 'POST') return handleLogin(req, env);
      if (pathname === '/api/cloud/sync' && req.method === 'POST') return handleSync(req, env);
      if (pathname === '/api/cloud/save' && req.method === 'GET') return handleCloudGet(req, env);

      return json({ error: 'not found' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'internal error' }, 500);
    }
  },
};
