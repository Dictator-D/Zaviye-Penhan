import test from 'node:test';
import assert from 'node:assert/strict';
import { MYSTERY_CASES } from '../data/cases';
import {
  askInterrogator,
  parseInterrogationReply,
  parseVerdictReply,
  postJsonWithBudget,
} from './aiClient';
import {
  __setInboxStateForTests,
  applyLocalRead,
  emptyInboxState,
  mergeSyncPage,
  parseSyncResponse,
  syncInbox,
  unreadCount,
  type InboxState,
} from './notificationInbox';
import { cloudSnapshotFingerprint } from './cloudAccount';
import { createInitialPlayerState } from '../logic/gameRules';

const jsonResponse = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });

/* ----------------------------------------------------------------- AI client */

test('a stalled response body cannot keep the chat thinking: the budget covers the body', async () => {
  const fetcher = (async (_url: string, init?: RequestInit) => {
    // headers arrive, body never finishes until aborted
    const body = new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  const t0 = Date.now();
  const out = await postJsonWithBudget({ url: 'https://x/api', body: {}, budgetMs: 900, fetcher });
  assert.equal(out, null);
  assert.ok(Date.now() - t0 < 2000, 'returned at the deadline');
});

test('a fast network error is retried once with the same body (same clientMsgId)', async () => {
  const bodies: string[] = [];
  let calls = 0;
  const fetcher = (async (_url: string, init?: RequestInit) => {
    calls++;
    bodies.push(String(init?.body));
    if (calls === 1) throw new TypeError('Failed to fetch');
    return jsonResponse({ verdict: 'yes', hint: 'ok', source: 'gemini' });
  }) as typeof fetch;
  const out = await postJsonWithBudget({
    url: 'https://x/api',
    body: { clientMsgId: 'q_abc_123' },
    budgetMs: 9000,
    fetcher,
  });
  assert.equal(calls, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(out, { verdict: 'yes', hint: 'ok', source: 'gemini' });
});

test('server errors and off-schema replies fall back to the offline judge (a reply always arrives)', async () => {
  const caseItem = MYSTERY_CASES[0];
  const r502 = await askInterrogator(caseItem, 'آیا مرد کچل بود؟', 'live', {
    fetcher: (async () => jsonResponse({ error: 'AI_UNAVAILABLE' }, { status: 502 })) as typeof fetch,
  });
  assert.equal(r502.source, 'offline');
  const bad = await askInterrogator(caseItem, 'آیا مرد کچل بود؟', 'live', {
    fetcher: (async () => jsonResponse({ verdict: 'maybe' })) as typeof fetch,
  });
  assert.equal(bad.source, 'offline');
  const good = await askInterrogator(caseItem, 'آیا مرد کچل بود؟', 'live', {
    clientMsgId: 'q_test_0001',
    fetcher: (async (_u: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body));
      assert.equal(sent.clientMsgId, 'q_test_0001');
      return jsonResponse({ verdict: 'yes', hint: '  ردپا  روشن است ', source: 'gemini', id: 'srv-1', serverTime: 5 });
    }) as typeof fetch,
  });
  assert.equal(good.verdict, 'yes');
  assert.equal(good.hint, 'ردپا روشن است');
  assert.equal(good.id, 'srv-1');
});

test('reply parsers accept the v1 shape and the new envelope, reject junk', () => {
  assert.equal(parseInterrogationReply({ verdict: 'no', source: 'gemini' })?.hint, undefined);
  assert.equal(parseInterrogationReply(null), null);
  assert.equal(parseInterrogationReply({ verdict: 1 }), null);
  assert.equal(parseVerdictReply({ solved: true, warmth: 'cold', feedback: 'x' })?.warmth, 'solved');
  assert.equal(parseVerdictReply({ solved: 'true' }), null);
});

test('cloud sync fingerprint ignores the timestamp but sees gameplay changes', () => {
  const s = createInitialPlayerState();
  const a = cloudSnapshotFingerprint(s);
  assert.equal(cloudSnapshotFingerprint({ ...s }), a);
  assert.notEqual(cloudSnapshotFingerprint({ ...s, coins: s.coins + 1 }), a);
});

/* ----------------------------------------------------------------- inbox */

const page = (items: unknown[], nextSince: string | null, nextSinceId = 0, hasMore = false) =>
  parseSyncResponse({ items, next_since: nextSince, next_since_id: nextSinceId, has_more: hasMore })!;

const N = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'system',
  title: `پیام ${id}`,
  body: 'متن',
  payload: {},
  broadcast: true,
  created_at: new Date(Date.UTC(2026, 11, 9, 10, id)).toISOString(),
  expires_at: null,
  deleted: false,
  read: false,
  ...extra,
});

