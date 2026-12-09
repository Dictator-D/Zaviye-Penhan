import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_CONFIG_CACHE_KEY,
  BLOCKED_CACHE_MAX_AGE_MS,
  DEFAULT_APP_CONFIG,
  DEFAULT_STORE_DEEP_LINK,
  DEFAULT_STORE_URL,
  compareVersionCodes,
  gateFor,
  normaliseAppConfig,
  parseVersionCode,
  readCachedAppConfig,
  readSoftDismissed,
  resolveGateDecision,
  shouldShowSoft,
  writeCachedAppConfig,
  writeSoftDismissed,
} from './forceUpdate';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
  };
}

const cfg = (min: number, latest: number) => normaliseAppConfig({ minVersionCode: min, latestVersionCode: latest });
const NOW = 1_800_000_000_000;

test('version compare + parse', () => {
  assert.equal(compareVersionCodes(3, 4), -1);
  assert.equal(compareVersionCodes(4, 4), 0);
  assert.equal(compareVersionCodes(10, 9), 1); // numeric, not lexical
  assert.equal(parseVersionCode('3'), 3);
  assert.equal(parseVersionCode(' 12 '), 12);
  assert.equal(parseVersionCode(4), 4);
  assert.equal(parseVersionCode(''), null);
  assert.equal(parseVersionCode('abc'), null);
  assert.equal(parseVersionCode(0), null);
  assert.equal(parseVersionCode(undefined), null);
});

test('gate: hard below min, soft below latest, none otherwise', () => {
  assert.equal(gateFor(3, cfg(4, 4)), 'hard');
  assert.equal(gateFor(4, cfg(4, 5)), 'soft');
  assert.equal(gateFor(5, cfg(4, 5)), 'none');
  assert.equal(gateFor(9, cfg(4, 5)), 'none');
  // live values today: min 0, latest 3 -> v1.2.0 (code 3) sees nothing
  assert.equal(gateFor(3, cfg(0, 3)), 'none');
  // unknown running version never gates
  assert.equal(gateFor(null, cfg(99, 99)), 'none');
  assert.equal(gateFor(3, null), 'none');
});

test('normalise: defaults, clamps, store url whitelist, changelog cleanup', () => {
  assert.deepEqual(normaliseAppConfig(null), DEFAULT_APP_CONFIG);
  const c = normaliseAppConfig({
    minVersionCode: 5,
    latestVersionCode: 2, // below min -> raised to min
    storeUrl: 'https://evil.example/app',
    storeDeepLink: 'javascript:alert(1)',
    changelog: ['  • چت روان‌تر  ', '', 42, 'x'.repeat(400)],
  });
  assert.equal(c.minVersionCode, 5);
  assert.equal(c.latestVersionCode, 5);
  assert.equal(c.storeUrl, DEFAULT_STORE_URL);
  assert.equal(c.storeDeepLink, DEFAULT_STORE_DEEP_LINK);
  assert.equal(c.changelog.length, 2);
  assert.equal(c.changelog[0], 'چت روان‌تر');
  assert.ok(c.changelog[1].length <= 140);
  // partial update keeps the base values
  const base = normaliseAppConfig({ minVersionCode: 0, latestVersionCode: 3, changelog: ['الف'], title: 'تیتر' });
  const next = normaliseAppConfig({ minVersionCode: 4 }, base);
  assert.equal(next.minVersionCode, 4);
  assert.equal(next.latestVersionCode, 4);
  assert.deepEqual(next.changelog, ['الف']);
  assert.equal(next.title, 'تیتر');
});

test('fail-open: no fetch and no cache never blocks', () => {
  assert.deepEqual(resolveGateDecision(3, null, null, NOW), { kind: 'none', config: null, from: 'none' });
});

test('fail-open: offline + cached soft is not shown, cached hard only while fresh', () => {
  const soft = { config: cfg(0, 4), etag: '"a"', fetchedAt: NOW - 1000 };
  assert.equal(resolveGateDecision(3, null, soft, NOW).kind, 'none');
  const hard = { config: cfg(4, 4), etag: '"b"', fetchedAt: NOW - 1000 };
  const d = resolveGateDecision(3, null, hard, NOW);
  assert.equal(d.kind, 'hard');
  assert.equal(d.from, 'cache');
  const stale = { ...hard, fetchedAt: NOW - BLOCKED_CACHE_MAX_AGE_MS - 1 };
  assert.equal(resolveGateDecision(3, null, stale, NOW).kind, 'none');
  // clock went backwards / future timestamp: do not trust it
  assert.equal(resolveGateDecision(3, null, { ...hard, fetchedAt: NOW + 60_000 }, NOW).kind, 'none');
});

test('server answer wins over cache (can un-block)', () => {
  const hard = { config: cfg(4, 4), etag: '"b"', fetchedAt: NOW - 1000 };
  const d = resolveGateDecision(3, cfg(0, 3), hard, NOW);
  assert.equal(d.kind, 'none');
  assert.equal(d.from, 'server');
});

test('soft card shows once per latest version', () => {
  const d = resolveGateDecision(3, cfg(0, 4), null, NOW);
  assert.equal(shouldShowSoft(d, null), true);
  assert.equal(shouldShowSoft(d, 4), false);
  assert.equal(shouldShowSoft(resolveGateDecision(3, cfg(0, 5), null, NOW), 4), true);
  assert.equal(shouldShowSoft(resolveGateDecision(3, cfg(4, 4), null, NOW), null), false); // hard, not soft
});

test('cache round trip + garbage tolerance', () => {
  const st = memoryStorage();
  writeCachedAppConfig(st, { config: cfg(2, 3), etag: '"e"', fetchedAt: NOW });
  const back = readCachedAppConfig(st)!;
  assert.equal(back.config.minVersionCode, 2);
  assert.equal(back.etag, '"e"');
  assert.equal(back.fetchedAt, NOW);
  assert.equal(readCachedAppConfig(memoryStorage({ [APP_CONFIG_CACHE_KEY]: '{bad' })), null);
  assert.equal(readCachedAppConfig(memoryStorage({ [APP_CONFIG_CACHE_KEY]: '{"config":{}}' })), null);
  assert.equal(readCachedAppConfig(null), null);
  writeSoftDismissed(st, 4);
  assert.equal(readSoftDismissed(st), 4);
  assert.equal(readSoftDismissed(memoryStorage()), null);
});
