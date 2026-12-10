/**
 * Account & Cloud Save Service — Supabase Auth (Continue with Google) + Postgres.
 *
 * Progress (coins, level, stars, cases) is stored per Google account in the
 * `game_saves` table (row-level security: a player can only read/write their own row).
 * Rewards (100-coin account bonus, 80-coin referrals) are created ONLY on the
 * server by SQL functions and claimed once, so they cannot be duplicated.
 */

import type { Session } from '@supabase/supabase-js';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import { getNativeDeviceId } from '../native/androidBridges';
import { getDetectiveRank, toPersianDigits } from '../logic/gameRules';
import type { CaseProgress, DailyChestState, PlayerState } from '../types/game';
import { flushCoinSpends, flushPurchaseReceipts } from './rewardsApi';
import { reportIntegrity } from './integrity';

/** Anti-cheat schema marker: saves with acv >= 1 are clamped server-side to the coin ceiling. */
export const CLOUD_SAVE_ACV = 1;

export const ACCOUNT_LINK_BONUS_COINS = 100;
export const REFERRAL_BONUS_COINS = 80;
export const ACCOUNT_SESSION_STORAGE_KEY = 'zavieh_penhan_account_session_v1';

export interface CloudAccountSession {
  userId: string;
  email: string;
  displayName: string;
  inviteCode: string;
  mode: 'cloud';
  lastSyncedAt: number;
}

export interface CloudSaveSnapshot {
  coins: number;
  xp: number;
  level: number;
  solvedStages: number[];
  stars: Record<number, number>;
  cases: Record<number, CaseProgress>;
  activeCaseId: number;
  hearts: number;
  freeClueVouchers: number;
  bonusWheelTickets: number;
  dailyChest: DailyChestState;
  accountLinkBonusClaimed: boolean;
  updatedAt: number;
  /** anti-cheat schema version (v1.3.0+); absent in v1.2.0 saves */
  acv?: number;
}

export type AccountAuthResult =
  | {
      ok: true;
      session: CloudAccountSession;
      restoredSnapshot?: CloudSaveSnapshot;
      isNewAccount: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export type CloudSyncResult =
  | {
      ok: true;
      syncedAt: number;
      mode: 'cloud';
      /** coins in the uploaded snapshot and what the server stored (lower = clamped) */
      uploadedCoins?: number;
      serverCoins?: number;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Converts Persian/Arabic numerals to standard ASCII digits and strips formatting characters.
 */
export function normalizePhoneDigits(raw: string): string {
  const persianZero = 0x06f0;
  const arabicZero = 0x0660;
  let out = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code >= persianZero && code <= persianZero + 9) {
      out += String(code - persianZero);
    } else if (code >= arabicZero && code <= arabicZero + 9) {
      out += String(code - arabicZero);
    } else if (ch >= '0' && ch <= '9') {
      out += ch;
    }
  }
  return out;
}

/**
 * Strict Iranian mobile number validation: exactly 11 digits starting with "09".
 */
export function validateIranianMobile(
  raw: string
): { ok: true; phone: string } | { ok: false; error: string } {
  const digits = normalizePhoneDigits(raw);
  if (!digits) {
    return { ok: false, error: 'لطفاً شماره موبایل خود را وارد کن.' };
  }
  if (!/^09\d{9}$/.test(digits)) {
    return {
      ok: false,
      error: 'شماره موبایل باید ۱۱ رقم باشد و با ۰۹ شروع شود (مثل ۰۹۱۲۳۴۵۶۷۸۹).',
    };
  }
  return { ok: true, phone: digits };
}

/**
 * Strict password validation: minimum 6 characters.
 */
export function validateAccountPassword(
  password: string
): { ok: true } | { ok: false; error: string } {
  if (!password || password.length < 6) {
    return { ok: false, error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.' };
  }
  return { ok: true };
}

/**
 * Masks an 11-digit Iranian mobile number for display inside Profile & Settings.
 * Example: "09123456789" -> "۰۹۱۲***۶۷۸۹"
 */
export function maskIranianMobile(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 11) return toPersianDigits(digits);
  return toPersianDigits(`${digits.slice(0, 4)}***${digits.slice(-4)}`);
}

/**
 * Builds the complete serializable Cloud Save snapshot containing all progression data.
 */
