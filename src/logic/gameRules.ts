import {
  CLUE_COSTS,
  DAILY_CHEST_REWARDS,
  DETECTIVE_GEAR_ITEMS,
  MYSTERY_CASES,
  VALID_GIFT_REFERRAL_CODES,
  type DetectiveGearItem,
} from '../data/cases';
import type {
  CaseProgress,
  DifficultyTier,
  FinalVerdictResponse,
  InterrogationResponse,
  MysteryCase,
  PlayerState,
} from '../types/game';

export const STORAGE_KEY = 'zavieh_penhan_save_v1';
export const MAX_HEARTS = 5;
export const HEART_RECOVERY_COIN_COST = 40;
export const MAX_DAILY_VIDEOS = 5;
export const PLAYER_INVITE_CODE = 'FSB3TQ';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function normalizePersianText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/أ|إ|آ/g, 'ا')
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/\u200c/g, ' ') // ZWNJ to space for flexible matching
    .replace(/[؟?!.,،؛:"'()\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DetectiveRank {
  level: number;
  rankName: string;
  title: string;
  currentXp: number;
  currentLevelMinXp: number;
  nextThreshold: number;
  nextLabel: string;
  progressPercent: number;
}

export const RANK_TITLES = [
  'تازه‌کار',
  'کارآگاه',
  'بازرس',
  'سرکارآگاه',
  'استاد معما',
] as const;

export const INSTANT_SOLVE_COSTS: Record<DifficultyTier, number> = {
  easy: 180,
  medium: 240,
  hard: 300,
};

export const INSTANT_SOLVE_REWARD = {
  stars: 1,
  xp: 25,
  coins: 0,
} as const;

export const STANDARD_REWARDS_TABLE: Record<
  DifficultyTier,
  Record<1 | 2 | 3, { xp: number; coins: number }>
> = {
  easy: {
    3: { xp: 100, coins: 60 },
    2: { xp: 75, coins: 45 },
    1: { xp: 50, coins: 30 },
  },
  medium: {
    3: { xp: 160, coins: 90 },
    2: { xp: 120, coins: 65 },
    1: { xp: 80, coins: 45 },
  },
  hard: {
    3: { xp: 240, coins: 130 },
    2: { xp: 180, coins: 95 },
    1: { xp: 120, coins: 65 },
  },
};

/**
 * Assigns a natural escalating difficulty tier along a unified sequential trail:
 * Stages 1..4 = easy ("آسان"), Stages 5..8 = medium ("متوسط"), Stages 9+ = hard ("سخت").
 */
export function getAssignedDifficultyTier(stageNumber: number): DifficultyTier {
  if (stageNumber <= 4) return 'easy';
  if (stageNumber <= 8) return 'medium';
  return 'hard';
}

export function getInstantSolveCost(tier: DifficultyTier): number {
  return INSTANT_SOLVE_COSTS[tier];
}

export function getLevelXpThreshold(level: number): number {
  // Level 1: 0, Level 2: 300, Level 3: 700, Level 4: 1200, Level 5: 1800 (+100 step per level)
  let threshold = 0;
  for (let lv = 1; lv < level; lv++) {
    threshold += 300 + (lv - 1) * 100;
  }
  return threshold;
}

export function getRankTitleForLevel(level: number): string {
  const idx = Math.max(0, Math.min(RANK_TITLES.length - 1, level - 1));
  return RANK_TITLES[idx];
}

export function getDetectiveRank(xp: number): DetectiveRank {
  const safeXp = Math.max(0, Math.round(xp));
  let level = 1;
  while (safeXp >= getLevelXpThreshold(level + 1)) {
    level += 1;
  }

  const currentLevelMinXp = getLevelXpThreshold(level);
  const nextThreshold = getLevelXpThreshold(level + 1);
  const span = Math.max(1, nextThreshold - currentLevelMinXp);
  const gainedInLevel = Math.max(0, safeXp - currentLevelMinXp);
  const progressPercent = Math.min(100, Math.round((gainedInLevel / span) * 100));

  const rankName = getRankTitleForLevel(level);
  const nextRankName = getRankTitleForLevel(level + 1);

  return {
    level,
    rankName,
    title: `سطح ${toPersianDigits(level)} — ${rankName}`,
    currentXp: safeXp,
    currentLevelMinXp,
    nextThreshold,
    nextLabel: `سطح ${toPersianDigits(level + 1)} (${nextRankName})`,
    progressPercent,
  };
}

export function isTierUnlocked(_tier: DifficultyTier, _xp: number): boolean {
  // Unified winding map: no XP locks on difficulty tiers
  return true;
}

export function isCaseUnlocked(
  caseItem: MysteryCase,
  state: Pick<PlayerState, 'xp' | 'cases'>,
  allCases: MysteryCase[] = MYSTERY_CASES
): boolean {
  const season = caseItem.season ?? 1;
  const seasonCases = allCases
    .filter((c) => (c.season ?? 1) === season)
    .sort((a, b) => (season === 2 ? a.tierIndex - b.tierIndex || a.id - b.id : a.id - b.id));

  const idx = seasonCases.findIndex((c) => c.id === caseItem.id);
  if (idx <= 0) return true;

  const prevCase = seasonCases[idx - 1];
  return Boolean(state.cases[prevCase.id]?.solved);
}

export function createInitialCaseProgress(caseId: number): CaseProgress {
  return {
    caseId,
    solved: false,
    stars: 0,
    questionsUsed: 0,
    wrongAttempts: 0,
    unlockedClues: [],
    feed: [],
    coinsEarned: 0,
    xpEarned: 0,
    clearedViaSolution: false,
  };
}

export function getNextMidnightTimestamp(nowMs: number = Date.now()): number {
  const next = new Date(nowMs);
  next.setHours(24, 0, 0, 0);
  const ts = next.getTime();
  // Guarantee at least 1 second in the future even at exact midnight boundary
  return ts <= nowMs ? nowMs + 24 * 3600 * 1000 : ts;
}

export function reconcileDailyChestState(
  chest: PlayerState['dailyChest'],
  nowMs: number = Date.now()
): PlayerState['dailyChest'] {
  if (typeof chest.nextResetAt !== 'number' || Number.isNaN(chest.nextResetAt)) {
    return {
      ...chest,
      nextResetAt: getNextMidnightTimestamp(nowMs),
    };
  }
  if (nowMs >= chest.nextResetAt) {
    if (chest.claimedToday) {
      const nextDay = chest.currentDay >= 7 ? 1 : chest.currentDay + 1;
      return {
        currentDay: nextDay,
        claimedToday: false,
        doubledToday: false,
        nextResetAt: getNextMidnightTimestamp(nowMs),
      };
    }
    return {
      ...chest,
      nextResetAt: getNextMidnightTimestamp(nowMs),
    };
  }
  return chest;
}

export function createInitialPlayerState(nowMs: number = Date.now()): PlayerState {
  const cases: Record<number, CaseProgress> = {};
  for (const c of MYSTERY_CASES) {
    cases[c.id] = createInitialCaseProgress(c.id);
  }
  // Start cleanly at Level 1 (0 XP), 210 coins, 5/5 focus bulbs, Day 1 chest claimable
  return {
    coins: 210,
    hearts: MAX_HEARTS,
    maxHearts: MAX_HEARTS,
    xp: 0,
    activeCaseId: 1,
    cases,
    dailyChest: {
      currentDay: 1,
      claimedToday: false,
      doubledToday: false,
      nextResetAt: getNextMidnightTimestamp(nowMs),
    },
    dailyVideoWatched: 0,
    referrals: {
      inviteCode: PLAYER_INVITE_CODE,
      friendsJoined: 0,
      friendsSolved: 0,
      coinsEarned: 0,
      redeemedCodes: [],
    },
    aiMode: 'live',
    audio: {
      masterMuted: false,
      musicEnabled: true,
      sfxEnabled: true,
    },
    tutorialSeen: false,
    freeClueVouchers: 0,
    bonusWheelTickets: 0,
    luckyWheelNextSpinAt: 0,
    luckyWheelAdUsedForWindowAt: 0,
    lastActiveAt: nowMs,
    playerSegment: 'active_midway',
    contentVersionSeen: 1,
    accountLinkBonusClaimed: false,
    cloudPromptDismissed: false,
  };
}

export interface CaseRewardEvaluation {
  stars: 1 | 2 | 3;
  coins: number;
  xp: number;
  isReplay: boolean;
  improvedStars: boolean;
  clearedViaSolution: boolean;
}

export function evaluateStarRating(
  maxQuestions: number,
  questionsUsed: number,
  cluesUnlockedCount: number,
  wrongAttempts: number,
  clearedViaSolution: boolean = false
): 1 | 2 | 3 {
  if (clearedViaSolution) return 1;
  if (wrongAttempts >= 2 || cluesUnlockedCount >= 4) return 1;

  const remainingQuestions = Math.max(0, maxQuestions - questionsUsed);
  if (wrongAttempts === 0 && cluesUnlockedCount <= 1 && remainingQuestions >= 4) {
    return 3;
  }

  return 2;
}

export function calculateCaseRewards(
  caseItem: MysteryCase,
  questionsUsed: number,
  cluesUnlockedCount: number,
  alreadySolved: boolean,
  wrongAttempts: number = 0,
  previousStars: number = 0,
  clearedViaSolution: boolean = false
): CaseRewardEvaluation {
  const tier: DifficultyTier = caseItem.tier ?? getAssignedDifficultyTier(caseItem.id);
  const stars = evaluateStarRating(
    caseItem.maxQuestions,
    questionsUsed,
    cluesUnlockedCount,
    wrongAttempts,
    clearedViaSolution
  );

  // Instant Full Solution Skip
  if (clearedViaSolution) {
    if (alreadySolved) {
      return {
        stars: 1,
        coins: 0,
        xp: 0,
        isReplay: true,
        improvedStars: false,
        clearedViaSolution: true,
      };
    }
    return {
      stars: INSTANT_SOLVE_REWARD.stars,
      coins: INSTANT_SOLVE_REWARD.coins,
      xp: INSTANT_SOLVE_REWARD.xp,
      isReplay: false,
      improvedStars: false,
      clearedViaSolution: true,
    };
  }

  const targetReward = STANDARD_REWARDS_TABLE[tier][stars];

  // Anti-Farming Replay Rule: only award exact XP & Coin diff when improving star record
  if (alreadySolved) {
    const clampedPrev = Math.max(0, Math.min(3, Math.round(previousStars)));
    if (stars <= clampedPrev) {
      return {
        stars,
        coins: 0,
        xp: 0,
        isReplay: true,
        improvedStars: false,
        clearedViaSolution: false,
      };
    }
    const prevReward =
      clampedPrev === 0
        ? { xp: 0, coins: 0 }
        : STANDARD_REWARDS_TABLE[tier][clampedPrev as 1 | 2 | 3];
    return {
      stars,
      coins: Math.max(0, targetReward.coins - prevReward.coins),
      xp: Math.max(0, targetReward.xp - prevReward.xp),
      isReplay: true,
      improvedStars: true,
      clearedViaSolution: false,
    };
  }

  return {
    stars,
    coins: targetReward.coins,
    xp: targetReward.xp,
    isReplay: false,
    improvedStars: false,
    clearedViaSolution: false,
  };
}

export function evaluateQuestionOffline(
  caseItem: MysteryCase,
  rawQuestion: string
): InterrogationResponse {
  const normalized = normalizePersianText(rawQuestion);
  if (!normalized || normalized.length < 2) {
    return {
      verdict: 'irrelevant',
      hint: 'سؤالت را کمی روشن‌تر و به شکل بله یا خیر بپرس.',
      source: 'offline',
    };
  }

  for (const rule of caseItem.qaRules) {
    const hasPrimary = rule.keywords.some((kw) => normalized.includes(normalizePersianText(kw)));
    if (!hasPrimary) continue;
    if (rule.requireAlso && rule.requireAlso.length > 0) {
      const hasSecondary = rule.requireAlso.some((kw) =>
        normalized.includes(normalizePersianText(kw))
      );
      if (!hasSecondary) continue;
    }
    return {
      verdict: rule.verdict,
      hint: rule.hint,
      source: 'offline',
    };
  }

  // Check warm keywords as "close"
  const warmHits = caseItem.warmKeywords.filter((kw) =>
    normalized.includes(normalizePersianText(kw))
  );
  if (warmHits.length >= 1) {
    return {
      verdict: 'close',
      hint: 'مسیر خوبی را انتخاب کردی؛ سؤال دقیق‌تری درباره همین نکته بپرس.',
      source: 'offline',
    };
  }

  // Check if question mentions crime/murder/magic when it's a normal everyday riddle
  const genericFalseWords = ['جن', 'روح', 'جادو', 'فضایی', 'آدم فضایی', 'معجزه', 'خیالی'];
  if (genericFalseWords.some((w) => normalized.includes(w))) {
    return {
      verdict: 'no',
      hint: 'پاسخ کاملاً منطقی و واقعی است؛ هیچ عامل ماورایی در کار نیست.',
      source: 'offline',
    };
  }

  return {
    verdict: 'irrelevant',
    hint: 'این جزئیات نقشی در گره‌گشایی پرونده ندارد؛ زاویه دیگری را امتحان کن.',
    source: 'offline',
  };
}

export function evaluateVerdictOffline(
  caseItem: MysteryCase,
  rawAnswer: string
): FinalVerdictResponse {
  const normalized = normalizePersianText(rawAnswer);
  if (!normalized || normalized.length < 2) {
    return {
      solved: false,
      warmth: 'cold',
      feedback: 'لطفاً توضیح کوتاه خودت از اصل ماجرا را بنویس.',
      source: 'offline',
    };
  }

  // Check semantic concept groups
  for (const group of caseItem.solutionConceptGroups) {
    const groupMatched = group.every((synonymList) =>
      synonymList.some((kw) => normalized.includes(normalizePersianText(kw)))
    );
    if (groupMatched) {
      return {
        solved: true,
        warmth: 'solved',
        feedback: `آفرین کارآگاه! دقیقاً به زاویه پنهان رسیدی: ${caseItem.hiddenTruth}`,
        source: 'offline',
      };
    }
  }

  // Check closeness via warmKeywords
  const warmMatches = caseItem.warmKeywords.filter((kw) =>
    normalized.includes(normalizePersianText(kw))
  ).length;

  if (warmMatches >= 2) {
    return {
      solved: false,
      warmth: 'hot',
      feedback: 'بسیار داغ و نزدیک! فقط کافی است علت دقیق و کلیدی ماجرا را شفاف‌تر بیان کنی.',
      source: 'offline',
    };
  }

  if (warmMatches === 1) {
    return {
      solved: false,
      warmth: 'warm',
      feedback: 'ردپای خوبی گرفتی اما هنوز به هسته اصلی ماجرا نرسیده‌ای. یک سؤال دیگر بپرس.',
      source: 'offline',
    };
  }

  return {
    solved: false,
    warmth: 'cold',
    feedback: 'فعلاً از زاویه پنهان دور هستی؛ با پرسش‌های هدفمند یا باز کردن سرنخ، دایره را تنگ‌تر کن.',
    source: 'offline',
  };
}

export function getNextClueInfo(caseItem: MysteryCase, unlockedClues: number[]) {
  const nextIdx = unlockedClues.length + 1;
  if (nextIdx > 5) return null;
  const clue = caseItem.clues[nextIdx - 1];
  return {
    index: nextIdx,
    cost: CLUE_COSTS[nextIdx - 1],
    clue,
  };
}

export function getDailyChestReward(day: number): number {
  const idx = Math.max(0, Math.min(DAILY_CHEST_REWARDS.length - 1, day - 1));
  return DAILY_CHEST_REWARDS[idx];
}

export function getNextDayInfo(currentDay: number): { nextDay: number; nextReward: number } {
  const nextDay = currentDay >= 7 ? 1 : currentDay + 1;
  return {
    nextDay,
    nextReward: getDailyChestReward(nextDay),
  };
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return toPersianDigits(`${pad(hrs)}:${pad(mins)}:${pad(secs)}`);
}

export function validateReferralCode(
  rawCode: string,
  state: Pick<PlayerState, 'referrals'>
): { ok: true; code: string; reward: number; label: string } | { ok: false; error: string } {
  const cleaned = rawCode.trim().toUpperCase();
  if (!cleaned) {
    return { ok: false, error: 'لطفاً یک کد دعوت معتبر وارد کن.' };
  }
  if (cleaned === state.referrals.inviteCode) {
    return { ok: false, error: 'نمی‌توانی کد دعوت اختصاصی خودت را ثبت کنی.' };
  }
  if (state.referrals.redeemedCodes.includes(cleaned)) {
    return { ok: false, error: 'این کد قبلاً در حساب تو ثبت شده است.' };
  }
  const match = VALID_GIFT_REFERRAL_CODES[cleaned];
  if (!match) {
    return {
      ok: false,
      error: 'کد نامعتبر است. کد هدیه یا دعوت معتبر وارد کن (مثل DARK2026 یا CARAGAH).',
    };
  }
  return { ok: true, code: cleaned, reward: match.reward, label: match.label };
}

export function evaluateGearPurchase(
  itemId: DetectiveGearItem['id'],
  state: Pick<PlayerState, 'coins' | 'hearts' | 'maxHearts'>
):
  | { ok: true; item: DetectiveGearItem }
  | { ok: false; reason: 'not_found' | 'focus_full' | 'insufficient_coins'; message: string } {
  const item = DETECTIVE_GEAR_ITEMS.find((g) => g.id === itemId);
  if (!item) {
    return { ok: false, reason: 'not_found', message: 'آیتم مورد نظر یافت نشد.' };
  }
  // Full focus guard only blocks the pure focus refill item
  if (item.id === 'focus-refill-5' && state.hearts >= state.maxHearts) {
    return {
      ok: false,
      reason: 'focus_full',
      message: 'لامپ‌های تمرکزت همین الان کامله!',
    };
  }
  if (state.coins < item.coinPrice) {
    return {
      ok: false,
      reason: 'insufficient_coins',
      message: `سکه کافی نداری! به ${toPersianDigits(item.coinPrice)} سکه نیاز است.`,
    };
  }
  return { ok: true, item };
}

export function getNextUnlockedCaseId(
  currentCaseId: number,
  state: Pick<PlayerState, 'xp' | 'cases'>,
  allCases: MysteryCase[] = MYSTERY_CASES
): number {
  const nextSequential = allCases.find(
    (c) => c.id > currentCaseId && isCaseUnlocked(c, state, allCases) && !state.cases[c.id]?.solved
  );
  if (nextSequential) return nextSequential.id;

  const anyUnsolved = allCases.find(
    (c) => isCaseUnlocked(c, state, allCases) && !state.cases[c.id]?.solved
  );
  if (anyUnsolved) return anyUnsolved.id;

  return currentCaseId;
}

export function loadPlayerState(): PlayerState {
  const fallback = createInitialPlayerState();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PlayerState>;
    const mergedCases: Record<number, CaseProgress> = { ...fallback.cases };
    if (parsed.cases && typeof parsed.cases === 'object') {
      for (const [rawId, rawProg] of Object.entries(parsed.cases)) {
        const numericId = Number(rawId);
        if (Number.isInteger(numericId) && rawProg && typeof rawProg === 'object') {
          const inferredWrong =
            typeof rawProg.wrongAttempts === 'number'
              ? Math.max(0, rawProg.wrongAttempts)
              : Array.isArray(rawProg.feed)
              ? rawProg.feed.filter((item) => item?.kind === 'wrong_answer').length
              : 0;
          mergedCases[numericId] = {
            ...createInitialCaseProgress(numericId),
            ...rawProg,
            caseId: numericId,
            wrongAttempts: inferredWrong,
            boughtHints: Array.isArray(rawProg.boughtHints)
              ? rawProg.boughtHints.filter((h): h is string => typeof h === 'string')
              : undefined,
          };
        }
      }
    }
    return {
      ...fallback,
      ...parsed,
      coins: typeof parsed.coins === 'number' ? Math.max(0, parsed.coins) : fallback.coins,
      hearts:
        typeof parsed.hearts === 'number'
          ? Math.max(0, Math.min(MAX_HEARTS, parsed.hearts))
          : fallback.hearts,
      xp: typeof parsed.xp === 'number' ? Math.max(0, parsed.xp) : fallback.xp,
      cases: mergedCases,
      dailyChest: reconcileDailyChestState({ ...fallback.dailyChest, ...(parsed.dailyChest ?? {}) }),
      referrals: { ...fallback.referrals, ...(parsed.referrals ?? {}) },
      audio: { ...fallback.audio, ...(parsed.audio ?? {}) },
      freeClueVouchers:
        typeof parsed.freeClueVouchers === 'number' ? Math.max(0, parsed.freeClueVouchers) : 0,
      bonusWheelTickets:
        typeof parsed.bonusWheelTickets === 'number' ? Math.max(0, parsed.bonusWheelTickets) : 0,
      luckyWheelNextSpinAt:
        typeof parsed.luckyWheelNextSpinAt === 'number' ? Math.max(0, parsed.luckyWheelNextSpinAt) : 0,
      luckyWheelAdUsedForWindowAt:
        typeof parsed.luckyWheelAdUsedForWindowAt === 'number'
          ? Math.max(0, parsed.luckyWheelAdUsedForWindowAt)
          : 0,
      lastActiveAt:
        typeof parsed.lastActiveAt === 'number' && parsed.lastActiveAt > 0
          ? parsed.lastActiveAt
          : fallback.lastActiveAt,
      playerSegment: parsed.playerSegment ?? fallback.playerSegment,
      contentVersionSeen:
        typeof parsed.contentVersionSeen === 'number' && parsed.contentVersionSeen >= 1
          ? parsed.contentVersionSeen
          : 1,
      accountLinkBonusClaimed: Boolean(parsed.accountLinkBonusClaimed),
      cloudPromptDismissed: Boolean(parsed.cloudPromptDismissed),
    };
  } catch {
    return fallback;
  }
}

export function savePlayerState(state: PlayerState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors cleanly
  }
}
