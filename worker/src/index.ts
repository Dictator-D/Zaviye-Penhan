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

interface RateLimiter {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  CONTENT: KVNamespace;
  GEMINI_API_KEY: string;
  TOKEN_SECRET: string;
  ADMIN_TOKEN: string;
  AI_LIMITER?: RateLimiter;
  AUTH_LIMITER?: RateLimiter;
}

const MODEL_CHAIN = ['gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'] as const;
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODEL_TIMEOUT_MS = 8000;

const PBKDF2_ITERATIONS = 100_000; // Workers WebCrypto maximum
const TOKEN_TTL_SEC = 60 * 60 * 24 * 180; // 180 days
const MAX_SAVE_BYTES = 256 * 1024;
const CONTENT_KEY = 'content:manifest';

type CaseLike = { id: number; title: string; narrative: string; hiddenTruth: string };
const BUILT_IN_CASES: CaseLike[] = [...MYSTERY_CASES, ...SEASON_TWO_SAMPLE_CASES];

/* ----------------------------------------------------------------------------
 * HTTP helpers + CORS (Capacitor Android serves from https://localhost)
 * -------------------------------------------------------------------------- */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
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
interface GeminiCallResult {
  text: string;
  modelUsed: string;
}

async function callGeminiWithFallback(
  env: Env,
  body: Record<string, unknown>
): Promise<GeminiCallResult> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_KEY_UNCONFIGURED');
  let lastError = 'AI_ERROR';
  for (const model of MODEL_CHAIN) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
    try {
      const res = await fetch(`${GEMINI_BASE}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        // 429 (rate limit), 5xx, 404 (model unavailable) or any other error -> next model
        lastError = `${model}: HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
      if (!text) {
        lastError = `${model}: empty response`;
        continue;
      }
      return { text, modelUsed: model };
    } catch (err) {
      clearTimeout(timer);
      lastError = `${model}: ${err instanceof Error ? err.message : 'network error'}`;
    }
  }
  throw new Error(lastError);
}

async function resolveCase(env: Env, caseId: unknown, caseContext: unknown): Promise<CaseLike | null> {
  const id = Number(caseId);
  if (!Number.isInteger(id)) return null;
  const builtIn = BUILT_IN_CASES.find((c) => c.id === id);
  if (builtIn) return builtIn;

  // Stages published online through the KV content manifest
  try {
    const manifest = (await env.CONTENT.get(CONTENT_KEY, 'json')) as { stages?: CaseLike[] } | null;
    const remote = manifest?.stages?.find((s) => s && s.id === id);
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

function parseModelJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      return null;
    }
  }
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
    const { text, modelUsed } = await callGeminiWithFallback(env, {
      contents: [{ role: 'user', parts: [{ text: 'فقط کلمه «آماده» را به فارسی برگردان.' }] }],
    });
    return json({ ok: true, modelUsed, reply: text.slice(0, 40) || 'آماده' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    if (msg === 'GEMINI_KEY_UNCONFIGURED') {
      return json({ ok: false, error: 'کلید سرور Gemini هنوز تنظیم نشده است.' }, 503);
    }
    return json({ ok: false, error: 'اتصال به سرور هوش مصنوعی برقرار نشد.' }, 502);
  }
}

async function handleInterrogate(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ caseId?: unknown; question?: unknown; caseContext?: unknown }>(req);
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!body || !question || question.length > 350) return json({ error: 'درخواست نامعتبر است.' }, 400);
  const caseItem = await resolveCase(env, body.caseId, body.caseContext);
  if (!caseItem) return json({ error: 'پرونده مورد نظر یافت نشد.' }, 404);

  const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان (فقط برای قضاوت تو - هرگز لو نده): ${caseItem.hiddenTruth}
سؤال بازیکن: ${question}`;

  try {
    const { text, modelUsed } = await callGeminiWithFallback(env, {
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
    });
    const parsed = parseModelJson<{ verdict?: string; hint?: string }>(text) ?? {};
    const valid = new Set(['yes', 'no', 'close', 'irrelevant']);
    return json({
      verdict: valid.has(parsed.verdict ?? '') ? parsed.verdict : 'irrelevant',
      hint: (parsed.hint ?? '').trim().slice(0, 140),
      source: 'gemini',
      modelUsed,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    return json({ error: msg === 'GEMINI_KEY_UNCONFIGURED' ? msg : 'AI_UNAVAILABLE' }, msg === 'GEMINI_KEY_UNCONFIGURED' ? 503 : 502);
  }
}

async function handleVerdict(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ caseId?: unknown; answer?: unknown; caseContext?: unknown }>(req);
  const answer = typeof body?.answer === 'string' ? body.answer.trim() : '';
  if (!body || !answer || answer.length > 600) return json({ error: 'پاسخ نامعتبر است.' }, 400);
  const caseItem = await resolveCase(env, body.caseId, body.caseContext);
  if (!caseItem) return json({ error: 'پرونده مورد نظر یافت نشد.' }, 404);

  const prompt = `عنوان پرونده: ${caseItem.title}