export function buildCloudSaveSnapshot(
  state: PlayerState,
  nowMs: number = Date.now()
): CloudSaveSnapshot {
  const rank = getDetectiveRank(state.xp);
  const solvedStages: number[] = [];
  const stars: Record<number, number> = {};

  for (const [idStr, prog] of Object.entries(state.cases)) {
    const id = Number(idStr);
    if (!Number.isInteger(id) || !prog) continue;
    if (prog.solved) {
      solvedStages.push(id);
    }
    if (prog.stars > 0) {
      stars[id] = prog.stars;
    }
  }

  return {
    coins: state.coins,
    xp: state.xp,
    level: rank.level,
    solvedStages: solvedStages.sort((a, b) => a - b),
    stars,
    cases: state.cases,
    activeCaseId: state.activeCaseId,
    hearts: state.hearts,
    freeClueVouchers: state.freeClueVouchers,
    bonusWheelTickets: state.bonusWheelTickets,
    dailyChest: state.dailyChest,
    accountLinkBonusClaimed: state.accountLinkBonusClaimed,
    updatedAt: nowMs,
    acv: CLOUD_SAVE_ACV,
  };
}

/**
 * Merges a cloud snapshot cleanly into the active local PlayerState on login.
 */
export function mergeCloudSnapshotIntoPlayerState(
  localState: PlayerState,
  snapshot: CloudSaveSnapshot
): PlayerState {
  return {
    ...localState,
    coins: typeof snapshot.coins === 'number' ? Math.max(0, snapshot.coins) : localState.coins,
    xp: typeof snapshot.xp === 'number' ? Math.max(0, snapshot.xp) : localState.xp,
    activeCaseId:
      typeof snapshot.activeCaseId === 'number'
        ? snapshot.activeCaseId
        : localState.activeCaseId,
    hearts:
      typeof snapshot.hearts === 'number'
        ? Math.max(0, Math.min(localState.maxHearts, snapshot.hearts))
        : localState.hearts,
    freeClueVouchers:
      typeof snapshot.freeClueVouchers === 'number'
        ? Math.max(0, snapshot.freeClueVouchers)
        : localState.freeClueVouchers,
    bonusWheelTickets:
      typeof snapshot.bonusWheelTickets === 'number'
        ? Math.max(0, snapshot.bonusWheelTickets)
        : localState.bonusWheelTickets,
    dailyChest: snapshot.dailyChest
      ? { ...localState.dailyChest, ...snapshot.dailyChest }
      : localState.dailyChest,
    cases: snapshot.cases ? { ...localState.cases, ...snapshot.cases } : localState.cases,
    accountLinkBonusClaimed:
      Boolean(localState.accountLinkBonusClaimed) || Boolean(snapshot.accountLinkBonusClaimed),
  };
}


export function maskEmail(email: string): string {
  const [user, domain] = (email || '').split('@');
  if (!domain) return email || '';
  const visible = user.length <= 2 ? user.slice(0, 1) : user.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function loadAccountSession(): CloudAccountSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudAccountSession>;
    if (!parsed.userId) return null; // old phone/password sessions are dropped
    return {
      userId: parsed.userId,
      email: parsed.email || '',
      displayName: parsed.displayName || '',
      inviteCode: parsed.inviteCode || '',
      mode: 'cloud',
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveAccountSession(session: CloudAccountSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(ACCOUNT_SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ACCOUNT_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage errors cleanly
  }
}

const WEB_DEVICE_KEY = 'zavieh_penhan_device_id_v1';
/** Lock answer of the anti-tamper gate (HTTP 423, message account_locked): the server's lock text, else null. */
export function lockMessageFrom(err: unknown): string | null {
  const e = err as { message?: string; details?: string | null } | null;
  if (!e || e.message !== 'account_locked') return null;
  try {
    const d = e.details ? (JSON.parse(e.details) as { message?: string }) : null;
    return d?.message || 'حساب شما قفل شده است.';
  } catch {
    return 'حساب شما قفل شده است.';
  }
}

export async function getDeviceId(): Promise<string> {
  const native = await getNativeDeviceId();
  if (native) return native;
  try {
    let id = window.localStorage.getItem(WEB_DEVICE_KEY);
    if (!id) {
      id = `web_${crypto.randomUUID()}`;
      window.localStorage.setItem(WEB_DEVICE_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

const NOT_CONFIGURED_FA = 'ورود با گوگل هنوز روی سرور فعال نشده است.';
const NETWORK_FA = 'اتصال به سرور ذخیره ابری برقرار نشد؛ وضعیت اینترنت را بررسی کن.';

/** Starts "Continue with Google". On Android this opens the system browser and
 * returns to the app through the ir.zaviyepenhan.game://auth-callback deep link. */
export async function startGoogleSignIn(): Promise<{ ok: true } | { ok: false; error: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: NOT_CONFIGURED_FA };
  try {
    const { Capacitor } = await import('@capacitor/core');
    const native = Capacitor.isNativePlatform();
    const redirectTo = native ? NATIVE_AUTH_REDIRECT : window.location.origin + window.location.pathname;
    const { data, error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: native, queryParams: { prompt: 'select_account' } },
    });
    if (error) return { ok: false, error: NETWORK_FA };
    if (native && data?.url) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: data.url, presentationStyle: 'popover' });
    }
    return { ok: true };
  } catch {
    return { ok: false, error: NETWORK_FA };
  }
}

