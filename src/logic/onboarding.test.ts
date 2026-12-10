import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialOnboardingStep, parseOnboardingStored, stepAfterSignIn } from './onboarding';
import { NAME_CHANGE_COST, nameChangeCost, parseNameCharge, PROFILE_SERVER_ERRORS_FA } from './profile';

test('onboarding: first launch asks Gmail-or-guest, then only the name box', () => {
  assert.equal(initialOnboardingStep(null, { hasName: false, signedIn: false }), 'choose');
  assert.equal(initialOnboardingStep('profile', { hasName: false, signedIn: false }), 'profile');
  assert.equal(initialOnboardingStep(null, { hasName: false, signedIn: true }), 'profile');
  assert.equal(initialOnboardingStep('done', { hasName: false, signedIn: false }), null);
  assert.equal(initialOnboardingStep(null, { hasName: true, signedIn: false }), null);
  assert.equal(parseOnboardingStored('x'), null);
  assert.equal(parseOnboardingStored('done'), 'done');
  assert.equal(stepAfterSignIn('choose', false), 'profile');
  assert.equal(stepAfterSignIn('choose', true), null);
  assert.equal(stepAfterSignIn(null, false), null);
});

test('name cost: first name free, rename 500, unchanged free', () => {
  assert.equal(NAME_CHANGE_COST, 500);
  assert.equal(nameChangeCost('', 'کارآگاه'), 0);
  assert.equal(nameChangeCost('  ', 'کارآگاه'), 0);
  assert.equal(nameChangeCost('کارآگاه', 'کارآگاه '), 0);
  assert.equal(nameChangeCost('کارآگاه', 'شرلوک'), 500);
  assert.deepEqual(parseNameCharge({ ok: true, charged: 500, nonce: 'rnabc', duplicate: true }), { charged: 500, nonce: 'rnabc', duplicate: true });
  assert.deepEqual(parseNameCharge({ ok: true, charged: -5 }), { charged: 0, nonce: null, duplicate: false });
  assert.deepEqual(parseNameCharge(null), { charged: 0, nonce: null, duplicate: false });
  assert.ok(PROFILE_SERVER_ERRORS_FA.not_enough_coins && PROFILE_SERVER_ERRORS_FA.payment_required);
});
