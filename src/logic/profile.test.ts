import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_PROFILE,
  centreSquare,
  dataUrlBytes,
  isPresetAvatarId,
  mergeProfiles,
  nameProblem,
  parseServerProfile,
  presetAvatarId,
  profileNameKey,
  serverAvatarFor,
  type LocalProfile,
} from './profile';
import { PRESET_SPECS } from '../components/avatars/PlayerAvatar';

test('username rules match the server (016)', () => {
  assert.equal(nameProblem('حسین_کارآگاه'), null);
  assert.equal(nameProblem('کارآگاه‌جوان'), null); // ZWNJ inside
  assert.equal(nameProblem('Sherlock_7'), null);
  assert.equal(nameProblem('کارآگاه۱۲'), null);
  assert.equal(nameProblem(''), 'empty');
  assert.equal(nameProblem('  '), 'empty');
  assert.equal(nameProblem('ab'), 'short');
  assert.equal(nameProblem('x'.repeat(21)), 'long');
  assert.equal(nameProblem('a b c'), 'chars');
  assert.equal(nameProblem('<script>'), 'chars');
  assert.equal(nameProblem('نام😀تست'), 'chars');
  assert.equal(nameProblem('\u200cنام'), 'chars');
  assert.equal(nameProblem('123_456'), 'no_letter');
  assert.equal(nameProblem('Admin'), 'reserved');
  assert.equal(nameProblem('ADMIN_2'), 'reserved');
  assert.equal(nameProblem('ادمین_بازی'), 'reserved');
  assert.equal(nameProblem('مدیر_سایت'), 'reserved');
  assert.equal(nameProblem('Zaviye_Penhan'), 'reserved');
  assert.equal(nameProblem('Support'), 'reserved');
  assert.equal(nameProblem('modern_guy'), null); // 'mod' only matches exactly
});

test('name key folds Arabic letters, digits, ZWNJ, _ and case', () => {
  assert.equal(profileNameKey('كارآگاه_تست1'), profileNameKey('کارآگاه_تست۱'));
  assert.equal(profileNameKey('Ali_Reza'), 'alireza');
  assert.equal(profileNameKey('نام\u200cدار'), 'نامدار');
});

test('20 preset avatars with stable ids', () => {
  assert.equal(PRESET_SPECS.length, 20);
  assert.equal(presetAvatarId(1), 'p01');
  assert.equal(presetAvatarId(20), 'p20');
  assert.ok(isPresetAvatarId('p01') && isPresetAvatarId('p20'));
  assert.ok(!isPresetAvatarId('p00') && !isPresetAvatarId('p21') && !isPresetAvatarId('photo'));
  assert.equal(serverAvatarFor({ kind: 'preset', id: 'p03' }), 'p03');
  assert.equal(serverAvatarFor({ kind: 'photo', dataUrl: 'data:image/webp;base64,AA' }), 'photo');
  assert.equal(serverAvatarFor({ kind: 'default' }), null);
});

const url = (p: string, v: number) => `https://x/${p}?v=${v}`;

test('merge: server profile adopted; newer dirty local edit wins and is pushed', () => {
  const local: LocalProfile = { ...EMPTY_PROFILE, name: 'Local_1', updatedAt: 100, dirty: false };
  const server = parseServerProfile({ ok: true, name: 'Server_1', avatar: 'p04', photo_path: null, updated_at: 200 }, url)!;
  const m1 = mergeProfiles(local, server);
  assert.equal(m1.profile.name, 'Server_1');
  assert.deepEqual(m1.profile.avatar, { kind: 'preset', id: 'p04' });
  assert.equal(m1.push, false);

  const dirty: LocalProfile = { ...local, name: 'Newer_1', updatedAt: 300, dirty: true };
  const m2 = mergeProfiles(dirty, server);
  assert.equal(m2.profile.name, 'Newer_1');
  assert.equal(m2.push, true);
});

test('merge: never loses a name or avatar to an empty side', () => {
  const local: LocalProfile = { ...EMPTY_PROFILE, name: 'Keep_Me', avatar: { kind: 'preset', id: 'p02' }, updatedAt: 50 };
  const empty = parseServerProfile({ ok: true, name: null, avatar: null, photo_path: null, updated_at: 0 }, url)!;
  const m = mergeProfiles(local, empty);
  assert.equal(m.profile.name, 'Keep_Me');
  assert.equal(m.push, true);
  const offline = mergeProfiles(local, null);
  assert.equal(offline.profile.name, 'Keep_Me');
  assert.equal(offline.push, false);
  const avatarOnly = parseServerProfile({ ok: true, name: null, avatar: 'p07', photo_path: null, updated_at: 99 }, url)!;
  assert.equal(mergeProfiles(local, avatarOnly).profile.name, 'Keep_Me');
});

test('merge: server photo shown by url unless the local copy is the same or newer', () => {
  const server = parseServerProfile({ ok: true, name: 'A_b_c', avatar: 'photo', photo_path: 'u/avatar.webp', updated_at: 500 }, url)!;
  assert.equal(server.photoUrl, 'https://x/u/avatar.webp?v=500');
  const older: LocalProfile = { ...EMPTY_PROFILE, avatar: { kind: 'photo', dataUrl: 'data:image/webp;base64,AA' }, updatedAt: 100 };
  assert.deepEqual(mergeProfiles(older, server).profile.avatar, { kind: 'photo', dataUrl: 'https://x/u/avatar.webp?v=500' });
  const same: LocalProfile = { ...older, updatedAt: 500 };
  assert.deepEqual(mergeProfiles(same, server).profile.avatar, older.avatar);
});

test('photo helpers: centre square crop and data-url size', () => {
  assert.deepEqual(centreSquare(400, 300), [50, 0, 300]);
  assert.deepEqual(centreSquare(300, 500), [0, 100, 300]);
  assert.equal(dataUrlBytes('data:image/webp;base64,QUJD'), 3);
  assert.equal(dataUrlBytes('data:image/webp;base64,QUI='), 2);
});

test('server answer parsing rejects junk', () => {
  assert.equal(parseServerProfile(null, url), null);
  assert.equal(parseServerProfile({ ok: false, error: 'taken' }, url), null);
});