test('first sync only sets the badge; later new items produce a preview', () => {
  const now = Date.UTC(2026, 11, 9, 12);
  const s0 = emptyInboxState();
  const first = mergeSyncPage(s0, page([N(1), N(2)], '2026-12-09T10:02:00.123456+00:00', 2), now);
  assert.equal(first.fresh.length, 0, 'no preview storm for old items');
  assert.equal(unreadCount(first.state, now), 2);
  assert.equal(first.state.items[0].id, 2, 'newest first');
  assert.equal(first.state.cursor?.since, '2026-12-09T10:02:00.123456+00:00', 'exact µs cursor kept');

  const second = mergeSyncPage(first.state, page([N(3, { kind: 'coin' })], '2026-12-09T10:03:00.000001+00:00', 3), now);
  assert.deepEqual(second.fresh.map((n) => n.id), [3]);
  assert.equal(second.state.items[0].kind, 'coin');
});

test('tombstones, expiry and local reads are honoured', () => {
  const now = Date.UTC(2026, 11, 9, 12);
  let s: InboxState = mergeSyncPage(emptyInboxState(), page([N(1), N(2), N(3)], 'c1', 3), now).state;
  s = applyLocalRead(s, [2], false);
  assert.equal(unreadCount(s, now), 2);
  // server re-sends #2 unread (anon has no server read state) + deletes #1 + #3 expired
  s = mergeSyncPage(
    s,
    page([N(2), { id: 1, deleted: true }, N(3, { expires_at: '2026-12-09T11:00:00Z' })], 'c2', 3),
    now
  ).state;
  assert.deepEqual(s.items.map((n) => n.id), [2]);
  assert.equal(s.items[0].read, true, 'local read survives a re-sync');
  assert.equal(applyLocalRead(s, 'all', true).pendingReads.length, 0, 'nothing unread to queue');
});

test('signed-out sync uses the Worker with ETag/304 and shares one in-flight request', async () => {
  __setInboxStateForTests(emptyInboxState());
  const seen: Array<{ url: string; inm: string | null }> = [];
  let call = 0;
  const fetcher = (async (url: string, init?: RequestInit) => {
    call++;
    const headers = new Headers(init?.headers);
    seen.push({ url, inm: headers.get('If-None-Match') });
    await new Promise((r) => setTimeout(r, 20));
    if (call === 1) {
      return jsonResponse(
        { items: [N(5)], next_since: '2026-12-09T10:05:00.5+00:00', next_since_id: 5, has_more: false },
        { headers: { ETag: '"nb-1"' } }
      );
    }
    return new Response(null, { status: 304, headers: { ETag: '"nb-1"' } });
  }) as typeof fetch;

  const [a, b] = await Promise.all([syncInbox(null, fetcher), syncInbox(null, fetcher)]);
  assert.equal(call, 1, 'concurrent syncs share one request');
  assert.equal(a, b);
  await syncInbox(null, fetcher);
  assert.equal(call, 2);
  assert.match(seen[1].url, /since=2026-12-09T10%3A05%3A00\.5%2B00%3A00&since_id=5/);
  assert.equal(seen[1].inm, '"nb-1"');
  __setInboxStateForTests(null);
});
