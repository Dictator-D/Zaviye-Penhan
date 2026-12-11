/**
 * 1.3.3 part 3: challenges (pure). Definitions come from the server (reward_config.challenges, migration 023):
 * entry conditions, period, attempts, rules (question cap, time, hints, verdict tries, strict AI) and reward.
 * The run below only drives the screen; the server re-checks every rule and grants the reward exactly once.
 */
export type ChallengePeriod = 'once' | 'daily' | 'weekly';
export interface ChallengeRules {
  maxQuestions: number;
  timeS: number;
  hints: 'banned' | 'allowed';
  maxVerdicts: number;
  aiStrict: boolean;
}
export interface ChallengeDef {
  id: string;
  title: string;
  desc: string;
  period: ChallengePeriod;
  caseId: number;
  rules: ChallengeRules;
  reward: { coins: number; badge: string | null };
  requires: { caseUnlocked?: number; storyChapter?: string };
  lock: string | null;
  attempts: number;
  attemptsLeft: number;
  done: boolean;
  completions: number;
  bestMs: number | null;
  badge: string | null;
}
export interface ChallengeAttempt {
  id: string;
  challenge: string;
  caseId: number;
  status: 'active' | 'success' | 'fail' | 'quit';
  reason: string | null;
  /** local clock ms when the attempt ends (server deadline converted with the server/local offset) */
  localDeadline: number;
  rules: ChallengeRules;
  reward: { coins: number; badge: string | null };
  timeMs: number | null;
  record: boolean;
}

const int = (v: unknown, d: number, max = 1e9) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 0), max) : d);

export function parseRules(v: unknown): ChallengeRules {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    maxQuestions: int(r.max_questions, 10, 50),
    timeS: int(r.time_s, 180, 3600),
    hints: r.hints === 'allowed' ? 'allowed' : 'banned',
    maxVerdicts: Math.max(1, int(r.max_verdicts, 1, 10)),
    aiStrict: r.ai_strict !== false,
  };
}

export function parseChallengeList(data: unknown): { defs: ChallengeDef[]; active: ChallengeAttempt | null } | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.ok !== true || !Array.isArray(d.challenges)) return null;
  const defs: ChallengeDef[] = [];
  for (const x of d.challenges) {
    const c = x as Record<string, unknown>;
    if (!c || typeof c.id !== 'string' || typeof c.title !== 'string') continue;
    const rw = (c.reward ?? {}) as Record<string, unknown>;
    const rq = (c.requires ?? {}) as Record<string, unknown>;
    defs.push({
      id: c.id,
      title: c.title,
      desc: typeof c.desc === 'string' ? c.desc : '',
      period: c.period === 'daily' || c.period === 'weekly' ? c.period : 'once',
      caseId: int(c.case_id, 1, 100000),
      rules: parseRules(c.rules),
      reward: { coins: int(rw.coins, 0, 1000), badge: typeof rw.badge === 'string' ? rw.badge : null },
      requires: {
        caseUnlocked: typeof rq.case_unlocked === 'number' ? rq.case_unlocked : undefined,
        storyChapter: typeof rq.story_chapter === 'string' ? rq.story_chapter : undefined,
      },
      lock: typeof c.lock === 'string' ? c.lock : null,
      attempts: int(c.attempts, 3, 99),
      attemptsLeft: int(c.attempts_left, 0, 99),
      done: c.done === true,
      completions: int(c.completions, 0),
      bestMs: typeof c.best_ms === 'number' ? c.best_ms : null,
      badge: typeof c.badge === 'string' ? c.badge : null,
    });
  }
  return { defs, active: d.active ? parseAttempt(d.active) : null };
}

export function parseAttempt(v: unknown, localNow = Date.now()): ChallengeAttempt | null {
  if (!v || typeof v !== 'object') return null;
  const a = v as Record<string, unknown>;
  if (typeof a.id !== 'string' || typeof a.deadline !== 'number') return null;
  const serverNow = typeof a.server_now === 'number' ? a.server_now : localNow;
  const status = a.status === 'success' || a.status === 'fail' || a.status === 'quit' ? a.status : 'active';
  const rw = (a.reward ?? {}) as Record<string, unknown>;
  return {
    id: a.id,
    challenge: typeof a.challenge === 'string' ? a.challenge : '',
    caseId: int(a.case_id, 1, 100000),
    status,
    reason: typeof a.reason === 'string' ? a.reason : null,
    localDeadline: localNow + (a.deadline - serverNow),
    rules: parseRules(a.rules),
    reward: { coins: int(rw.coins, 0, 1000), badge: typeof rw.badge === 'string' ? rw.badge : null },
    timeMs: typeof a.time_ms === 'number' ? a.time_ms : null,
    record: a.record === true,
  };
}

