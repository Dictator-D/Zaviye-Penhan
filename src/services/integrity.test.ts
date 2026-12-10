import test from 'node:test';
import assert from 'node:assert/strict';
import { integrityDue, integrityPayload } from './integrity';

test('integrity payload keeps only well-formed values', () => {
  const p = integrityPayload({ cert: 'AB'.repeat(32), root: true, frida: 'yes' as unknown as boolean, installer: 'ir.mservices.market' });
  assert.equal(p.cert, 'ab'.repeat(32));
  assert.equal(p.root, true);
  assert.equal(p.frida, false);
  assert.equal(p.src, 'ir.mservices.market');
  assert.equal(integrityPayload({ cert: 'nothex' }).cert, '');
});

test('integrity report at most every 6 hours (clock moved back resets)', () => {
  const h = 3600 * 1000;
  assert.equal(integrityDue(0, 10 * h), true);
  assert.equal(integrityDue(10 * h, 12 * h), false);
  assert.equal(integrityDue(10 * h, 16 * h), true);
  assert.equal(integrityDue(10 * h, 9 * h), true);
});
