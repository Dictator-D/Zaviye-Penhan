import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAppVersionGate, fetchAppConfig } from './appVersionGate';
import { APP_CONFIG_CACHE_KEY, readCachedAppConfig } from '../logic/forceUpdate';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
  };
}
const NOW = 1_800_000_000_000;
const jsonRes = (body: unknown, etag = '"x1"') =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ETag: etag } });

test('fetch: 200 is cached with its ETag, 304 reuses the cache', async () => {
  const st = memoryStorage();
  const d1 = await checkAppVersionGate({
    current: 3,
    storage: st,
    now: NOW,
    fetchImpl: async () => jsonRes({ minVersionCode: 4, latestVersionCode: 4, changelog: ['الف'] }),
  });
  assert.equal(d1.kind, 'hard');
  assert.equal(readCachedAppConfig(st)!.etag, '"x1"');

  let sentEtag: string | null = null;
  const d2 = await checkAppVersionGate({
    current: 3,
    storage: st,
    now: NOW + 5000,
    fetchImpl: async (_u, init) => {
      sentEtag = (init?.headers as Record<string, string>)['If-None-Match'];
      return new Response(null, { status: 304 });
    },
  });
  assert.equal(sentEtag, '"x1"');
  assert.equal(d2.kind, 'hard');
  assert.equal(readCachedAppConfig(st)!.fetchedAt, NOW + 5000);
});

test('fail-open: network error, 500 and timeout never block without a fresh hard cache', async () => {
  for (const impl of [
    async () => {
      throw new TypeError('offline');
    },
    async () => new Response('boom', { status: 500 }),
    async () => new Response('not json', { status: 200 }),
  ]) {
    const d = await checkAppVersionGate({ current: 3, storage: memoryStorage(), now: NOW, fetchImpl: impl as never });
    assert.equal(d.kind, 'none');
  }
  // hanging request is aborted by the timeout
  const hang = (_u: string, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
  assert.equal(await fetchAppConfig(null, NOW, hang, 'https://x.invalid/api/app/config', 30), null);
});

test('offline with a fresh cached hard gate stays blocked; with a stale one it opens', async () => {
  const cached = JSON.stringify({ config: { minVersionCode: 4, latestVersionCode: 4 }, etag: '"x"', fetchedAt: NOW - 60_000 });
  const offline = async () => {
    throw new TypeError('offline');
  };
  const fresh = await checkAppVersionGate({ current: 3, storage: memoryStorage({ [APP_CONFIG_CACHE_KEY]: cached }), now: NOW, fetchImpl: offline });
  assert.equal(fresh.kind, 'hard');
  const stale = await checkAppVersionGate({
    current: 3,
    storage: memoryStorage({ [APP_CONFIG_CACHE_KEY]: cached }),
    now: NOW + 25 * 3600_000,
    fetchImpl: offline,
  });
  assert.equal(stale.kind, 'none');
  // a 304 without any cache is treated as a failure (fail open)
  const d = await checkAppVersionGate({ current: 3, storage: memoryStorage(), now: NOW, fetchImpl: async () => new Response(null, { status: 304 }) });
  assert.equal(d.kind, 'none');
});
