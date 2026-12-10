import { soundEngine } from '../audio/soundEngine';

/**
 * Unified Ad Network Bridge & Placement Manager (Tapsell / Adivery / Myket-Ready)
 *
 * Strictly ZERO banner ads anywhere.
 * All rewarded and interstitial placements route through this single hub so
 * attaching a real native Android/WebView SDK later requires zero UI edits.
 */

export type AdPlacementKey =
  | 'rewarded_shop_coins'
  | 'rewarded_double_chest'
  | 'rewarded_wheel_bonus_spin'
  | 'rewarded_focus_refill'
  | 'rewarded_skip_case'
  | 'interstitial_post_case';

export interface NativeAdResult {
  completed: boolean;
  reason?: 'completed' | 'dismissed_early' | 'load_failed' | 'offline';
}

export interface ExternalAdBridge {
  showRewardedAd: (placementKey: AdPlacementKey) => Promise<NativeAdResult>;
  showInterstitialAd?: (placementKey: AdPlacementKey) => Promise<NativeAdResult>;
}

export type AdBridgeMode = 'preview' | 'native';

export const INTERSTITIAL_MIN_COOLDOWN_MS = 4 * 60 * 1000; // 4 minutes
// Gentle pacing: at most 4 between-case interstitials per day, none right after
// the player chose to watch a rewarded ad, and none ever for paying players.
export const INTERSTITIAL_DAILY_CAP = 4;
export const REWARDED_GRACE_MS = 5 * 60 * 1000;
const INTERSTITIAL_DAY_KEY = 'zavieh_penhan_interstitial_day_v1';
const LAST_REWARDED_KEY = 'zavieh_penhan_last_rewarded_v1';
export const PAID_PLAYER_KEY = 'zavieh_penhan_paid_player_v1';

function readNum(key: string): number {
  if (typeof window === 'undefined') return 0;
  try { const n = Number(window.localStorage.getItem(key)); return Number.isFinite(n) ? n : 0; } catch { return 0; }
}
function writeStr(key: string, v: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(key, v); } catch { /* ignore */ }
}
function todayKey(nowMs: number): string { return new Date(nowMs).toISOString().slice(0, 10); }
function interstitialsShownToday(nowMs: number): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(INTERSTITIAL_DAY_KEY) || '';
    const [day, count] = raw.split('|');
    return day === todayKey(nowMs) ? Number(count) || 0 : 0;
  } catch { return 0; }
}
function bumpInterstitialsToday(nowMs: number): void {
  writeStr(INTERSTITIAL_DAY_KEY, `${todayKey(nowMs)}|${interstitialsShownToday(nowMs) + 1}`);
}
export function markRewardedWatched(nowMs: number = Date.now()): void { writeStr(LAST_REWARDED_KEY, String(nowMs)); }
export function markPaidPlayer(): void { writeStr(PAID_PLAYER_KEY, '1'); }
export function isInterstitialPacingOk(nowMs: number = Date.now()): boolean {
  if (readNum(PAID_PLAYER_KEY) === 1) return false;
  if (interstitialsShownToday(nowMs) >= INTERSTITIAL_DAILY_CAP) return false;
  const lastRewarded = readNum(LAST_REWARDED_KEY);
  if (lastRewarded > 0 && nowMs - lastRewarded < REWARDED_GRACE_MS) return false;
  return true;
}
export const INTERSTITIAL_MIN_STAGE_ID = 3; // Never on Stage 1 or Stage 2
export const AD_FAILURE_TOAST_FA =
  'تبلیغ کامل دیده نشد یا در دسترس نیست؛ چند لحظه بعد دوباره امتحان کن';

const INTERSTITIAL_STORAGE_KEY = 'zavieh_penhan_last_interstitial_v1';

export function getAttachedNativeAdBridge(): ExternalAdBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    ZaviehAdBridge?: ExternalAdBridge;
    TapsellBridge?: ExternalAdBridge;
    AdiveryBridge?: ExternalAdBridge;
    AndroidAdBridge?: ExternalAdBridge;
  };
  const bridge =
    win.ZaviehAdBridge ?? win.TapsellBridge ?? win.AdiveryBridge ?? win.AndroidAdBridge ?? null;
  if (bridge && typeof bridge.showRewardedAd === 'function') {
    return bridge;
  }
  return null;
}