/* ---------------------------------------------------------------- the run on screen */
export interface ChallengeRun {
  questions: number;
  verdicts: number;
  hints: number;
  /** waiting for the AI: one question / verdict at a time */
  pending: boolean;
  end: null | { result: 'success' | 'fail' | 'quit'; why: 'solved' | 'time' | 'questions' | 'verdicts' | 'quit' };
}
export const newRun = (): ChallengeRun => ({ questions: 0, verdicts: 0, hints: 0, pending: false, end: null });

export function canAsk(run: ChallengeRun, rules: ChallengeRules, now: number, deadline: number): boolean {
  return !run.end && !run.pending && run.questions < rules.maxQuestions && now < deadline;
}
export function canVerdict(run: ChallengeRun, rules: ChallengeRules, now: number, deadline: number): boolean {
  return !run.end && !run.pending && run.verdicts < rules.maxVerdicts && now < deadline;
}

/** A question answered by the AI (network errors do not count: the caller does not call this). */
export function afterQuestion(run: ChallengeRun): ChallengeRun {
  return { ...run, pending: false, questions: run.questions + 1 };
}

/** A verdict judged: solved ends with success; the last wrong try ends with fail. */
export function afterVerdict(run: ChallengeRun, rules: ChallengeRules, solved: boolean): ChallengeRun {
  const verdicts = run.verdicts + 1;
  if (solved) return { ...run, pending: false, verdicts, end: { result: 'success', why: 'solved' } };
  if (verdicts >= rules.maxVerdicts) return { ...run, pending: false, verdicts, end: { result: 'fail', why: 'verdicts' } };
  return { ...run, pending: false, verdicts };
}

/** Time ran out, or questions are used up with no verdict tries left. */
export function checkEnd(run: ChallengeRun, rules: ChallengeRules, now: number, deadline: number): ChallengeRun {
  if (run.end || run.pending) return run;
  if (now >= deadline) return { ...run, end: { result: 'fail', why: 'time' } };
  return run;
}

export function timeFraction(now: number, deadline: number, timeS: number): number {
  const left = Math.max(0, deadline - now);
  return Math.min(1, left / Math.max(1, timeS * 1000));
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const CHALLENGE_LOCK_FA: Record<string, string> = {
  case_locked: 'اول پرونده این چالش را در مسیر فصل ۱ باز کن.',
  story_locked: 'اول فصل اول حالت داستانی را تمام کن.',
};
export const CHALLENGE_ERRORS_FA: Record<string, string> = {
  ...CHALLENGE_LOCK_FA,
  already_done: 'این چالش را در این دوره کامل کرده‌ای.',
  no_attempts: 'فرصت‌های این دوره تمام شده.',
  unknown_challenge: 'این چالش دیگر وجود ندارد.',
  rate_limited: 'کمی آهسته‌تر! چند لحظه بعد دوباره امتحان کن.',
  disabled: 'چالش‌ها فعلاً در دسترس نیست.',
  not_authenticated: 'برای چالش‌ها اول وارد حساب گوگل شو.',
  offline: 'اینترنت وصل نیست؛ به‌محض وصل شدن دوباره تلاش می‌کنیم.',
  locked: 'دسترسی حسابت فعلاً محدود شده.',
  unavailable: 'چالش‌ها فعلاً در دسترس نیست؛ کمی بعد دوباره امتحان کن.',
};
export const challengeMessage = (e: string | null | undefined) => (e && CHALLENGE_ERRORS_FA[e]) || CHALLENGE_ERRORS_FA.unavailable;

export const END_REASON_FA: Record<string, string> = {
  solved: 'حقیقت را پیدا کردی!',
  time: 'زمان تمام شد.',
  questions: 'از سقف سؤال‌ها بیشتر شد.',
  verdicts: 'فرصت‌های اعلام حقیقت تمام شد.',
  quit: 'از چالش خارج شدی.',
  too_fast: 'سرور این نتیجه را تأیید نکرد (خیلی سریع).',
  hints: 'در این چالش راهنما ممنوع بود.',
  replaced: 'چالش دیگری شروع شد.',
};

export const PERIOD_FA: Record<ChallengePeriod, string> = { once: 'یک‌بار', daily: 'روزانه', weekly: 'هفتگی' };
export const BADGE_FA: Record<string, string> = { rookie: 'نشان «تازه‌کار تیزبین»', shadow_mind: 'نشان «ذهن سایه»' };