export const NATIVE_AUTH_REDIRECT = 'ir.zaviyepenhan.game://auth-callback';

/** Handles the deep link the OAuth flow returns to (PKCE code exchange). */
export async function handleAuthDeepLink(url: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !url.startsWith(NATIVE_AUTH_REDIRECT)) return false;
  try {
    const { Browser } = await import('@capacitor/browser');
    Browser.close().catch(() => {});
  } catch {
    // ignore
  }
  const query = url.split('?')[1]?.split('#')[0] ?? '';
  const code = new URLSearchParams(query).get('code');
  if (!code) return false;
  const { error } = await sb.auth.exchangeCodeForSession(code);
  return !error;
}

/** Builds the app session after Supabase signs the player in, creates the profile
 * (and the server-side one-time 100-coin bonus) and loads the stored progress. */
export async function completeSignIn(session: Session): Promise<AccountAuthResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: NOT_CONFIGURED_FA };
  try {
    const deviceId = await getDeviceId();
    const { data: prof, error: profErr } = await sb.rpc('zp_ensure_profile', { p_device: deviceId || null });
    if (profErr) return { ok: false, error: lockMessageFrom(profErr) ?? NETWORK_FA };
    void reportIntegrity(true);
    const { data: saveRow } = await sb
      .from('game_saves')
      .select('save_data')
      .eq('user_id', session.user.id)
      .maybeSingle();
    const meta = (session.user.user_metadata || {}) as Record<string, string>;
    const appSession: CloudAccountSession = {
      userId: session.user.id,
      email: session.user.email || '',
      displayName: meta.full_name || meta.name || '',
      inviteCode: (prof as { invite_code?: string } | null)?.invite_code || '',
      mode: 'cloud',
      lastSyncedAt: Date.now(),
    };
    saveAccountSession(appSession);
    const restored = (saveRow?.save_data as CloudSaveSnapshot | undefined) ?? undefined;
    return { ok: true, session: appSession, restoredSnapshot: restored, isNewAccount: !restored };
  } catch {
    return { ok: false, error: NETWORK_FA };
  }
}

/**
 * Background sync bookkeeping: the debounced effect in App fires on every gameplay change,
 * but most changes (e.g. a heart timer tick, lastActiveAt) do not change the saved snapshot.
 * Identical snapshots are not uploaded again, and concurrent calls share one request
 * (the newest state is uploaded once the in-flight request finishes).
 */
let lastUploaded: { userId: string; fingerprint: string } | null = null;
let inFlight: Promise<CloudSyncResult> | null = null;
let queued: { session: CloudAccountSession; state: PlayerState } | null = null;

export function cloudSnapshotFingerprint(state: PlayerState): string {
  const { updatedAt: _ignored, ...rest } = buildCloudSaveSnapshot(state, 0);
  return JSON.stringify(rest);
}

/** test helper */
export function __resetCloudSyncDedupeForTests(): void {
  lastUploaded = null;
  inFlight = null;
  queued = null;
}

