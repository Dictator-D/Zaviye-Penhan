/** 1.3.3 profile store: local-first save (no Supabase in tests = offline path), validation before saving. */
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

const { saveProfile, getProfile, subscribeProfile } = await import('./profileStore');

test('invalid name is refused and nothing is saved', async () => {
  const before = getProfile();
  const r = await saveProfile({ name: 'ad' });
  assert.equal(r.ok, false);
  assert.deepEqual(getProfile(), before);
  const r2 = await saveProfile({ name: 'Admin_x' });
  assert.equal(r2.ok, false);
  assert.equal(store.has('zavieh_penhan_profile_v1'), false);
});

test('offline save keeps the profile locally (dirty) and notifies subscribers', async () => {
  let calls = 0;
  const off = subscribeProfile(() => calls++);
  const r = await saveProfile({ name: 'کارآگاه_شب', avatar: { kind: 'preset', id: 'p07' } });
  off();
  assert.deepEqual(r, { ok: true, synced: false });
  const p = getProfile();
  assert.equal(p.name, 'کارآگاه_شب');
  assert.deepEqual(p.avatar, { kind: 'preset', id: 'p07' });
  assert.equal(p.dirty, true);
  assert.ok(calls >= 1);
  const saved = JSON.parse(store.get('zavieh_penhan_profile_v1')!);
  assert.equal(saved.name, 'کارآگاه_شب');
});

test('avatar-only change does not re-validate an unchanged name', async () => {
  const r = await saveProfile({ avatar: { kind: 'preset', id: 'p11' } });
  assert.equal(r.ok, true);
  assert.equal(getProfile().name, 'کارآگاه_شب');
});
