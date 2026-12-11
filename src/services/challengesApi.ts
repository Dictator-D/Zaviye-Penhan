/**
 * 1.3.3 part 3: challenges client (migration 023). Start / finish are nonce- and attempt-idempotent on the server;
 * a finish whose answer was lost is kept here and sent again (launch / reopen / online) until the server answers.
 */
import { call } from './socialApi';
import { parseAttempt, parseChallengeList, type ChallengeAttempt, type ChallengeDef, type ChallengeRun } from '../logic/challenges';

const PENDING_FINISH_KEY = 'zavieh_penhan_challenge_finish_v1';
const RUN_KEY = 'zavieh_penhan_challenge_run_v1';
const SUMMARY_KEY = 'zavieh_penhan_challenge_summary_v1';
type PendingFinish = { attempt: string; result: 'success' | 'fail' | 'quit'; q: number; v: number; h: number; at: number };

export async function fetchChallenges(): Promise<{ defs: ChallengeDef[]; active: ChallengeAttempt | null } | { error: string }> {
  const r = await call('zp_challenge_list');
  if (!r.ok) return { error: r.error };
  const parsed = parseChallengeList(r.data);
  if (!parsed) return { error: 'unavailable' };
  writeJson(SUMMARY_KEY, {
    open: parsed.defs.filter((d) => !d.lock && !d.done && d.attemptsLeft > 0).length,
    total: parsed.defs.length,
  });
  return parsed;
}

function writeJson(key: string, v: unknown): void {
  try {
    if (v === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // ignore (private mode / quota)
  }
}
function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Last list summary for the home tile (open challenges / all), null before the first list. */
export function readChallengeSummary(): { open: number; total: number } | null {
  const s = readJson<{ open: number; total: number }>(SUMMARY_KEY);
  return s && typeof s.open === 'number' && typeof s.total === 'number' ? s : null;
}

export type ChallengeFeedItem = { kind: 'q'; text: string; verdict: string } | { kind: 'v'; text: string; solved: boolean; feedback: string };
/** The run on screen is kept per attempt so a killed app resumes with the same counters (never resets them). */
export function saveRunState(attempt: string, run: ChallengeRun, feed: ChallengeFeedItem[]): void {
  writeJson(RUN_KEY, { attempt, run: { ...run, pending: false }, feed: feed.slice(-40) });
}
export function readRunState(attempt: string): { run: ChallengeRun; feed: ChallengeFeedItem[] } | null {
  const s = readJson<{ attempt: string; run: ChallengeRun; feed: ChallengeFeedItem[] }>(RUN_KEY);
  if (!s || s.attempt !== attempt || !s.run || typeof s.run.questions !== 'number') return null;
  return { run: { ...s.run, pending: false }, feed: Array.isArray(s.feed) ? s.feed : [] };
}
export function clearRunState(): void {
  writeJson(RUN_KEY, null);
}
export function hasPendingFinish(): boolean {
  return readPending() !== null;
}

export async function startChallenge(id: string, nonce: string): Promise<{ attempt: ChallengeAttempt } | { error: string }> {
  const r = await call('zp_challenge_start', { p_id: id, p_nonce: nonce });
  if (!r.ok) return { error: r.error };
  const a = parseAttempt(r.data.attempt);
  return a ? { attempt: a } : { error: 'unavailable' };
}

function readPending(): PendingFinish | null {
  try {
    const raw = window.localStorage.getItem(PENDING_FINISH_KEY);
    return raw ? (JSON.parse(raw) as PendingFinish) : null;
  } catch {
    return null;
  }
}
function writePending(p: PendingFinish | null): void {
  try {
    if (p) window.localStorage.setItem(PENDING_FINISH_KEY, JSON.stringify(p));
    else window.localStorage.removeItem(PENDING_FINISH_KEY);
  } catch {
    // ignore
  }
}

/** Sends the end of an attempt; kept locally until the server confirms (exactly once on the server). */
export async function finishChallenge(
  attempt: string,
  result: 'success' | 'fail' | 'quit',
  q: number,
  v: number,
  h: number
): Promise<{ attempt: ChallengeAttempt } | { error: string }> {
  writePending({ attempt, result, q, v, h, at: Date.now() });
  const r = await call('zp_challenge_finish', { p_attempt: attempt, p_result: result, p_questions: q, p_verdicts: v, p_hints: h });
  if (!r.ok) {
    if (r.error === 'not_found' || r.error === 'bad_result') writePending(null);
    return { error: r.error };
  }
  writePending(null);
  const a = parseAttempt(r.data.attempt);
  return a ? { attempt: a } : { error: 'unavailable' };
}

/** A finish that never got its answer: send it again (no-op when there is none). */
export async function flushPendingFinish(): Promise<{ attempt: ChallengeAttempt } | null> {
  const p = readPending();
  if (!p) return null;
  if (Date.now() - p.at > 3 * 86400000) {
    writePending(null);
    return null;
  }
  const r = await finishChallenge(p.attempt, p.result, p.q, p.v, p.h);
  return 'attempt' in r ? r : null;
}