داستان پرونده: ${caseItem.narrative}
حقیقت پنهان اصلی: ${caseItem.hiddenTruth}
پاسخ نهایی بازیکن: ${answer}`;

  try {
    const { text, modelUsed } = await callGeminiWithFallback(env, {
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
    });
    const parsed =
      parseModelJson<{ solved?: boolean; warmth?: 'solved' | 'hot' | 'warm' | 'cold'; feedback?: string }>(text) ?? {};
    const solved = Boolean(parsed.solved);
    return json({
      solved,
      warmth: solved ? 'solved' : parsed.warmth && parsed.warmth !== 'solved' ? parsed.warmth : 'cold',
      feedback:
        (parsed.feedback ?? '').trim().slice(0, 220) ||
        (solved
          ? `آفرین کارآگاه! حقیقت پنهان: ${caseItem.hiddenTruth}`
          : 'هنوز به هسته اصلی ماجرا نرسیده‌ای؛ زاویه دیگری را امتحان کن.'),
      source: 'gemini',
      modelUsed,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI_ERROR';
    return json({ error: msg === 'GEMINI_KEY_UNCONFIGURED' ? msg : 'AI_UNAVAILABLE' }, msg === 'GEMINI_KEY_UNCONFIGURED' ? 503 : 502);
  }
}

/* ----------------------------------------------------------------------------
 * Online content updates (KV)
 * -------------------------------------------------------------------------- */
const EMPTY_MANIFEST = { version: 1, stages: [] as unknown[] };

async function handleContentGet(env: Env): Promise<Response> {
  const raw = await env.CONTENT.get(CONTENT_KEY);
  return new Response(raw ?? JSON.stringify(EMPTY_MANIFEST), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      ...CORS_HEADERS,
    },
  });
}

async function handleContentVersion(env: Env): Promise<Response> {
  const manifest = (await env.CONTENT.get(CONTENT_KEY, 'json')) as { version?: number; announcementLabel?: string } | null;
  return json(
    { version: manifest?.version ?? 1, announcementLabel: manifest?.announcementLabel ?? null },
    200,
    { 'Cache-Control': 'public, max-age=300' }
  );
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

async function handleContentPut(req: Request, env: Env): Promise<Response> {
  if (!isAdmin(req, env)) return json({ error: 'unauthorized' }, 401);
  const body = await readJson<{ version?: number; stages?: unknown[] }>(req, 2 * 1024 * 1024);
  if (!body || typeof body.version !== 'number' || !Array.isArray(body.stages)) {
    return json({ error: 'manifest must include numeric version and stages[]' }, 400);
  }
  const bad = body.stages.findIndex((s) => !validStage(s));
  if (bad !== -1) return json({ error: `stage #${bad} is invalid (needs id,title,narrative,hiddenTruth,5 clues)` }, 400);
  const current = (await env.CONTENT.get(CONTENT_KEY, 'json')) as { version?: number } | null;
  if (current?.version && body.version <= current.version) {
    return json({ error: `version must be greater than current (${current.version})` }, 409);
  }
  await env.CONTENT.put(CONTENT_KEY, JSON.stringify(body));
  return json({ ok: true, version: body.version, stages: body.stages.length });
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
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const { pathname } = new URL(req.url);

    try {
      if (pathname === '/' || pathname === '/health') {
        return json({ ok: true, service: 'zaviye-penhan-api', models: MODEL_CHAIN, gemini: Boolean(env.GEMINI_API_KEY) });
      }

      if (pathname.startsWith('/api/ai/')) {
        if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
        if (!(await allow(env.AI_LIMITER, `ai:${clientIp(req)}`))) {
          return json({ error: 'RATE_LIMITED' }, 429);
        }
        if (pathname === '/api/ai/test') return handleAiTest(env);
        if (pathname === '/api/ai/interrogate') return handleInterrogate(req, env);
        if (pathname === '/api/ai/verdict') return handleVerdict(req, env);
      }

      if (pathname === '/api/content/manifest' && req.method === 'GET') return handleContentGet(env);
      if (pathname === '/api/content/version' && req.method === 'GET') return handleContentVersion(env);
      if (pathname === '/api/content/manifest' && req.method === 'PUT') return handleContentPut(req, env);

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
