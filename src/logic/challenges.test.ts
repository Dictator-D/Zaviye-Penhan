import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  afterQuestion,
  afterVerdict,
  canAsk,
  canVerdict,
  challengeMessage,
  checkEnd,
  formatClock,
  newRun,
  parseAttempt,
  parseChallengeList,
  parseRules,
  timeFraction,
} from './challenges';

const rules = parseRules({ max_questions: 3, time_s: 60, hints: 'banned', max_verdicts: 2, ai_strict: true });

test('rules are clamped and defaulted', () => {
  assert.deepEqual(parseRules(null), { maxQuestions: 10, timeS: 180, hints: 'banned', maxVerdicts: 1, aiStrict: true });
  const r = parseRules({ max_questions: 999, time_s: -5, max_verdicts: 0, hints: 'allowed', ai_strict: false });
  assert.equal(r.maxQuestions, 50);
  assert.equal(r.timeS, 0);
  assert.equal(r.maxVerdicts, 1);
  assert.equal(r.hints, 'allowed');
  assert.equal(r.aiStrict, false);
});

test('list parse keeps valid rows, maps lock / attempts / reward, drops junk', () => {
  const out = parseChallengeList({
    ok: true,
    challenges: [
      { id: 'a', title: 'A', desc: 'd', period: 'daily', case_id: 2, rules: { max_questions: 6 }, reward: { coins: 40, badge: null },
        requires: { case_unlocked: 2 }, lock: 'case_locked', attempts: 3, attempts_left: 1, done: false, completions: 0, best_ms: null },
      { id: 5 },
      { id: 'b', title: 'B', period: 'weird', reward: { coins: 5000, badge: 'rookie' }, done: true },
    ],
    active: null,
  });
  assert.ok(out);
  assert.equal(out.defs.length, 2);
  assert.equal(out.defs[0].lock, 'case_locked');
  assert.equal(out.defs[0].attemptsLeft, 1);
  assert.equal(out.defs[0].requires.caseUnlocked, 2);
  assert.equal(out.defs[1].period, 'once');
  assert.equal(out.defs[1].reward.coins, 1000);
  assert.equal(out.defs[1].done, true);
  assert.equal(parseChallengeList({ ok: false }), null);
});

test('attempt deadline is converted to the local clock with the server offset', () => {
  const a = parseAttempt({ id: 'x', challenge: 'a', case_id: 1, status: 'active', deadline: 1_000_150_000, server_now: 1_000_000_000, rules: {} }, 5_000);
  assert.ok(a);
  assert.equal(a.localDeadline, 155_000);
  assert.equal(a.status, 'active');
  assert.equal(parseAttempt({ id: 'x' }), null);
});

test('question cap: only answered questions count, the cap blocks asking', () => {
  let run = newRun();
  const dl = 100_000;
  for (let i = 0; i < 3; i++) {
    assert.equal(canAsk(run, rules, 0, dl), true);
    run = afterQuestion({ ...run, pending: true });
  }
  assert.equal(run.questions, 3);
  assert.equal(canAsk(run, rules, 0, dl), false);
  // still allowed to declare the truth after the questions are used up
  assert.equal(canVerdict(run, rules, 0, dl), true);
  // one at a time
  assert.equal(canAsk({ ...newRun(), pending: true }, rules, 0, dl), false);
});

test('verdicts: success ends at once, last wrong try fails', () => {
  let run = newRun();
  run = afterVerdict(run, rules, false);
  assert.equal(run.end, null);
  run = afterVerdict(run, rules, false);
  assert.deepEqual(run.end, { result: 'fail', why: 'verdicts' });
  const ok = afterVerdict(newRun(), rules, true);
  assert.deepEqual(ok.end, { result: 'success', why: 'solved' });
  assert.equal(canVerdict(ok, rules, 0, 1e9), false);
});

test('time: run fails when the clock passes the deadline, but not while waiting for the AI', () => {
  const run = newRun();
  assert.equal(checkEnd(run, rules, 99, 100), run);
  assert.deepEqual(checkEnd(run, rules, 100, 100).end, { result: 'fail', why: 'time' });
  const pending = { ...run, pending: true };
  assert.equal(checkEnd(pending, rules, 200, 100), pending);
  const done = afterVerdict(run, rules, true);
  assert.equal(checkEnd(done, rules, 200, 100), done);
  assert.equal(canAsk(run, rules, 100, 100), false);
});

test('time bar + clock formatting', () => {
  assert.equal(timeFraction(0, 30_000, 60), 0.5);
  assert.equal(timeFraction(50_000, 30_000, 60), 0);
  assert.equal(timeFraction(0, 999_999, 60), 1);
  assert.equal(formatClock(150_000), '2:30');
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatClock(1), '0:01');
});

test('every server error maps to a calm Persian message', () => {
  for (const e of ['case_locked', 'story_locked', 'already_done', 'no_attempts', 'offline', 'rate_limited', 'not_authenticated', 'locked']) {
    assert.ok(challengeMessage(e).length > 5, e);
  }
  assert.equal(challengeMessage('weird_new_code'), challengeMessage('unavailable'));
  assert.equal(challengeMessage(null), challengeMessage('unavailable'));
});
