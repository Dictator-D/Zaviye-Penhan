import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY_MS, HORROR_INTRO_MS, __resetHorrorIntroForTests, curtainPending, shouldPlayHorrorIntro } from './animations';

test('horror intro: once per launch', () => {
  __resetHorrorIntroForTests();
  assert.equal(shouldPlayHorrorIntro(false), true);
  assert.equal(shouldPlayHorrorIntro(false), false);
});

test('horror intro: never with reduce-motion, and reduce does not use up the launch', () => {
  __resetHorrorIntroForTests();
  assert.equal(shouldPlayHorrorIntro(true), false);
  assert.equal(shouldPlayHorrorIntro(false), true);
});

test('entry curtain plays once per key and again for a new key', () => {
  assert.equal(curtainPending(5, null), true);
  assert.equal(curtainPending(5, 5), false);
  assert.equal(curtainPending(6, 5), true);
  assert.equal(curtainPending('r1:l', 'r1:l'), false);
  assert.equal(curtainPending('r1:p', 'r1:l'), true);
  assert.equal(curtainPending(null, null), false);
});

test('timings stay short (entry 0.6–1.2 s, intro under 3 s)', () => {
  assert.ok(ENTRY_MS >= 600 && ENTRY_MS <= 1200);
  assert.ok(HORROR_INTRO_MS <= 3000);
});
