import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MYSTERY_CASES } from '../data/cases';
import { createInitialPlayerState, evaluateVerdictOffline } from './gameRules';
import {
  TARGETED_HINT_COST,
  applyHintPurchase,
  deriveCaseSummary,
  getBoughtHints,
  getCaseHintTiers,
  getCaseListStatus,
  pickTargetedHint,
} from './caseHints';
import type { CaseProgress, FeedItem, MysteryCase } from '../types/game';

const case1 = MYSTERY_CASES.find((c) => c.id === 1)!;

function onlineCases(): MysteryCase[] {
  const p = fileURLToPath(new URL('../../content/content-v2.json', import.meta.url));
  return (JSON.parse(readFileSync(p, 'utf8')).stages ?? []) as MysteryCase[];
}

function qa(id: string, question: string, verdict: 'yes' | 'no' | 'close' | 'irrelevant'): FeedItem {
  return { id, kind: 'qa', question, verdict, questionNumber: 1, maxQuestions: 10, source: 'offline' };
}

function progressWith(feed: FeedItem[], extra: Partial<CaseProgress> = {}): CaseProgress {
  return {
    caseId: 1,
    solved: false,
    stars: 0,
    questionsUsed: feed.filter((f) => f.kind === 'qa').length,
    wrongAttempts: 0,
    unlockedClues: [],
    feed,
    coinsEarned: 0,
    xpEarned: 0,
    ...extra,
  };
}

test('hint price sits inside the existing clue range and is a positive integer', () => {
  assert.ok(Number.isInteger(TARGETED_HINT_COST));
  assert.ok(TARGETED_HINT_COST > 15 && TARGETED_HINT_COST < 25);
});

test('every one of the 20 cases (built-in + online manifest) gets at least one hint tier', () => {
  const all = [...MYSTERY_CASES, ...onlineCases()];
  assert.equal(all.length, 20);
  for (const c of all) {
    const tiers = getCaseHintTiers(c);
    assert.ok(tiers.length >= 1, `case ${c.id} has no hint tiers`);
    assert.equal(new Set(tiers.map((t) => t.id)).size, tiers.length, `duplicate tier ids in case ${c.id}`);
  }
});

test('generated hints never reveal the solution and never are meta comments', () => {
  const all = [...MYSTERY_CASES, ...onlineCases()];
  for (const c of all) {
    for (const h of getCaseHintTiers(c)) {
      assert.equal(evaluateVerdictOffline(c, h.text).solved, false, `case ${c.id} hint leaks: ${h.text}`);
      assert.ok(!h.text.includes('دقیقاً'), `case ${c.id} meta hint: ${h.text}`);
      assert.ok(h.text.trim().split(/\s+/).length >= 4);
    }
  }
});

test('tiers are ordered gentlest first: dead ends, then facts, then directions', () => {
  const order = { deadend: 0, fact: 1, direction: 2 } as const;
  for (const c of MYSTERY_CASES) {
    const kinds = getCaseHintTiers(c).map((t) => order[t.kind]);
    assert.deepEqual(kinds, [...kinds].sort((a, b) => a - b), `case ${c.id}`);
  }
});

test('targeted pick skips facts the player already uncovered with a question', () => {
  const tiers = getCaseHintTiers(case1);
  const first = pickTargetedHint(case1, progressWith([]))!;
  assert.equal(first.hint.id, tiers[0].id);
  assert.equal(first.tierNumber, 1);
  assert.equal(first.totalTiers, tiers.length);

  // case 1 first tier = «هیچ پوشش یا مانعی بالای سرش…» (keywords چتر/کلاه/…)
  const asked = pickTargetedHint(case1, progressWith([qa('q1', 'آیا چتر داشت؟', 'no')]))!;
  assert.notEqual(asked.hint.id, tiers[0].id);
  assert.equal(asked.hint.id, tiers[1].id);
});

test('targeted pick skips bought hints and returns null when nothing useful is left', () => {
  const tiers = getCaseHintTiers(case1);
  const allButLast = tiers.slice(0, -1).map((t) => t.id);
  const pick = pickTargetedHint(case1, progressWith([], { boughtHints: allButLast }))!;
  assert.equal(pick.hint.id, tiers[tiers.length - 1].id);
  assert.equal(pickTargetedHint(case1, progressWith([], { boughtHints: tiers.map((t) => t.id) })), null);
  // last tier not bought but already uncovered by a question → nothing worth paying for
  const lastKw = tiers[tiers.length - 1].keywords[0];
  assert.equal(
    pickTargetedHint(case1, progressWith([qa('q', `آیا ${lastKw} مهم است`, 'yes')], { boughtHints: allButLast })),
    null
  );
});

