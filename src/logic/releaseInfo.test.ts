/** 1.3.3: release.json → /api/app/config (only after store publish; minVersionCode never automatic). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyRelease, gateFor, normaliseAppConfig, normaliseRelease, DEFAULT_APP_CONFIG } from './forceUpdate';

const releaseRaw = JSON.parse(readFileSync(new URL('../../release.json', import.meta.url), 'utf8'));
const live = normaliseAppConfig({ minVersionCode: 0, latestVersionCode: 3, latestVersionName: '1.2.0', changelog: ['old'] });

test('release.json is valid and not marked published', () => {
  const r = normaliseRelease(releaseRaw)!;
  assert.ok(r);
  assert.equal(r.versionCode >= 7, true);
  assert.match(r.versionName, /^\d+\.\d+\.\d+$/);
  assert.equal(r.changelog.length > 0, true);
  assert.equal(r.storePublished, false, 'flip storePublished only after Myket publishes this build');
});

test('unpublished release changes nothing (live latest/min untouched)', () => {
  const r = normaliseRelease({ ...releaseRaw, storePublished: false });
  assert.deepEqual(applyRelease(live, r), live);
});

test('published (server flag or release flag) announces the version; minVersionCode stays manual', () => {
  const r = normaliseRelease({ ...releaseRaw, storePublished: false })!;
  const flagged = applyRelease({ ...live, publishedVersionCode: r.versionCode }, r);
  assert.equal(flagged.latestVersionCode, r.versionCode);
  assert.equal(flagged.latestVersionName, r.versionName);
  assert.deepEqual(flagged.changelog, r.changelog);
  assert.equal(flagged.minVersionCode, 0);
  const viaJson = applyRelease(live, normaliseRelease({ ...releaseRaw, storePublished: true }));
  assert.equal(viaJson.latestVersionCode, r.versionCode);
  assert.equal(viaJson.minVersionCode, 0);
  // an older published flag does not count for a newer release
  assert.deepEqual(applyRelease({ ...live, publishedVersionCode: r.versionCode - 1 }, r), { ...live, publishedVersionCode: r.versionCode - 1 });
});

test('never lowers an admin latestVersionCode that is already newer', () => {
  const r = normaliseRelease({ ...releaseRaw, versionCode: 5, versionName: '1.3.1', storePublished: true });
  const cfg = { ...live, latestVersionCode: 6 };
  assert.deepEqual(applyRelease(cfg, r), cfg);
});

test('old clients 1.2.0–1.3.2 (vc 3–6) only ever get the soft card from a published release, never the hard gate', () => {
  const merged = applyRelease(live, normaliseRelease({ ...releaseRaw, storePublished: true }));
  for (const vc of [3, 4, 5, 6]) assert.equal(gateFor(vc, merged), 'soft');
  assert.equal(gateFor(7, merged), 'none');
  // the shape older apps parse is unchanged (extra field ignored by their normaliser)
  const old = normaliseAppConfig(JSON.parse(JSON.stringify(merged)));
  for (const k of Object.keys(DEFAULT_APP_CONFIG)) assert.ok(k in old);
});

test('bad release.json is ignored', () => {
  assert.equal(normaliseRelease({ versionCode: 0, versionName: '1.3.3' }), null);
  assert.equal(normaliseRelease({ versionCode: 7, versionName: 'x' }), null);
  assert.equal(applyRelease(live, null), live);
});

test('android/app/build.gradle versionCode/versionName match release.json (single source)', () => {
  const gradle = readFileSync(new URL('../../android/app/build.gradle', import.meta.url), 'utf8');
  const code = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);
  const name = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
  assert.equal(code, releaseRaw.versionCode);
  assert.equal(name, releaseRaw.versionName);
});
