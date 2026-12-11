/** 1.3.3 challenges client: no Supabase in tests = the server is unreachable; the finish must be kept and resent. */
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  },
  addEventListener() {},
  removeEventListener() {},
};

const api = await import('./challengesApi');
const { newRun, afterQuestion } = await import('../logic/challenges');

test('a finish without a server answer is kept for a resend (never lost)', async () => {
  const r = await api.finishChallenge('att-1', 'success', 2, 1, 0);
  assert.ok('error' in r);
  assert.equal(api.hasPendingFinish(), true);
  const saved = JSON.parse(store.get('zavieh_penhan_challenge_finish_v1')!);
  assert.deepEqual([saved.attempt, saved.result, saved.q, saved.v, saved.h], ['att-1', 'success', 2, 1, 0]);
  // resend still unreachable: kept
  assert.equal(await api.flushPendingFinish(), null);
  assert.equal(api.hasPendingFinish(), true);
});

test('a pending finish older than 3 days is dropped', async () => {
  const p = JSON.parse(store.get('zavieh_penhan_challenge_finish_v1')!);
  store.set('zavieh_penhan_challenge_finish_v1', JSON.stringify({ ...p, at: Date.now() - 4 * 86400000 }));
  assert.equal(await api.flushPendingFinish(), null);
  assert.equal(api.hasPendingFinish(), false);
});

test('run state is kept per attempt and never resumes another attempt', () => {
  const run = afterQuestion(afterQuestion(newRun()));
  api.saveRunState('att-2', { ...run, pending: true }, [{ kind: 'q', text: 'x', verdict: 'no' }]);
  const back = api.readRunState('att-2');
  assert.ok(back);
  assert.equal(back.run.questions, 2);
  assert.equal(back.run.pending, false);
  assert.equal(back.feed.length, 1);
  assert.equal(api.readRunState('att-3'), null);
  api.clearRunState();
  assert.equal(api.readRunState('att-2'), null);
});

test('list unavailable -> error, summary stays empty', async () => {
  const r = await api.fetchChallenges();
  assert.ok('error' in r);
  assert.equal(api.readChallengeSummary(), null);
});
