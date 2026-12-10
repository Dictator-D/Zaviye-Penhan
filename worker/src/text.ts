/**
 * Pure helpers shared by the Worker (and unit-tested from the app test suite).
 * No Cloudflare APIs in here.
 */

const SENTENCE_END = /[.!؟?…۔]/;

/**
 * Normalises a model-written Persian line for the chat UI:
 *  - strips markdown (**bold**, `code`, # headings, list bullets) and emoji
 *  - strips wrapping quotes
 *  - collapses whitespace / newlines into single spaces
 *  - cuts at a sentence end (or word boundary + «…») so text never ends mid-word
 */
export function cleanModelText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  let s = raw
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`~]+/g, '')
    .replace(/^\s{0,3}(#{1,6}|[-•●▪◦]|\d+[.)])\s+/gm, '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D(?=\p{Extended_Pictographic})/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  // wrapping quotes (ASCII, guillemets, Persian quotes)
  for (let i = 0; i < 2; i++) {
    const m = s.match(/^["'«“”‘’](.*)["'»“”‘’]$/s);
    if (m) s = m[1].trim();
  }

  if (s.length <= maxLen) return s;

  const slice = s.slice(0, maxLen);
  // Prefer the last sentence end after the first 40% of the allowed length.
  let cut = -1;
  for (let i = slice.length - 1; i >= Math.floor(maxLen * 0.4); i--) {
    if (SENTENCE_END.test(slice[i])) {
      cut = i + 1;
      break;
    }
  }
  if (cut > 0) return slice.slice(0, cut).trim();

  const lastSpace = slice.lastIndexOf(' ');
  const base = lastSpace > maxLen * 0.4 ? slice.slice(0, lastSpace) : slice.slice(0, maxLen - 1);
  return `${base.replace(/[\s،,:;\-–]+$/u, '')}…`;
}

const VALID_VERDICTS = new Set(['yes', 'no', 'close', 'irrelevant']);
const VALID_WARMTH = new Set(['hot', 'warm', 'cold']);

export function parseModelJson<T>(text: string): T | null {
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

/** Returns a normalised interrogation reply, or null when the model output is unusable. */
export function normaliseInterrogation(text: string): { verdict: string; hint: string } | null {
  const parsed = parseModelJson<{ verdict?: unknown; hint?: unknown }>(text);
  if (!parsed || typeof parsed !== 'object') return null;
  const verdict = typeof parsed.verdict === 'string' ? parsed.verdict.trim().toLowerCase() : '';
  if (!VALID_VERDICTS.has(verdict)) return null;
  return { verdict, hint: cleanModelText(parsed.hint, 140) };
}

/** Returns a normalised verdict reply, or null when the model output is unusable. */
export function normaliseVerdict(
  text: string
): { solved: boolean; warmth: 'solved' | 'hot' | 'warm' | 'cold'; feedback: string } | null {
  const parsed = parseModelJson<{ solved?: unknown; warmth?: unknown; feedback?: unknown }>(text);
  if (!parsed || typeof parsed !== 'object' || typeof parsed.solved !== 'boolean') return null;
  const solved = parsed.solved;
  const w = typeof parsed.warmth === 'string' ? parsed.warmth.trim().toLowerCase() : '';
  const warmth = solved ? 'solved' : VALID_WARMTH.has(w) ? (w as 'hot' | 'warm' | 'cold') : 'cold';
  return { solved, warmth, feedback: cleanModelText(parsed.feedback, 220) };
}

/** A client message id is optional; when present it must be short and URL-safe. */
export function validClientMsgId(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(v) ? v : null;
}

/** Weak-comparison of an If-None-Match header against an ETag. */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = etag.replace(/^W\//, '');
  return ifNoneMatch
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === bare);
}

/* ----------------------------------------------------------------------------
 * 1.3.3 strict yes/no interrogation (answers only بله / خیر / بی‌ربط from the case's ground truth)
 * -------------------------------------------------------------------------- */
const STRICT_VERDICTS = new Set(['yes', 'no', 'irrelevant']);

/** Only yes / no / irrelevant; any other label (or prose) is unusable → next model / offline judge. */
export function normaliseStrictVerdict(text: string): { verdict: 'yes' | 'no' | 'irrelevant' } | null {
  const parsed = parseModelJson<{ verdict?: unknown }>(text);
  const v = parsed && typeof parsed === 'object' && typeof parsed.verdict === 'string' ? parsed.verdict.trim().toLowerCase() : '';
  return STRICT_VERDICTS.has(v) ? { verdict: v as 'yes' | 'no' | 'irrelevant' } : null;
}

/**
 * Question fold for the answer cache: Arabic ي/ك → Persian, Persian/Arabic digits → ASCII, ZWNJ / tatweel /
 * diacritics / punctuation removed, whitespace collapsed, lower case. Two wordings that fold the same get the
 * same (ground-truth based) answer without another model call.
 */
export function foldQuestion(q: string): string {
  let s = q.normalize('NFC').toLowerCase();
  s = s.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ۀة]/g, 'ه').replace(/[أإآ]/g, 'ا').replace(/ؤ/g, 'و');
  s = s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  s = s.replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/\u200c/g, ' ');
  s = s.replace(/[؟?!.,،:;؛"'«»()\[\]{}\-–—…]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** Per device + case + day question allowance on the server (generous: replays and re-asks after a reset). */
export function serverQuestionCap(maxQuestions: unknown): number {
  const m = typeof maxQuestions === 'number' && Number.isFinite(maxQuestions) && maxQuestions > 0 ? Math.floor(maxQuestions) : 12;
  return Math.min(80, m * 3 + 10);
}