test('manifest `hints` override generated tiers; invalid entries are ignored', () => {
  const withHints: MysteryCase = {
    ...case1,
    hints: [
      { id: 'a', text: 'متن راهنمای اول برای تست', keywords: ['چتر'] },
      { text: '' } as never,
      { text: 'متن راهنمای دوم برای تست', kind: 'direction' },
    ],
  };
  const tiers = getCaseHintTiers(withHints);
  assert.deepEqual(tiers.map((t) => t.id), ['m:a', 'm2']);
  assert.equal(tiers[1].kind, 'direction');
  const pick = pickTargetedHint(withHints, progressWith([qa('q', 'چتر داشت؟', 'no')]))!;
  assert.equal(pick.hint.id, 'm2');
});

test('buying a hint charges once and is idempotent per hint id', () => {
  const state = createInitialPlayerState(0);
  const hintId = getCaseHintTiers(case1)[0].id;
  const r1 = applyHintPurchase(state, case1, hintId);
  assert.ok(r1.ok);
  assert.equal(r1.state.coins, state.coins - TARGETED_HINT_COST);
  assert.deepEqual(r1.state.cases[1].boughtHints, [hintId]);
  // original state untouched
  assert.equal(state.cases[1].boughtHints, undefined);

  const r2 = applyHintPurchase(r1.state, case1, hintId);
  assert.equal(r2.ok, false);
  assert.equal(r2.ok === false && r2.reason, 'already_bought');
  assert.equal(r2.state, r1.state);
  assert.equal(r2.state.coins, state.coins - TARGETED_HINT_COST);
});

test('buying a hint without enough coins or with an unknown id changes nothing', () => {
  const poor = { ...createInitialPlayerState(0), coins: TARGETED_HINT_COST - 1 };
  const hintId = getCaseHintTiers(case1)[0].id;
  const r = applyHintPurchase(poor, case1, hintId);
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.reason, 'insufficient_coins');
  assert.equal(r.state, poor);
  const u = applyHintPurchase(createInitialPlayerState(0), case1, 'nope');
  assert.equal(u.ok === false && u.reason, 'unknown_hint');
});

test('buying does not touch stars, clues or the chat feed', () => {
  const state = createInitialPlayerState(0);
  const r = applyHintPurchase(state, case1, getCaseHintTiers(case1)[0].id);
  assert.ok(r.ok);
  const p = r.state.cases[1];
  assert.deepEqual(p.unlockedClues, []);
  assert.deepEqual(p.feed, []);
  assert.equal(p.stars, 0);
});

test('summary derives confirmed / close / ruled-out facts, clues and bought hints from the feed', () => {
  const hintId = getCaseHintTiers(case1)[0].id;
  const feed: FeedItem[] = [
    qa('a', 'آیا لباس‌هایش خیس شد؟', 'yes'),
    qa('b', 'آیا چتر داشت؟', 'no'),
    qa('c', 'آیا موضوع به موهایش مربوط است؟', 'close'),
    qa('d', 'آیا سه‌شنبه بود؟', 'irrelevant'),
    qa('e', 'آیا لباس‌هایش خیس شد؟', 'yes'), // duplicate question
    { id: 'k2', kind: 'clue', clueIndex: 2, text: 'سرنخ دو' },
    { id: 'k1', kind: 'clue', clueIndex: 1, text: 'سرنخ یک' },
    { id: 'w', kind: 'wrong_answer', attempt: 'x', feedback: 'y', remainingHearts: 4 },
  ];
  const s = deriveCaseSummary(case1, progressWith(feed, { boughtHints: [hintId, 'gone'], wrongAttempts: 1 }));
  assert.equal(s.brief, case1.narrative);
  assert.deepEqual(s.confirmed.map((f) => f.id), ['a']);
  assert.deepEqual(s.close.map((f) => f.id), ['c']);
  assert.deepEqual(s.ruledOut.map((f) => f.id), ['b']);
  assert.deepEqual(s.clues.map((c) => c.index), [1, 2]);
  assert.deepEqual(s.hints.map((h) => h.id), [hintId]); // unknown id dropped
  assert.equal(s.wrongAttempts, 1);
  assert.deepEqual(s.people, []);
  assert.deepEqual(getBoughtHints(case1, { boughtHints: [hintId] }).length, 1);
});

test('summary shows manifest people when provided', () => {
  const s = deriveCaseSummary({ ...case1, people: ['مرد', ' ', 'راننده'] }, progressWith([]));
  assert.deepEqual(s.people, ['مرد', 'راننده']);
});

test('case list status: locked / new / in progress / solved', () => {
  assert.equal(getCaseListStatus(false, undefined), 'locked');
  assert.equal(getCaseListStatus(true, progressWith([])), 'new');
  assert.equal(getCaseListStatus(true, progressWith([qa('a', 'x', 'no')])), 'in_progress');
  assert.equal(getCaseListStatus(false, progressWith([], { solved: true })), 'solved');
});
