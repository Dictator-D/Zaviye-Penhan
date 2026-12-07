import test from 'node:test';
import assert from 'node:assert/strict';
import { MYSTERY_CASES } from '../data/cases';
import { SEASON_TWO_SAMPLE_CASES } from '../data/seasonTwoCases';
import { createInitialPlayerState, evaluateGearPurchase, isCaseUnlocked } from './gameRules';
import {
  INACTIVE_THRESHOLD_MS,
  applyRemoteContentPayload,
  checkRemoteContentUpdate,
  classifyPlayerSegment,
  createDefaultContentStore,
  getAllAvailableCases,
  shouldShowUpdateAnnouncement,
  toggleSimulatedSeasonTwoUpdate,
} from './contentUpdateEngine';
import {
  LUCKY_WHEEL_COOLDOWN_MS,
  LUCKY_WHEEL_SLICES,
  computeTargetWheelRotation,
  getLuckyWheelRemainingMs,
  getSliceIndexAtPointer,
  isLuckyWheelReady,
} from './luckyWheel';
import {
  INTERSTITIAL_MIN_COOLDOWN_MS,
  canShowPostCaseInterstitial,
} from '../services/adManager';

test('3-Tier Automatic Player Segmentation accurately classifies completed, active midway, and inactive midway', () => {
  const now = 1_800_000_000_000;
  const state = createInitialPlayerState(now);

  // Fresh player with unsolved stages, opened just now -> active_midway
  assert.equal(classifyPlayerSegment(MYSTERY_CASES, state, now), 'active_midway');

  // Same player returning after 49 hours -> inactive_midway
  const after49h = now + INACTIVE_THRESHOLD_MS + 3600_000;
  assert.equal(classifyPlayerSegment(MYSTERY_CASES, state, after49h, now), 'inactive_midway');

  // Solve ALL Season 1 stages -> completed (even if > 48h elapsed)
  for (const c of MYSTERY_CASES) {
    state.cases[c.id].solved = true;
  }
  assert.equal(classifyPlayerSegment(MYSTERY_CASES, state, after49h, now), 'completed');

  // Once Season 2 unlocks 3 new unsolved stages, completed player returns to midway
  const withS2 = [...MYSTERY_CASES, ...SEASON_TWO_SAMPLE_CASES];
  assert.equal(classifyPlayerSegment(withS2, state, now, now), 'active_midway');
});

test('Online Content Update Engine fails silently when URL is empty or network throws, and unlocks Season 2 cleanly', async () => {
  const baseStore = createDefaultContentStore();

  // Empty URL -> silent no-op
  const emptyRes = await checkRemoteContentUpdate(baseStore, '');
  assert.equal(emptyRes.updated, false);
  assert.equal(emptyRes.store.version, 1);

  // Network error -> silent no-op (never throws)
  const failingFetch = (async () => {
    throw new Error('offline');
  }) as unknown as typeof fetch;
  const errRes = await checkRemoteContentUpdate(baseStore, 'https://example.invalid/update.json', failingFetch);
  assert.equal(errRes.updated, false);
  assert.equal(errRes.store.version, 1);

  // Remote Season 2 payload merges permanently and triggers once-per-version guard
  const applied = applyRemoteContentPayload(baseStore, {
    version: 2,
    seasonTwoUnlocked: true,
    seasonTwoTitle: 'فصل ۲: عمارت متروکه',
    stages: SEASON_TWO_SAMPLE_CASES,
  });
  assert.equal(applied.didUpdate, true);
  assert.equal(applied.nextStore.seasonTwoUnlocked, true);
  assert.equal(getAllAvailableCases(applied.nextStore).length, MYSTERY_CASES.length + 3);
  assert.equal(shouldShowUpdateAnnouncement(applied.nextStore, 1), true);
  assert.equal(shouldShowUpdateAnnouncement(applied.nextStore, 2), false);

  // Creator toggle switches Season 2 on and cleanly back off
  const simOn = toggleSimulatedSeasonTwoUpdate(baseStore);
  assert.equal(simOn.unlocked, true);
  assert.equal(simOn.nextStore.seasonTwoUnlocked, true);
  const simOff = toggleSimulatedSeasonTwoUpdate(simOn.nextStore);
  assert.equal(simOff.unlocked, false);
  assert.equal(simOff.nextStore.seasonTwoUnlocked, false);
});

