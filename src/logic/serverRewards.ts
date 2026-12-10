/**
 * 1.3.2 — server-picked daily chest + lucky wheel (Supabase RPCs zp_claim_daily_chest / zp_spin_wheel, migration 014).
 *
 * Pure helpers (no I/O) so the decisions are unit-tested:
 *  - interpretChestRpc / interpretWheelRpc turn an RPC answer into ok | refused | fallback
 *  - 'fallback' = anything that is not a definitive server answer (offline, timeout, 5xx, lock, disabled, missing RPC):
 *    the app then keeps its local behaviour (coins are bounded by the server save guard as before).
 */
import { WHEEL_SLICE_COUNT } from './luckyWheel';

export const SERVER_REWARD_TIMEOUT_MS = 4000;

export type ServerWheelMode = 'free' | 'video_bonus' | 'ticket' | 'coins';

export type ServerChestResult =
  | { status: 'ok'; day: number; coins: number; nextResetAt: number }
  | { status: 'already_claimed'; day: number; nextResetAt: number }
  | { status: 'fallback' };

export type ServerWheelRefusal = 'cooldown' | 'bonus_used' | 'daily_limit';

export type ServerWheelResult =
  | { status: 'ok'; sliceIndex: number; nextFreeAt: number }
  | { status: 'refused'; reason: ServerWheelRefusal; nextFreeAt: number }
  | { status: 'fallback' };

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const asMs = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function interpretChestRpc(data: unknown, error: unknown): ServerChestResult {
  if (error || !data || typeof data !== 'object') return { status: 'fallback' };
  const d = data as Record<string, unknown>;
  if (d.ok === true && isInt(d.day) && d.day >= 1 && d.day <= 7 && isInt(d.coins) && d.coins >= 0 && d.coins <= 1000) {
    return { status: 'ok', day: d.day, coins: d.coins, nextResetAt: asMs(d.next_reset_at) };
  }
  if (d.ok === false && d.error === 'already_claimed' && isInt(d.day) && d.day >= 1 && d.day <= 7) {
    return { status: 'already_claimed', day: d.day, nextResetAt: asMs(d.next_reset_at) };
  }
  return { status: 'fallback' };
}

export function interpretWheelRpc(data: unknown, error: unknown): ServerWheelResult {
  if (error || !data || typeof data !== 'object') return { status: 'fallback' };
  const d = data as Record<string, unknown>;
  if (d.ok === true && isInt(d.slice) && d.slice >= 0 && d.slice < WHEEL_SLICE_COUNT) {
    return { status: 'ok', sliceIndex: d.slice, nextFreeAt: asMs(d.next_free_at) };
  }
  if (d.ok === false && (d.error === 'cooldown' || d.error === 'bonus_used' || d.error === 'daily_limit')) {
    return { status: 'refused', reason: d.error, nextFreeAt: asMs(d.next_free_at) };
  }
  return { status: 'fallback' };
}

/** Resolves to `fallback` when `p` does not settle within `ms` (or rejects). */
export function withFallbackTimeout<T>(p: Promise<T>, fallback: T, ms: number = SERVER_REWARD_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(fallback);
      }
    }, ms);
    p.then(
      (v) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(v);
        }
      },
      () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      }
    );
  });
}

export const SERVER_WHEEL_REFUSAL_FA: Record<ServerWheelRefusal, string> = {
  cooldown: 'چرخش رایگان گردونه هنوز آماده نیست؛ زمان چرخش بعدی به‌روز شد.',
  bonus_used: 'چرخش جایزه‌ی این نوبت قبلاً استفاده شده است.',
  daily_limit: 'سقف چرخش‌های امروز پر شده؛ فردا دوباره امتحان کن.',
};

export const SERVER_CHEST_ALREADY_CLAIMED_FA = 'صندوق امروز را قبلاً باز کرده‌ای؛ فردا دوباره سر بزن.';
