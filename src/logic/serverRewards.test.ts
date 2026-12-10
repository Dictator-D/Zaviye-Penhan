import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SERVER_WHEEL_REFUSAL_FA,
  interpretChestRpc,
  interpretWheelRpc,
  withFallbackTimeout,
} from './serverRewards';
import { LUCKY_WHEEL_SLICES, computeTargetWheelRotation, getSliceIndexAtPointer } from './luckyWheel';
import { DAILY_CHEST_REWARDS } from '../data/cases';
import { randomId } from './rewards';

const migration = readFileSync(new URL('../../supabase/migrations/014_server_rewards.sql', import.meta.url), 'utf8');
const cfg = JSON.parse(migration.split("values ('srv_rewards', '")[1].split("'::jsonb)")[0]) as {
  chest_rewards: number[];
  wheel_slices: { i: number; kind: string; amount: number; w: number }[];
  wheel_cooldown_s: number;
};

test('server prize table (014) = app wheel table: same index, kind, amount, weight', () => {
  assert.equal(cfg.wheel_slices.length, LUCKY_WHEEL_SLICES.length);
  for (const s of LUCKY_WHEEL_SLICES) {
    const srv = cfg.wheel_slices[s.index];
    assert.deepEqual([srv.i, srv.kind, srv.amount, srv.w], [s.index, s.kind, s.amount, s.weight], s.id);
  }
});

test('server chest cycle (014) = app DAILY_CHEST_REWARDS; wheel cooldown 6 h', () => {
  assert.deepEqual(cfg.chest_rewards, [...DAILY_CHEST_REWARDS]);
  assert.equal(cfg.wheel_cooldown_s, 6 * 3600);
});

test('chest RPC: ok / already_claimed / everything else falls back', () => {
  assert.deepEqual(interpretChestRpc({ ok: true, day: 4, coins: 50, next_reset_at: 1796934600000 }, null), {
    status: 'ok', day: 4, coins: 50, nextResetAt: 1796934600000,
  });
  assert.deepEqual(interpretChestRpc({ ok: true, day: 4, coins: 50, duplicate: true }, null).status, 'ok');
  assert.deepEqual(interpretChestRpc({ ok: false, error: 'already_claimed', day: 2, next_reset_at: 5 }, null), {
    status: 'already_claimed', day: 2, nextResetAt: 5,
  });
  for (const [data, err] of [
    [null, null],
    [{ ok: false, error: 'disabled' }, null],
    [{ ok: false, error: 'restricted' }, null],
    [{ ok: false, error: 'not_authenticated' }, null],
    [{ ok: true, day: 9, coins: 50 }, null],
    [{ ok: true, day: 3, coins: 5000 }, null],
    [{ ok: true, day: 3, coins: 40 }, { message: 'Service temporarily unavailable', code: 'PGRST000' }],
    [{ code: 'ZP423', message: 'locked' }, null],
    ['oops', null],
  ] as const) {
    assert.equal(interpretChestRpc(data, err).status, 'fallback', JSON.stringify(data));
  }
});

test('wheel RPC: ok carries the server slice; refusals; bad answers fall back', () => {
  assert.deepEqual(interpretWheelRpc({ ok: true, slice: 11, kind: 'jackpot', amount: 150, next_free_at: 9 }, null), {
    status: 'ok', sliceIndex: 11, nextFreeAt: 9,
  });
  assert.deepEqual(interpretWheelRpc({ ok: false, error: 'cooldown', next_free_at: 123 }, null), {
    status: 'refused', reason: 'cooldown', nextFreeAt: 123,
  });
  assert.equal(interpretWheelRpc({ ok: false, error: 'bonus_used' }, null).status, 'refused');
  assert.equal(interpretWheelRpc({ ok: false, error: 'daily_limit' }, null).status, 'refused');
  for (const data of [{ ok: true, slice: 12 }, { ok: true, slice: -1 }, { ok: true, slice: 2.5 }, { ok: false, error: 'disabled' },
    { ok: false, error: 'bad_mode' }, null]) {
    assert.equal(interpretWheelRpc(data, null).status, 'fallback', JSON.stringify(data));
  }
  assert.equal(interpretWheelRpc({ ok: true, slice: 3 }, { message: 'x' }).status, 'fallback');
  for (const k of ['cooldown', 'bonus_used', 'daily_limit'] as const) assert.ok(SERVER_WHEEL_REFUSAL_FA[k].length > 5);
});

test('wheel lands exactly on every server-picked slice', () => {
  for (const s of LUCKY_WHEEL_SLICES) {
    for (const start of [0, 17, 359, 1234.5]) {
      const target = computeTargetWheelRotation(start, s.index, 6);
      assert.equal(getSliceIndexAtPointer(target), s.index);
    }
  }
});

test('withFallbackTimeout: value, timeout and rejection', async () => {
  assert.equal(await withFallbackTimeout(Promise.resolve('srv'), 'fb', 50), 'srv');
  assert.equal(await withFallbackTimeout(new Promise<string>(() => {}), 'fb', 20), 'fb');
  assert.equal(await withFallbackTimeout(Promise.reject(new Error('net')), 'fb', 50), 'fb');
});

test('claim keys from randomId satisfy the server key format', () => {
  for (let i = 0; i < 50; i++) assert.match(randomId(), /^[A-Za-z0-9_-]{8,64}$/);
});
