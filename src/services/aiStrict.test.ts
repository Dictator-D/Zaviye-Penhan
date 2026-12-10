/** 1.3.3: AI questions — device id for the server allowance, non-AI cases stay offline, strict replies render bare. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MYSTERY_CASES } from '../data/cases';

const { setClientContext } = await import('./supabaseClient');
const { askInterrogator, parseInterrogationReply } = await import('./aiClient');

test('question carries the hashed install id; strict reply has no hint text', async () => {
  setClientContext(7, 'dev_abc123456');
  let sent: Record<string, unknown> | null = null;
  const fetcher = (async (_u: string, init: { body: string }) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ verdict: 'no', hint: '', source: 'gemini', clientMsgId: 'm1' }), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await askInterrogator(MYSTERY_CASES[0], 'آیا باران می‌بارید؟', 'live', { clientMsgId: 'm1', fetcher });
  assert.equal(sent!.device, 'dev_abc123456');
  assert.equal(r.verdict, 'no');
  assert.equal(r.hint, undefined);
});

test('a case marked aiInterrogation:false never calls the server', async () => {
  let called = false;
  const fetcher = (async () => {
    called = true;
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  const r = await askInterrogator({ ...MYSTERY_CASES[0], aiInterrogation: false }, 'آیا باران می‌بارید؟', 'live', { fetcher });
  assert.equal(called, false);
  assert.equal(r.source, 'offline');
});

test('server cap (429) or unknown case (404) falls back to the offline judge', async () => {
  for (const status of [429, 404]) {
    const fetcher = (async () => new Response('{"error":"QUESTION_CAP"}', { status })) as unknown as typeof fetch;
    const r = await askInterrogator(MYSTERY_CASES[0], 'آیا باران می‌بارید؟', 'live', { fetcher });
    assert.equal(r.source, 'offline');
  }
  assert.equal(parseInterrogationReply({ verdict: 'close' })?.verdict, 'close'); // old server label still renders
});