export function getAdBridgeMode(): AdBridgeMode {
  return getAttachedNativeAdBridge() ? 'native' : 'preview';
}

export function getAdBridgeStatusLabelFa(): string {
  return getAdBridgeMode() === 'native'
    ? 'وضعیت تبلیغات: متصل به شبکه تبلیغاتی'
    : 'وضعیت تبلیغات: حالت پیش‌نمایش';
}

export function canShowPostCaseInterstitial(
  caseId: number,
  lastShownAt: number,
  nowMs: number = Date.now()
): boolean {
  if (caseId < INTERSTITIAL_MIN_STAGE_ID) return false;
  if (lastShownAt > 0 && nowMs - lastShownAt < INTERSTITIAL_MIN_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export function loadLastInterstitialTimestamp(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(INTERSTITIAL_STORAGE_KEY);
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function saveLastInterstitialTimestamp(ts: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INTERSTITIAL_STORAGE_KEY, String(ts));
  } catch {
    // Ignore storage error
  }
}

export interface RewardedAdDispatchOutcome {
  action: 'open_preview' | 'completed_native' | 'failed';
  errorMessage?: string;
}

/**
 * Unified Rewarded Ad Dispatcher:
 * - Honors Creator Panel `simulateFailure` toggle cleanly.
 * - Checks offline state when a native bridge is attached.
 * - If native ad bridge exists, invokes it and strictly verifies `completed === true`.
 * - If no native bridge exists (browser preview), returns `{ action: 'open_preview' }`
 *   so the UI opens the clean 15-second Rewarded Video preview overlay.
 */
export async function requestRewardedAd(
  placementKey: Exclude<AdPlacementKey, 'interstitial_post_case'>,
  options: { simulateFailure?: boolean } = {}
): Promise<RewardedAdDispatchOutcome> {
  if (options.simulateFailure) {
    // Brief realistic loading delay before reporting failure
    await new Promise((r) => setTimeout(r, 420));
    return { action: 'failed', errorMessage: AD_FAILURE_TOAST_FA };
  }

  const nativeBridge = getAttachedNativeAdBridge();
  if (nativeBridge) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { action: 'failed', errorMessage: AD_FAILURE_TOAST_FA };
    }
    try {
      const res = await soundEngine.withMusicPausedForAd(() => nativeBridge.showRewardedAd(placementKey));
      if (res && res.completed === true) {
        markRewardedWatched();
        return { action: 'completed_native' };
      }
      return { action: 'failed', errorMessage: AD_FAILURE_TOAST_FA };
    } catch {
      return { action: 'failed', errorMessage: AD_FAILURE_TOAST_FA };
    }
  }

  // Browser preview fallback: clean 15-second rewarded preview
  return { action: 'open_preview' };
}

/**
 * Silent Optional Interstitial Hook:
 * Fires ONLY after completing Stage 3+ and obeys strict 4-minute cooldown.
 * Fails silently when no native bridge is attached or offline.
 */
export async function triggerPostCaseInterstitialIfEligible(
  caseId: number,
  options: { simulateFailure?: boolean; nowMs?: number } = {}
): Promise<boolean> {
  const nowMs = options.nowMs ?? Date.now();
  const lastShown = loadLastInterstitialTimestamp();
  if (!canShowPostCaseInterstitial(caseId, lastShown, nowMs) || !isInterstitialPacingOk(nowMs)) {
    return false;
  }
  if (options.simulateFailure) {
    return false;
  }

  const nativeBridge = getAttachedNativeAdBridge();
  if (!nativeBridge?.showInterstitialAd) {
    // Record cooldown timestamp cleanly in preview without interrupting gameplay
    saveLastInterstitialTimestamp(nowMs);
    return false;
  }

  try {
    const bridge = nativeBridge;
    await soundEngine.withMusicPausedForAd(() => bridge.showInterstitialAd!('interstitial_post_case'));
    saveLastInterstitialTimestamp(nowMs);
    bumpInterstitialsToday(nowMs);
    return true;
  } catch {
    return false;
  }
}
