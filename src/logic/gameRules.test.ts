import test from 'node:test';
import assert from 'node:assert/strict';
import { MYSTERY_CASES } from '../data/cases';
import {
  calculateCaseRewards,
  createInitialPlayerState,
  evaluateQuestionOffline,
  evaluateStarRating,
  evaluateVerdictOffline,
  formatCountdown,
  getAssignedDifficultyTier,
  getDailyChestReward,
  getDetectiveRank,
  getInstantSolveCost,
  getLevelXpThreshold,
  getNextMidnightTimestamp,
  isCaseUnlocked,
  normalizePersianText,
  reconcileDailyChestState,
  toPersianDigits,
  validateReferralCode,
} from './gameRules';

test('toPersianDigits and normalizePersianText handle Arabic/Persian variants', () => {
  assert.equal(toPersianDigits('210 / 600'), '۲۱۰ / ۶۰۰');
  assert.equal(normalizePersianText('آیا کچل است؟'), 'ایا کچل است');
  assert.equal(normalizePersianText('ترد‌میل و كچل يافت شد!'), 'ترد میل و کچل یافت شد');
});

test('Progressive leveling curve and Persian detective rank titles follow exact thresholds', () => {
  assert.equal(getLevelXpThreshold(1), 0);
  assert.equal(getLevelXpThreshold(2), 300);
  assert.equal(getLevelXpThreshold(3), 700);
  assert.equal(getLevelXpThreshold(4), 1200);
  assert.equal(getLevelXpThreshold(5), 1800);
  assert.equal(getLevelXpThreshold(6), 2500);

  const lv1 = getDetectiveRank(0);
  assert.equal(lv1.level, 1);
  assert.equal(lv1.rankName, 'تازه‌کار');
  assert.equal(lv1.nextThreshold, 300);
  assert.equal(lv1.progressPercent, 0);

  const lv1Mid = getDetectiveRank(150);
  assert.equal(lv1Mid.level, 1);
  assert.equal(lv1Mid.progressPercent, 50);

  const lv2 = getDetectiveRank(300);
  assert.equal(lv2.level, 2);
  assert.equal(lv2.rankName, 'کارآگاه');
  assert.equal(lv2.nextThreshold, 700);

  const lv3 = getDetectiveRank(700);
  assert.equal(lv3.level, 3);
  assert.equal(lv3.rankName, 'بازرس');
  assert.equal(lv3.nextThreshold, 1200);

  const lv4 = getDetectiveRank(1200);
  assert.equal(lv4.level, 4);
  assert.equal(lv4.rankName, 'سرکارآگاه');
  assert.equal(lv4.nextThreshold, 1800);

  const lv5 = getDetectiveRank(1800);
  assert.equal(lv5.level, 5);
  assert.equal(lv5.rankName, 'استاد معما');
  assert.equal(lv5.nextThreshold, 2500);
});

test('Case 1 offline interrogator returns accurate yes/no/close verdicts', () => {
  const case1 = MYSTERY_CASES[0];
  assert.equal(evaluateQuestionOffline(case1, 'آیا چتر داشت؟').verdict, 'no');
  assert.equal(evaluateQuestionOffline(case1, 'آیا لباس‌هایش خیس شده بود؟').verdict, 'yes');
  assert.equal(evaluateQuestionOffline(case1, 'آیا او کچل است؟').verdict, 'yes');
  assert.equal(evaluateQuestionOffline(case1, 'آیا موضوع به موهایش ربط دارد؟').verdict, 'close');
});

test('Offline semantic verdict judge accepts natural paraphrases and rejects wrong guesses', () => {
  const case1 = MYSTERY_CASES[0];
  assert.equal(evaluateVerdictOffline(case1, 'او کاملاً کچل بود').solved, true);
  assert.equal(evaluateVerdictOffline(case1, 'سرش هیچ مویی نداشت').solved, true);
  assert.equal(evaluateVerdictOffline(case1, 'زیر سقف ایستاده بود').solved, false);

  const case2 = MYSTERY_CASES[1];
  assert.equal(evaluateVerdictOffline(case2, 'روی تردمیل می‌دوید').solved, true);
  assert.equal(evaluateVerdictOffline(case2, 'در باشگاه ورزش می‌کرد').solved, false);
  assert.equal(evaluateVerdictOffline(case2, 'در باشگاه روی دستگاه ورزش می‌کرد').warmth, 'hot');
});

