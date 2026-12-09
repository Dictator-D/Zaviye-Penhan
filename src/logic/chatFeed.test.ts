import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialCaseProgress } from './gameRules';
import {
  appendQuestionTurn,
  feedHasId,
  feedRenderKeys,
  makeClientMsgId,
  questionFeedId,
} from './chatFeed';
import {
  __resetPendingQuestionsForTests,
  getPendingQuestion,
  sendQuestion,
  subscribePendingQuestions,
} from '../services/interrogationQueue';
import type { CaseProgress, FeedItem, InterrogationResponse } from '../types/game';

const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('client message ids are unique and accepted by the Worker id format', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 2000; i++) ids.add(makeClientMsgId('q'));
  assert.equal(ids.size, 2000);
  for (const id of [...ids].slice(0, 50)) assert.match(id, /^[A-Za-z0-9_-]{6,64}$/);
});

test('render keys stay stable and unique even for legacy duplicate ids', () => {
  const feed = [
    { id: 'wrong-1', kind: 'wrong_answer', attempt: 'a', feedback: 'f', remainingHearts: 4 },
    { id: 'wrong-1', kind: 'wrong_answer', attempt: 'b', feedback: 'f', remainingHearts: 3 },
    { id: 'qa-x', kind: 'qa', question: 'q', verdict: 'yes', questionNumber: 1, maxQuestions: 10, source: 'offline' },
  ] as FeedItem[];
  const keys = feedRenderKeys(feed);
  assert.deepEqual(keys, ['wrong-1', 'wrong-1~1', 'qa-x']);
  assert.deepEqual(feedRenderKeys(feed), keys, 'deterministic across renders');
});

test('appendQuestionTurn is idempotent per message id and keeps numbering', () => {
  let p: CaseProgress = createInitialCaseProgress(1);
  p = appendQuestionTurn(p, 10, { id: 'qa-a', question: 'اول؟', verdict: 'yes', source: 'gemini' }, 1);
  const again = appendQuestionTurn(p, 10, { id: 'qa-a', question: 'اول؟', verdict: 'yes', source: 'gemini' }, 2);
  assert.equal(again, p, 'replayed id returns the same object (no duplicate bubble, no extra count)');
  p = appendQuestionTurn(p, 10, { id: 'qa-b', question: 'دوم؟', verdict: 'no', source: 'offline' }, 3);
  assert.equal(p.questionsUsed, 2);
  assert.deepEqual(
    p.feed.map((f) => (f.kind === 'qa' ? [f.id, f.questionNumber, f.createdAt] : null)),
    [
      ['qa-a', 1, 1],
      ['qa-b', 2, 3],
    ]
  );
  assert.ok(feedHasId(p.feed, 'qa-b'));
});

test('one question in flight per case; a double send is ignored', async () => {
  __resetPendingQuestionsForTests();
  const d = deferred<InterrogationResponse>();
  const settled: string[] = [];
  const first = sendQuestion({
    caseId: 7,
    question: 'Q1',
    run: () => d.promise,
    fallback: (): InterrogationResponse => ({ verdict: 'irrelevant', source: 'offline' }),
    onSettled: (_r, p) => settled.push(p.question),
  });
  const second = sendQuestion({
    caseId: 7,
    question: 'Q1-again',
    run: () => Promise.resolve({ verdict: 'yes', source: 'gemini' } as InterrogationResponse),
    fallback: (): InterrogationResponse => ({ verdict: 'irrelevant', source: 'offline' }),
    onSettled: (_r, p) => settled.push(p.question),
  });
  assert.ok(first);
  assert.equal(second, null);
  assert.equal(getPendingQuestion(7)?.question, 'Q1');
  d.resolve({ verdict: 'yes', source: 'gemini' });
  await tick();
  assert.deepEqual(settled, ['Q1']);
  assert.equal(getPendingQuestion(7), null);
});

test('replies arriving out of order are recorded into their own case, in order, exactly once', async () => {
  __resetPendingQuestionsForTests();
  const progress: Record<number, CaseProgress> = {
    1: createInitialCaseProgress(1),
    2: createInitialCaseProgress(2),
  };
  const slow = deferred<InterrogationResponse>();
  const fast = deferred<InterrogationResponse>();
  const record = (caseId: number) => (r: InterrogationResponse, p: { clientMsgId: string; question: string; startedAt: number }) => {
    progress[caseId] = appendQuestionTurn(progress[caseId], 10, {
      id: questionFeedId(p.clientMsgId),
      question: p.question,
      verdict: r.verdict,
      source: r.source,
      createdAt: p.startedAt,
    });
  };
  sendQuestion({ caseId: 1, question: 'case1-q', run: () => slow.promise, fallback: (): InterrogationResponse => ({ verdict: 'irrelevant', source: 'offline' }), onSettled: record(1) });
  sendQuestion({ caseId: 2, question: 'case2-q', run: () => fast.promise, fallback: (): InterrogationResponse => ({ verdict: 'irrelevant', source: 'offline' }), onSettled: record(2) });
  fast.resolve({ verdict: 'no', source: 'gemini' });
  await tick();
  assert.equal(progress[2].feed.length, 1);
  assert.equal(progress[1].feed.length, 0, 'case 1 still waiting');
  assert.ok(getPendingQuestion(1));
  slow.resolve({ verdict: 'yes', source: 'gemini' });
  await tick();
  assert.equal(progress[1].feed.length, 1);
  assert.equal((progress[1].feed[0] as { question: string }).question, 'case1-q');
  assert.equal((progress[2].feed[0] as { question: string }).question, 'case2-q');
});

test('a rejected request still records the question via the offline fallback (never lost)', async () => {
  __resetPendingQuestionsForTests();
  let recorded: InterrogationResponse | null = null;
  let pendingDuringSettle: unknown = 'unset';
  const notifications: Array<unknown> = [];
  const unsub = subscribePendingQuestions(() => notifications.push(getPendingQuestion(3)));
  sendQuestion({
    caseId: 3,
    question: 'q',
    run: () => Promise.reject(new Error('boom')),
    fallback: (): InterrogationResponse => ({ verdict: 'irrelevant', source: 'offline' }),
    onSettled: (r) => {
      recorded = r;
      pendingDuringSettle = getPendingQuestion(3);
    },
  });
  await tick();
  unsub();
  assert.deepEqual(recorded, { verdict: 'irrelevant', source: 'offline' });
  // the turn is recorded BEFORE the pending bubble is cleared: both land in one render
  assert.ok(pendingDuringSettle, 'pending still visible while the turn is recorded');
  assert.equal(getPendingQuestion(3), null);
  assert.equal(notifications.at(-1), null);
});