test('Season 2 cases unlock sequentially independent of Season 1 XP lock', () => {
  const state = createInitialPlayerState();
  const allCases = [...MYSTERY_CASES, ...SEASON_TWO_SAMPLE_CASES];
  assert.equal(isCaseUnlocked(SEASON_TWO_SAMPLE_CASES[0], state, allCases), true);
  assert.equal(isCaseUnlocked(SEASON_TWO_SAMPLE_CASES[1], state, allCases), false);

  state.cases[101] = {
    caseId: 101,
    solved: true,
    stars: 3,
    questionsUsed: 2,
    wrongAttempts: 0,
    unlockedClues: [],
    feed: [],
    coinsEarned: 60,
    xpEarned: 100,
  };
  assert.equal(isCaseUnlocked(SEASON_TWO_SAMPLE_CASES[1], state, allCases), true);
});

test('12-Slice Lucky Wheel angle-to-prize math lands dead-center on every slice with zero mismatch', () => {
  assert.equal(LUCKY_WHEEL_SLICES.length, 12);
  // Slices 4 (index 3) and 10 (index 9) must be پوچ and directly opposite (6 slices / 180 deg apart)
  assert.equal(LUCKY_WHEEL_SLICES[3].kind, 'empty');
  assert.equal(LUCKY_WHEEL_SLICES[9].kind, 'empty');
  assert.equal(9 - 3, 6);

  const startAngles = [0, 17, 143.5, 720, 2195];
  for (const startDeg of startAngles) {
    for (let idx = 0; idx < 12; idx++) {
      for (const spins of [5, 6, 7]) {
        const target = computeTargetWheelRotation(startDeg, idx, spins);
        assert.ok(target >= startDeg + spins * 360, 'must perform at least requested full spins');
        assert.equal(
          getSliceIndexAtPointer(target),
          idx,
          `start=${startDeg}, idx=${idx}, spins=${spins}, target=${target}`
        );
      }
    }
  }

  // 6-hour cooldown timer behavior
  const now = 1_800_000_000_000;
  assert.equal(isLuckyWheelReady(0, now), true);
  const nextSpinAt = now + LUCKY_WHEEL_COOLDOWN_MS;
  assert.equal(isLuckyWheelReady(nextSpinAt, now + 1000), false);
  assert.equal(getLuckyWheelRemainingMs(nextSpinAt, now + 1000), LUCKY_WHEEL_COOLDOWN_MS - 1000);
  assert.equal(isLuckyWheelReady(nextSpinAt, nextSpinAt), true);
});

test('Detective Gear Coin Shop enforces Focus Full Guard and Coin balance, and Interstitial Ad respects Stage 3+ & 4-min cooldown', () => {
  const state = createInitialPlayerState(); // 210 coins, 5/5 hearts

  // Focus refill blocked when already 5/5
  const fullGuard = evaluateGearPurchase('focus-refill-5', state);
  assert.equal(fullGuard.ok, false);
  if (!fullGuard.ok) assert.equal(fullGuard.reason, 'focus_full');

  // Clue pack (200 coins) succeeds with 210 coins
  const clueOk = evaluateGearPurchase('clue-pack-3', state);
  assert.equal(clueOk.ok, true);

  // Pro pack (280 coins) blocked by insufficient coins
  const tooExpensive = evaluateGearPurchase('pro-detective-pack', state);
  assert.equal(tooExpensive.ok, false);
  if (!tooExpensive.ok) assert.equal(tooExpensive.reason, 'insufficient_coins');

  // Interstitial ad guard: never on Stage 1 or 2, allowed on Stage 3+, 4-minute minimum cooldown
  const now = 1_800_000_000_000;
  assert.equal(canShowPostCaseInterstitial(1, 0, now), false);
  assert.equal(canShowPostCaseInterstitial(2, 0, now), false);
  assert.equal(canShowPostCaseInterstitial(3, 0, now), true);
  assert.equal(canShowPostCaseInterstitial(4, now - 60_000, now), false);
  assert.equal(
    canShowPostCaseInterstitial(4, now - INTERSTITIAL_MIN_COOLDOWN_MS, now),
    true
  );
});