export async function syncCloudProgress(
  session: CloudAccountSession,
  state: PlayerState,
  options: { force?: boolean } = {}
): Promise<CloudSyncResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: NOT_CONFIGURED_FA };

  const fingerprint = cloudSnapshotFingerprint(state);
  if (
    !options.force &&
    lastUploaded &&
    lastUploaded.userId === session.userId &&
    lastUploaded.fingerprint === fingerprint
  ) {
    return { ok: true, syncedAt: session.lastSyncedAt, mode: 'cloud' };
  }
  if (inFlight) {
    queued = { session, state };
    return inFlight;
  }

  const run = async (): Promise<CloudSyncResult> => {
    // Server ledger first: verified purchases and reported spends keep the save ceiling honest.
    // While a Myket receipt is still unverified the save waits (it would be clamped otherwise).
    try {
      const pending = await flushPurchaseReceipts();
      await flushCoinSpends();
      if (pending > 0) return { ok: false, error: 'خرید اخیرت هنوز با سرور تأیید نشده؛ همگام‌سازی کمی بعد انجام می‌شود.' };
    } catch {
      // ignore: the save itself is still attempted
    }
    const now = Date.now();
    const snapshot = buildCloudSaveSnapshot(state, now);
    const starsTotal = Object.values(snapshot.stars).reduce((a, b) => a + (Number(b) || 0), 0);
    try {
      const { data, error } = await sb
        .from('game_saves')
        .upsert({
          user_id: session.userId,
          save_data: snapshot,
          coins: snapshot.coins,
          level: snapshot.level,
          stars_total: starsTotal,
          solved_count: snapshot.solvedStages.length,
          updated_at: new Date(now).toISOString(),
        })
        .select('coins')
        .maybeSingle();
      if (error) return { ok: false, error: lockMessageFrom(error) ?? 'همگام‌سازی ابری انجام نشد؛ کمی بعد دوباره تلاش کن.' };
      const serverCoins = typeof (data as { coins?: unknown } | null)?.coins === 'number'
        ? (data as { coins: number }).coins
        : snapshot.coins;
      lastUploaded = { userId: session.userId, fingerprint };
      saveAccountSession({ ...session, lastSyncedAt: now });
      return { ok: true, syncedAt: now, mode: 'cloud', uploadedCoins: snapshot.coins, serverCoins };
    } catch {
      return { ok: false, error: 'اتصال اینترنت برای همگام‌سازی ابری در دسترس نیست.' };
    }
  };

  inFlight = run();
  try {
    return await inFlight;
  } finally {
    inFlight = null;
    const next = queued;
    queued = null;
    if (next) syncCloudProgress(next.session, next.state).catch(() => {});
  }
}

export interface CoinGrantClaim {
  total: number;
  reasons: string[];
  friendsJoined: number;
  friendsSolved: number;
  referralCoins: number;
}

/** Collects every server-side reward that is due (exactly once). */
export async function claimServerCoinGrants(): Promise<CoinGrantClaim | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('zp_claim_coin_grants');
    if (error || !data) return null;
    const d = data as Record<string, unknown>;
    return {
      total: Number(d.total) || 0,
      reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : [],
      friendsJoined: Number(d.friends_joined) || 0,
      friendsSolved: Number(d.friends_solved) || 0,
      referralCoins: Number(d.referral_coins) || 0,
    };
  } catch {
    return null;
  }
}

const REFERRAL_ERRORS_FA: Record<string, string> = {
  not_authenticated: 'برای ثبت کد دعوت اول از تنظیمات با حساب گوگل وارد شو.',
  no_profile: 'برای ثبت کد دعوت اول از تنظیمات با حساب گوگل وارد شو.',
  already_redeemed: 'تو قبلاً یک کد دعوت ثبت کرده‌ای؛ هر حساب فقط یک بار می‌تواند کد دعوت بزند.',
  too_late: 'کد دعوت فقط تا ۷ روز بعد از ساخت حساب قابل ثبت است.',
  invalid_code: 'کد دعوت نامعتبر است.',
  own_code: 'نمی‌توانی کد دعوت خودت را ثبت کنی.',
  same_device: 'کد دعوت روی همان گوشی صاحب کد قابل استفاده نیست.',
  device_used: 'روی این گوشی قبلاً کد دعوت ثبت شده است.',
  inviter_limit: 'سقف دعوت صاحب این کد برای امروز پر شده؛ بعداً امتحان کن.',
};

export async function redeemReferralOnServer(
  code: string
): Promise<{ ok: true; reward: number } | { ok: false; error: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: NOT_CONFIGURED_FA };
  try {
    const deviceId = await getDeviceId();
    const { data, error } = await sb.rpc('zp_redeem_referral', {
      p_code: code.trim().toUpperCase(),
      p_device: deviceId || null,
    });
    if (error || !data) return { ok: false, error: NETWORK_FA };
    const d = data as { ok?: boolean; reward?: number; error?: string };
    if (!d.ok) return { ok: false, error: REFERRAL_ERRORS_FA[d.error || ''] || 'ثبت کد دعوت انجام نشد.' };
    return { ok: true, reward: Number(d.reward) || REFERRAL_BONUS_COINS };
  } catch {
    return { ok: false, error: NETWORK_FA };
  }
}

export async function logoutCloudAccount(): Promise<void> {
  saveAccountSession(null);
  const sb = getSupabase();
  if (sb) await sb.auth.signOut().catch(() => {});
}

export { isSupabaseConfigured };