test('Standardized 3-star rules, difficulty reward table, instant solution skip, and anti-farming replay work strictly', () => {
  const easyCase = MYSTERY_CASES[0]; // easy
  const mediumCase = MYSTERY_CASES[4]; // medium
  const hardCase = MYSTERY_CASES[8]; // hard

  // Assigned difficulty tiers & instant solution costs
  assert.equal(getAssignedDifficultyTier(1), 'easy');
  assert.equal(getAssignedDifficultyTier(4), 'easy');
  assert.equal(getAssignedDifficultyTier(5), 'medium');
  assert.equal(getAssignedDifficultyTier(8), 'medium');
  assert.equal(getAssignedDifficultyTier(9), 'hard');
  assert.equal(getAssignedDifficultyTier(14), 'hard');

  assert.equal(getInstantSolveCost('easy'), 180);
  assert.equal(getInstantSolveCost('medium'), 240);
  assert.equal(getInstantSolveCost('hard'), 300);

  // Star rating rules
  assert.equal(evaluateStarRating(10, 6, 1, 0, false), 3); // 0 wrong, <=1 clue, 4 remaining
  assert.equal(evaluateStarRating(10, 7, 0, 0, false), 2); // 7 questions asked -> 2 stars
  assert.equal(evaluateStarRating(10, 4, 3, 1, false), 2); // 1 wrong, 3 clues -> 2 stars
  assert.equal(evaluateStarRating(10, 2, 0, 2, false), 1); // 2 wrong -> 1 star
  assert.equal(evaluateStarRating(10, 2, 4, 0, false), 1); // 4 clues -> 1 star
  assert.equal(evaluateStarRating(10, 0, 0, 0, true), 1); // instant solve -> 1 star

  // Standardized first-time rewards table
  assert.deepEqual(
    { ...calculateCaseRewards(easyCase, 5, 1, false, 0, 0, false) },
    { stars: 3, xp: 100, coins: 60, isReplay: false, improvedStars: false, clearedViaSolution: false }
  );
  assert.deepEqual(
    { ...calculateCaseRewards(easyCase, 8, 2, false, 1, 0, false) },
    { stars: 2, xp: 75, coins: 45, isReplay: false, improvedStars: false, clearedViaSolution: false }
  );
  assert.deepEqual(
    { ...calculateCaseRewards(easyCase, 3, 4, false, 0, 0, false) },
    { stars: 1, xp: 50, coins: 30, isReplay: false, improvedStars: false, clearedViaSolution: false }
  );

  assert.equal(calculateCaseRewards(mediumCase, 4, 0, false, 0, 0, false).xp, 160);
  assert.equal(calculateCaseRewards(mediumCase, 4, 0, false, 0, 0, false).coins, 90);
  assert.equal(calculateCaseRewards(mediumCase, 7, 2, false, 1, 0, false).xp, 120);
  assert.equal(calculateCaseRewards(mediumCase, 7, 2, false, 1, 0, false).coins, 65);
  assert.equal(calculateCaseRewards(mediumCase, 5, 0, false, 2, 0, false).xp, 80);
  assert.equal(calculateCaseRewards(mediumCase, 5, 0, false, 2, 0, false).coins, 45);

  assert.equal(calculateCaseRewards(hardCase, 6, 1, false, 0, 0, false).xp, 240);
  assert.equal(calculateCaseRewards(hardCase, 6, 1, false, 0, 0, false).coins, 130);
  assert.equal(calculateCaseRewards(hardCase, 9, 3, false, 1, 0, false).xp, 180);
  assert.equal(calculateCaseRewards(hardCase, 9, 3, false, 1, 0, false).coins, 95);
  assert.equal(calculateCaseRewards(hardCase, 3, 5, false, 0, 0, false).xp, 120);
  assert.equal(calculateCaseRewards(hardCase, 3, 5, false, 0, 0, false).coins, 65);

  // Instant full solution fixed payout
  const skipped = calculateCaseRewards(hardCase, 0, 0, false, 0, 0, true);
  assert.equal(skipped.stars, 1);
  assert.equal(skipped.xp, 25);
  assert.equal(skipped.coins, 0);

  // Anti-farming replay rule: no re-reward at equal/lower stars, exact diff on star improvement
  const replaySame = calculateCaseRewards(easyCase, 2, 0, true, 0, 3, false);
  assert.equal(replaySame.xp, 0);
  assert.equal(replaySame.coins, 0);
  assert.equal(replaySame.improvedStars, false);

  const replayImprove = calculateCaseRewards(easyCase, 2, 0, true, 0, 1, false);
  assert.equal(replayImprove.stars, 3);
  assert.equal(replayImprove.xp, 50); // 100 - 50
  assert.equal(replayImprove.coins, 30); // 60 - 30
  assert.equal(replayImprove.improvedStars, true);

  const replayHardImprove = calculateCaseRewards(hardCase, 7, 2, true, 1, 1, false);
  assert.equal(replayHardImprove.stars, 2);
  assert.equal(replayHardImprove.xp, 60); // 180 - 120
  assert.equal(replayHardImprove.coins, 30); // 95 - 65
});

