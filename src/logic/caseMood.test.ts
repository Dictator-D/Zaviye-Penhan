import test from 'node:test';
import assert from 'node:assert/strict';
import { getCaseMood, DEFAULT_CASE_MOOD } from './caseMood';
import { MYSTERY_CASES as CASES } from '../data/cases';

test('rain case gets the cool blue/teal mood with the rain idle motion', () => {
  const m = getCaseMood('rain-no-hair');
  assert.equal(m.idle, 'rain');
  assert.equal(m.borderFrom, '#38BDF8');
  assert.equal(m.borderTo, '#14B8A6');
});

test('unknown / missing slugs fall back to the calm default mood', () => {
  assert.deepEqual(getCaseMood('some-future-case'), DEFAULT_CASE_MOOD);
  assert.deepEqual(getCaseMood(undefined), DEFAULT_CASE_MOOD);
  assert.deepEqual(getCaseMood(''), DEFAULT_CASE_MOOD);
});

test('every bundled season-1 case has a dedicated mood with a valid idle motion', () => {
  for (const c of CASES) {
    const m = getCaseMood(c.slug);
    assert.notEqual(m, DEFAULT_CASE_MOOD, `no mood for ${c.slug}`);
    assert.ok(['rain', 'float', 'sway', 'pulse'].includes(m.idle));
    assert.match(m.glow, /^rgba\(/);
  }
});
