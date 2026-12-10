import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addWatched, clearCase, interpretSkipRpc, markServerCounted, parseSkipBook, skipDecision, watchedFor, type SkipBook } from './caseSkip';

const N = (i: number) => `sknonce000${i}abc`;

test('skip book: stores at most 3 distinct ads per case and survives junk', () => {
  let b: SkipBook = {};
  b = addWatched(b, 7, { n: N(1), s: 0 });
  b = addWatched(b, 7, { n: N(1), s: 0 }); // same nonce twice (double tap / retry) counts once
  b = addWatched(b, 7, { n: N(2), s: 1 });
  b = addWatched(b, 7, { n: N(3), s: 1 });
  b = addWatched(b, 7, { n: N(4), s: 1 });
  assert.equal(watchedFor(b, 7).length, 3);
  const round = parseSkipBook(JSON.stringify(b));
  assert.deepEqual(round, b);
  assert.deepEqual(parseSkipBook('not json'), {});
  assert.deepEqual(parseSkipBook(JSON.stringify({ x: [], 5: [{ n: 'bad nonce!' }], 6: 'no' })), {});
  assert.equal(watchedFor(clearCase(b, 7), 7).length, 0);
});

test('an ad the server refused (daily cap) is not counted; a counted one is marked', () => {
  let b = addWatched({}, 3, { n: N(1), s: 0 });
  assert.equal(watchedFor(markServerCounted(b, 3, N(1), false), 3).length, 0);
  b = markServerCounted(b, 3, N(1), true);
  assert.equal(watchedFor(b, 3)[0].s, 1);
});

test('decision: server only when all 3 were server-counted and signed in; otherwise local (fail-open)', () => {
  const all = [1, 2, 3].map((i) => ({ n: N(i), s: 1 as const }));
  assert.equal(skipDecision(all.slice(0, 2), true), 'need_more');
  assert.equal(skipDecision(all, true), 'server');
  assert.equal(skipDecision(all, false), 'local');
  assert.equal(skipDecision([...all.slice(0, 2), { n: N(9), s: 0 }], true), 'local');
});

test('skip rpc interpretation', () => {
  assert.equal(interpretSkipRpc({ ok: true, duplicate: true }, null), 'ok');
  assert.equal(interpretSkipRpc({ ok: false, error: 'not_enough_ads' }, null), 'refused');
  assert.equal(interpretSkipRpc(null, { message: 'net' }), 'offline');
  assert.equal(interpretSkipRpc({ code: 'ZP423' }, null), 'offline');
});
