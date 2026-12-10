/**
 * 1.3.3 «رد کردن مرحله با دیدن ۳ تبلیغ جایزه‌دار» — pure bookkeeping (no network).
 *
 * Every rewarded ad gets a nonce BEFORE it is shown; a watched ad is stored at once (so a crash right after the
 * video never loses it) and then reported to zp_ad_reward('rewarded_skip_case', nonce, 0) — idempotent per nonce,
 * counted toward the server's daily ad cap. After three, zp_skip_case(case, nonces) records the skip once.
 * An ad the server could not be asked about (offline / signed out) counts locally, like every other rewarded ad
 * in the game (fail-open); then the skip is applied locally too.
 */
export const SKIP_ADS_REQUIRED = 3;
export const SKIP_AD_PLACEMENT = 'rewarded_skip_case';

export interface SkipAd {
  n: string;
  /** 1 = the server counted it (allowed / duplicate), 0 = counted locally only */
  s: 0 | 1;
}
export type SkipBook = Record<string, SkipAd[]>;

export function parseSkipBook(raw: string | null): SkipBook {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: SkipBook = {};
    for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
      if (!/^[0-9]{1,6}$/.test(k) || !Array.isArray(list)) continue;
      const ads = list
        .filter((a): a is SkipAd => !!a && typeof (a as SkipAd).n === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test((a as SkipAd).n))
        .map((a) => ({ n: a.n, s: a.s === 1 ? 1 : 0 }) as SkipAd);
      const uniq = ads.filter((a, i) => ads.findIndex((b) => b.n === a.n) === i).slice(0, SKIP_ADS_REQUIRED);
      if (uniq.length) out[k] = uniq;
    }
    return out;
  } catch {
    return {};
  }
}

export function watchedFor(book: SkipBook, caseId: number): SkipAd[] {
  return book[String(caseId)] ?? [];
}

export function addWatched(book: SkipBook, caseId: number, ad: SkipAd): SkipBook {
  const cur = watchedFor(book, caseId);
  if (cur.some((a) => a.n === ad.n) || cur.length >= SKIP_ADS_REQUIRED) return book;
  return { ...book, [String(caseId)]: [...cur, ad] };
}

export function markServerCounted(book: SkipBook, caseId: number, nonce: string, counted: boolean): SkipBook {
  const cur = watchedFor(book, caseId);
  if (!counted) return { ...book, [String(caseId)]: cur.filter((a) => a.n !== nonce) }; // over the cap: not counted
  return { ...book, [String(caseId)]: cur.map((a) => (a.n === nonce ? { ...a, s: 1 as const } : a)) };
}

export function clearCase(book: SkipBook, caseId: number): SkipBook {
  const next = { ...book };
  delete next[String(caseId)];
  return next;
}

/** Ask the server only when all three were server-counted; otherwise apply locally (fail-open, like other ads). */
export function skipDecision(ads: SkipAd[], signedIn: boolean): 'need_more' | 'server' | 'local' {
  if (ads.length < SKIP_ADS_REQUIRED) return 'need_more';
  return signedIn && ads.every((a) => a.s === 1) ? 'server' : 'local';
}

export type SkipServerAnswer = 'ok' | 'refused' | 'offline';
export function interpretSkipRpc(data: unknown, error: unknown): SkipServerAnswer {
  if (error || !data || typeof data !== 'object') return 'offline';
  const d = data as { ok?: boolean; error?: string };
  if (d.ok) return 'ok';
  if (d.error === 'not_enough_ads' || d.error === 'bad_case') return 'refused';
  return 'offline';
}

export const SKIP_FA = {
  adFailed: 'تبلیغ کامل دیده نشد یا در دسترس نیست؛ چند لحظه بعد دوباره امتحان کن',
  limit: 'سقف ویدیوهای جایزه‌دار امروز پر شده؛ فردا دوباره سر بزن.',
  refused: 'ثبت رد کردن مرحله تأیید نشد؛ دوباره ۳ ویدیو ببین یا بعداً امتحان کن.',
};