test('Unified single winding map unlocks stages sequentially with zero XP tier locks', () => {
  const state = createInitialPlayerState();
  assert.equal(state.xp, 0);
  assert.equal(isCaseUnlocked(MYSTERY_CASES[0], state), true);
  assert.equal(isCaseUnlocked(MYSTERY_CASES[1], state), false);
  assert.equal(isCaseUnlocked(MYSTERY_CASES[4], state), false);

  // Solving stages 1..4 unlocks stage 5 (Medium) immediately even at 0 XP
  state.cases[1].solved = true;
  assert.equal(isCaseUnlocked(MYSTERY_CASES[1], state), true);
  state.cases[2].solved = true;
  state.cases[3].solved = true;
  state.cases[4].solved = true;
  assert.equal(isCaseUnlocked(MYSTERY_CASES[4], state), true);
});

test('Daily chest rewards and referral code validation enforce all rules', () => {
  assert.equal(getDailyChestReward(1), 20);
  assert.equal(getDailyChestReward(2), 30);
  assert.equal(getDailyChestReward(7), 150);
  assert.equal(formatCountdown((1 * 3600 + 2 * 60 + 28) * 1000), '۰۱:۰۲:۲۸');

  const state = createInitialPlayerState();
  const emptyRes = validateReferralCode('   ', state);
  assert.equal(emptyRes.ok, false);

  const selfRes = validateReferralCode('FSB3TQ', state);
  assert.equal(selfRes.ok, false);

  const validRes = validateReferralCode('dark2026', state);
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    assert.equal(validRes.reward, 30);
    state.referrals.redeemedCodes.push(validRes.code);
  }

  const dupRes = validateReferralCode('DARK2026', state);
  assert.equal(dupRes.ok, false);
});

test('Daily chest midnight timer counts down cleanly and auto-unlocks next day at reset', () => {
  const sampleNow = new Date(2026, 5, 10, 12, 40, 18).getTime();
  const midnight = getNextMidnightTimestamp(sampleNow);
  assert.ok(midnight > sampleNow);
  assert.equal(formatCountdown(midnight - sampleNow), '۱۱:۱۹:۴۲');

  // When claimed chest passes midnight, it automatically advances to next day and unlocks
  const afterMidnight = midnight + 1500;
  const rolled = reconcileDailyChestState(
    {
      currentDay: 1,
      claimedToday: true,
      doubledToday: true,
      nextResetAt: midnight,
    },
    afterMidnight
  );
  assert.equal(rolled.currentDay, 2);
  assert.equal(rolled.claimedToday, false);
  assert.equal(rolled.doubledToday, false);
  assert.ok(rolled.nextResetAt > afterMidnight);

  // Day 7 wraps cleanly back to Day 1
  const wrapped = reconcileDailyChestState(
    {
      currentDay: 7,
      claimedToday: true,
      doubledToday: false,
      nextResetAt: midnight,
    },
    afterMidnight
  );
  assert.equal(wrapped.currentDay, 1);
  assert.equal(wrapped.claimedToday, false);
});
