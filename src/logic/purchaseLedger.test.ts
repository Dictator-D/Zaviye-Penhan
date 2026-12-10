import test from 'node:test';
import assert from 'node:assert/strict';
import { addCreditedToken, CREDITED_TOKENS_MAX, hasCreditedToken, planNativeAdoption, syncedVideosWatched } from './purchaseLedger';

const r = (token: string, sku = 'coins_500') => ({ token, sku, originalJson: '{}', signature: 's' });
const SKUS = ['coins_500', 'coins_1500', 'coins_4000', 'coins_10000'];

test('credited token set: idempotent and capped (oldest dropped)', () => {
  let l: string[] = [];
  l = addCreditedToken(l, 'a');
  l = addCreditedToken(l, 'a');
  assert.deepEqual(l, ['a']);
  for (let i = 0; i < CREDITED_TOKENS_MAX + 5; i++) l = addCreditedToken(l, `t${i}`);
  assert.equal(l.length, CREDITED_TOKENS_MAX);
  assert.equal(hasCreditedToken(l, 'a'), false);
  assert.equal(hasCreditedToken(l, `t${CREDITED_TOKENS_MAX + 4}`), true);
  assert.equal(hasCreditedToken(l, ''), false);
});

test('adoption plan: new → queue+ack; queued/credited/junk → ack only; live → untouched; dupes once', () => {
  const plan = planNativeAdoption(
    [r('new'), r('new'), r('queued'), r('paid'), r('bad', 'coins_999'), { ...r('nosig'), signature: '' }, r('live')],
    ['queued'],
    ['paid'],
    SKUS,
    ['live']
  );
  assert.deepEqual(plan.toQueue.map((x) => x.token), ['new']);
  assert.deepEqual(plan.toAck.sort(), ['bad', 'new', 'nosig', 'paid', 'queued']);
});

test('shop video count follows the server cap and never goes back down', () => {
  assert.equal(syncedVideosWatched(1, 5, 5), 1);
  assert.equal(syncedVideosWatched(1, 5, 2), 3);
  assert.equal(syncedVideosWatched(4, 5, 5), 4);
  assert.equal(syncedVideosWatched(2, 5, 0), 5);
  assert.equal(syncedVideosWatched(2, 5, null), 2);
  assert.equal(syncedVideosWatched(9, 5, 9), 5);
});
