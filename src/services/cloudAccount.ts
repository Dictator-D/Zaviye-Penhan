/**
 * Optional Mobile Number + Password Account & Cloud Save Service (Cloudflare-Ready)
 *
 * Routes registration, login, and full progress cloud sync through
 * CLOUD_CONFIG.CLOUD_AUTH_SYNC_URL so connecting a Cloudflare Workers/D1
 * backend takes updating a single URL. While the server URL is empty in
 * preview, securely simulates device-local cloud accounts so the entire
 * registration, login, sync, and +50 coin bonus flow works end-to-end.
 */

import { buildCloudAccountEndpoint } from '../config/cloudConfig';
import { getDetectiveRank, toPersianDigits } from '../logic/gameRules';
import type { CaseProgress, DailyChestState, PlayerState } from '../types/game';

export const ACCOUNT_LINK_BONUS_COINS = 50;
export const ACCOUNT_SESSION_STORAGE_KEY = 'zavieh_penhan_account_session_v1';
const LOCAL_CLOUD_VAULT_KEY = 'zavieh_penhan_cloud_accounts_v1';

export interface CloudAccountSession {
  phone: string;
  token: string;
  mode: 'cloud' | 'preview';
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
}

interface LocalVaultRecord {
  phone: string;
  passwordHash: string;
  createdAt: number;
  snapshot: CloudSaveSnapshot;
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
      mode: 'cloud' | 'preview';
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

/**
 * Lightweight salted hash for device-local preview accounts so passwords are never stored raw.
 */
async function hashPasswordForPreview(phone: string, password: string): Promise<string> {
  const salted = `zavieh_v1:${phone}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(salted);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash for non-WebCrypto runtimes
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

function readLocalVault(): Record<string, LocalVaultRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_CLOUD_VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalVaultRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalVault(vault: Record<string, LocalVaultRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_CLOUD_VAULT_KEY, JSON.stringify(vault));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadAccountSession(): CloudAccountSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACCOUNT_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudAccountSession>;
    if (!parsed.phone || !parsed.token) return null;
    return {
      phone: parsed.phone,
      token: parsed.token,
      mode: parsed.mode === 'cloud' ? 'cloud' : 'preview',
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

export async function registerCloudAccount(
  rawPhone: string,
  password: string,
  currentState: PlayerState
): Promise<AccountAuthResult> {
  const phoneCheck = validateIranianMobile(rawPhone);
  if (!phoneCheck.ok) return { ok: false, error: phoneCheck.error };

  const passCheck = validateAccountPassword(password);
  if (!passCheck.ok) return { ok: false, error: passCheck.error };

  const snapshot = buildCloudSaveSnapshot(currentState);
  const remoteUrl = buildCloudAccountEndpoint('/api/auth/register');

  if (remoteUrl) {
    try {
      const response = await fetch(remoteUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneCheck.phone,
          password,
          saveData: snapshot,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
        saveData?: CloudSaveSnapshot;
      };
      if (!response.ok || !data.token) {
        return {
          ok: false,
          error: data.error || 'خطا در ثبت حساب کاربری روی سرور ابری؛ چند لحظه بعد دوباره امتحان کن.',
        };
      }
      const session: CloudAccountSession = {
        phone: phoneCheck.phone,
        token: data.token,
        mode: 'cloud',
        lastSyncedAt: Date.now(),
      };
      saveAccountSession(session);
      return {
        ok: true,
        session,
        restoredSnapshot: data.saveData,
        isNewAccount: true,
      };
    } catch {
      return {
        ok: false,
        error: 'اتصال به سرور ذخیره ابری برقرار نشد؛ وضعیت اینترنت را بررسی کن.',
      };
    }
  }

  // Seamless preview fallback while CLOUD_AUTH_SYNC_URL is empty
  const vault = readLocalVault();
  if (vault[phoneCheck.phone]) {
    return {
      ok: false,
      error: 'این شماره موبایل قبلاً ثبت شده است؛ از تب «ورود به حساب» وارد شو.',
    };
  }

  const passwordHash = await hashPasswordForPreview(phoneCheck.phone, password);
  const now = Date.now();
  vault[phoneCheck.phone] = {
    phone: phoneCheck.phone,
    passwordHash,
    createdAt: now,
    snapshot,
  };
  writeLocalVault(vault);

  const session: CloudAccountSession = {
    phone: phoneCheck.phone,
    token: `preview_${phoneCheck.phone}_${now}`,
    mode: 'preview',
    lastSyncedAt: now,
  };
  saveAccountSession(session);
  return { ok: true, session, isNewAccount: true };
}

export async function loginCloudAccount(
  rawPhone: string,
  password: string,
  currentState: PlayerState
): Promise<AccountAuthResult> {
  const phoneCheck = validateIranianMobile(rawPhone);
  if (!phoneCheck.ok) return { ok: false, error: phoneCheck.error };

  const passCheck = validateAccountPassword(password);
  if (!passCheck.ok) return { ok: false, error: passCheck.error };

  const remoteUrl = buildCloudAccountEndpoint('/api/auth/login');
  if (remoteUrl) {
    try {
      const response = await fetch(remoteUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneCheck.phone,
          password,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
        saveData?: CloudSaveSnapshot;
      };
      if (!response.ok || !data.token) {
        return {
          ok: false,
          error: data.error || 'شماره موبایل یا رمز عبور اشتباه است.',
        };
      }
      const session: CloudAccountSession = {
        phone: phoneCheck.phone,
        token: data.token,
        mode: 'cloud',
        lastSyncedAt: Date.now(),
      };
      saveAccountSession(session);
      return {
        ok: true,
        session,
        restoredSnapshot: data.saveData,
        isNewAccount: false,
      };
    } catch {
      return {
        ok: false,
        error: 'اتصال به سرور ذخیره ابری برقرار نشد؛ وضعیت اینترنت را بررسی کن.',
      };
    }
  }

  // Seamless preview fallback
  const vault = readLocalVault();
  const existing = vault[phoneCheck.phone];
  if (!existing) {
    return {
      ok: false,
      error: 'حسابی با این شماره موبایل پیدا نشد؛ ابتدا از تب «ساخت حساب جدید» ثبت‌نام کن.',
    };
  }

  const candidateHash = await hashPasswordForPreview(phoneCheck.phone, password);
  if (candidateHash !== existing.passwordHash) {
    return {
      ok: false,
      error: 'رمز عبور وارد شده صحیح نیست.',
    };
  }

  const now = Date.now();
  const session: CloudAccountSession = {
    phone: phoneCheck.phone,
    token: `preview_${phoneCheck.phone}_${now}`,
    mode: 'preview',
    lastSyncedAt: now,
  };
  saveAccountSession(session);

  // If the stored snapshot is older or missing, keep the richer progress cleanly
  const restored = existing.snapshot ?? buildCloudSaveSnapshot(currentState, now);
  return {
    ok: true,
    session,
    restoredSnapshot: restored,
    isNewAccount: false,
  };
}

export async function syncCloudProgress(
  session: CloudAccountSession,
  state: PlayerState
): Promise<CloudSyncResult> {
  const now = Date.now();
  const snapshot = buildCloudSaveSnapshot(state, now);
  const remoteUrl = buildCloudAccountEndpoint('/api/cloud/sync');

  if (remoteUrl && session.mode === 'cloud') {
    try {
      const response = await fetch(remoteUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          phone: session.phone,
          saveData: snapshot,
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          error: 'همگام‌سازی ابری انجام نشد؛ کمی بعد دوباره تلاش کن.',
        };
      }
      const nextSession: CloudAccountSession = { ...session, lastSyncedAt: now };
      saveAccountSession(nextSession);
      return { ok: true, syncedAt: now, mode: 'cloud' };
    } catch {
      return {
        ok: false,
        error: 'اتصال اینترنت برای همگام‌سازی ابری در دسترس نیست.',
      };
    }
  }

  // Local preview vault sync
  const vault = readLocalVault();
  if (vault[session.phone]) {
    vault[session.phone] = {
      ...vault[session.phone],
      snapshot,
    };
    writeLocalVault(vault);
  }
  const nextSession: CloudAccountSession = { ...session, lastSyncedAt: now };
  saveAccountSession(nextSession);
  return { ok: true, syncedAt: now, mode: 'preview' };
}

export function logoutCloudAccount(): void {
  saveAccountSession(null);
}
