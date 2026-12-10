/**
 * Force-update / "update available" gate (Stage 6).
 *
 * Pure logic shared by the app and the Worker (worker/src/index.ts imports normaliseAppConfig),
 * so the server validates exactly what the client understands. No DOM / Capacitor in here.
 *
 *   running versionCode <  minVersionCode                       -> 'hard'  (blocking, no dismiss)
 *   minVersionCode <= running < latestVersionCode               -> 'soft'  (dismissible, once per version)
 *   otherwise                                                   -> 'none'
 *
 * Fail-open: a failed / offline fetch never blocks the game. Only a cached config that itself says
 * "blocked" and is fresher than 24 h is honoured while offline (see resolveGateDecision).
 */

export const DEFAULT_STORE_URL = 'https://myket.ir/app/ir.zaviyepenhan.game';
export const DEFAULT_STORE_DEEP_LINK = 'myket://details?id=ir.zaviyepenhan.game';
export const MAX_CHANGELOG_ITEMS = 12;
export const MAX_CHANGELOG_ITEM_CHARS = 140;
/** A cached "blocked" answer is trusted offline for this long. */
export const BLOCKED_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface AppVersionConfig {
  /** Hard gate: builds with a lower versionCode cannot play until they update. 0 = off. */
  minVersionCode: number;
  /** Soft gate: builds below this see a dismissible "update available" card once per version. */
  latestVersionCode: number;
  latestVersionName: string;
  /** Web store page (fallback). */
  storeUrl: string;
  /** Myket app deep link, tried first on Android. */
  storeDeepLink: string;
  /** Hard-gate texts. */
  title: string;
  message: string;
  /** Soft ("update available") texts. */
  softTitle: string;
  softMessage: string;
  /** What is new in the latest version, shown as an ordered bullet list. */
  changelog: string[];
  updatedAt: string | null;
  /**
   * 1.3.3: explicit store-publish flag kept on the server (admin PUT). release.json's version is
   * announced (latestVersionCode / name / changelog) only once this is >= its versionCode or
   * release.json itself says storePublished: true. Older apps ignore this field.
   */
  publishedVersionCode: number;
}

export const DEFAULT_APP_CONFIG: AppVersionConfig = {
  minVersionCode: 0,
  latestVersionCode: 0,
  latestVersionName: '',
  storeUrl: DEFAULT_STORE_URL,
  storeDeepLink: DEFAULT_STORE_DEEP_LINK,
  title: 'نسخه جدید «زاویه پنهان» رسید!',
  message: 'کارآگاه! برای ادامه بازی باید نسخه جدید رو از مایکت نصب کنی. پیشرفت و سکه‌هات سر جاشون می‌مونن.',
  softTitle: 'آپدیت تازه آماده‌ست',
  softMessage: 'نسخه جدید بازی توی مایکت منتظرته؛ سریع‌تر، روان‌تر و با کلی چیز تازه.',
  changelog: [],
  updatedAt: null,
  publishedVersionCode: 0,
};

export type GateKind = 'hard' | 'soft' | 'none';

function toCode(v: unknown, fallback: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(2_100_000_000, Math.floor(n)));
}

function toText(v: unknown, fallback: string, max: number): string {
  if (typeof v !== 'string') return fallback;
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) return fallback;
  return s.length > max ? s.slice(0, max).trim() : s;
}

/** Only https:// store pages (myket.ir) are accepted, so a bad PUT cannot point players anywhere odd. */
function toStoreUrl(v: unknown): string {
  if (typeof v !== 'string') return DEFAULT_STORE_URL;
  try {
    const u = new URL(v.trim());
    if (u.protocol === 'https:' && (u.hostname === 'myket.ir' || u.hostname.endsWith('.myket.ir'))) return u.toString();
  } catch {
    // fall through
  }
  return DEFAULT_STORE_URL;
}

function toDeepLink(v: unknown): string {
  if (typeof v === 'string' && /^myket:\/\/[A-Za-z0-9/?=&._-]{1,200}$/.test(v.trim())) return v.trim();
  return DEFAULT_STORE_DEEP_LINK;
}

export function normaliseChangelog(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.replace(/^[\s\-•●▪◦*]+/, '').replace(/\s+/g, ' ').trim();
    if (!s) continue;
    out.push(s.length > MAX_CHANGELOG_ITEM_CHARS ? `${s.slice(0, MAX_CHANGELOG_ITEM_CHARS - 1).trim()}…` : s);
    if (out.length >= MAX_CHANGELOG_ITEMS) break;
  }
  return out;
}

/** Turns any JSON (server KV value, cached copy, admin PUT body) into a safe config. */
export function normaliseAppConfig(raw: unknown, base: AppVersionConfig = DEFAULT_APP_CONFIG): AppVersionConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const minVersionCode = toCode(r.minVersionCode, base.minVersionCode);
  const latestVersionCode = Math.max(minVersionCode, toCode(r.latestVersionCode, base.latestVersionCode));
  return {
    minVersionCode,
    latestVersionCode,
    latestVersionName: toText(r.latestVersionName, base.latestVersionName, 32),
    storeUrl: 'storeUrl' in r ? toStoreUrl(r.storeUrl) : base.storeUrl,
    storeDeepLink: 'storeDeepLink' in r ? toDeepLink(r.storeDeepLink) : base.storeDeepLink,
    title: toText(r.title, base.title, 80),
    message: toText(r.message, base.message, 320),
    softTitle: toText(r.softTitle, base.softTitle, 80),
    softMessage: toText(r.softMessage, base.softMessage, 320),
    changelog: 'changelog' in r ? normaliseChangelog(r.changelog) : [...base.changelog],
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt.slice(0, 40) : base.updatedAt,
    publishedVersionCode: toCode(r.publishedVersionCode, base.publishedVersionCode ?? 0),
  };
}

/* ----------------------------------------------------------------------------
 * 1.3.3: release.json (repo root) is the single source of the newest version's info:
 * versionCode, versionName, changelog, store link, message, storePublished.
 * The Worker merges it into /api/app/config ONLY after the store publish (never before),
 * and it never touches minVersionCode: the hard gate stays a manual admin decision.
 * -------------------------------------------------------------------------- */
export interface ReleaseInfo {
  versionCode: number;
  versionName: string;
  storePublished: boolean;
  storeUrl: string;
  storeDeepLink: string;
  message: string;
  changelog: string[];
}

export function normaliseRelease(raw: unknown): ReleaseInfo | null {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!r) return null;
  const versionCode = toCode(r.versionCode, 0);
  const versionName = toText(r.versionName, '', 32);
  if (versionCode <= 0 || !/^\d+\.\d+\.\d+$/.test(versionName)) return null;
  return {
    versionCode,
    versionName,
    storePublished: r.storePublished === true,
    storeUrl: 'storeUrl' in r ? toStoreUrl(r.storeUrl) : DEFAULT_STORE_URL,
    storeDeepLink: 'storeDeepLink' in r ? toDeepLink(r.storeDeepLink) : DEFAULT_STORE_DEEP_LINK,
    message: toText(r.message, '', 320),
    changelog: normaliseChangelog(r.changelog),
  };
}

export function isReleasePublished(release: ReleaseInfo, config: AppVersionConfig): boolean {
  return release.storePublished || (config.publishedVersionCode ?? 0) >= release.versionCode;
}

/**
 * The config players see: the stored (admin) config, plus release.json's version info once that
 * version is published on the store and newer than what the config already announces.
 * minVersionCode, titles and the hard-gate message are never changed here.
 */
export function applyRelease(config: AppVersionConfig, release: ReleaseInfo | null): AppVersionConfig {
  if (!release || !isReleasePublished(release, config)) return config;
  if (release.versionCode <= config.latestVersionCode) return config;
  return {
    ...config,
    latestVersionCode: release.versionCode,
    latestVersionName: release.versionName,
    storeUrl: release.storeUrl,
    storeDeepLink: release.storeDeepLink,
    softMessage: release.message || config.softMessage,
    changelog: release.changelog.length ? release.changelog : config.changelog,
  };
}

/** Parses a versionCode reported by the platform ("3", 3, "" ...). Unknown -> null (never gate). */
export function parseVersionCode(v: unknown): number | null {
  const n = typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v.trim())) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

export function compareVersionCodes(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

export function gateFor(current: number | null, config: AppVersionConfig | null): GateKind {
  if (!config || current === null) return 'none';
  if (config.minVersionCode > 0 && compareVersionCodes(current, config.minVersionCode) < 0) return 'hard';
  if (config.latestVersionCode > 0 && compareVersionCodes(current, config.latestVersionCode) < 0) return 'soft';
  return 'none';
}

export interface CachedAppConfig {
  config: AppVersionConfig;
  etag: string | null;
  /** ms epoch of the last successful server answer (200 or 304). */
  fetchedAt: number;
}

export interface GateDecision {
  kind: GateKind;
  config: AppVersionConfig | null;
  /** Where the decision came from. */
  from: 'server' | 'cache' | 'none';
}

/**
 * fetched = config from a successful request this time (null = failed / offline).
 * Online: the server answer wins (it can also UN-block).
 * Offline: only a fresh (< 24 h) cached config that says "hard" is honoured; everything else fails open.
 */
export function resolveGateDecision(
  current: number | null,
  fetched: AppVersionConfig | null,
  cached: CachedAppConfig | null,
  now: number
): GateDecision {
  if (fetched) return { kind: gateFor(current, fetched), config: fetched, from: 'server' };
  if (cached && now - cached.fetchedAt >= 0 && now - cached.fetchedAt < BLOCKED_CACHE_MAX_AGE_MS) {
    if (gateFor(current, cached.config) === 'hard') return { kind: 'hard', config: cached.config, from: 'cache' };
  }
  return { kind: 'none', config: null, from: 'none' };
}

/** Soft card: shown once per latestVersionCode (dismissedFor = last version the player closed it for). */
export function shouldShowSoft(decision: GateDecision, dismissedFor: number | null): boolean {
  if (decision.kind !== 'soft' || !decision.config) return false;
  return dismissedFor === null || dismissedFor < decision.config.latestVersionCode;
}

/* ---- local cache (localStorage-shaped storage so it is testable in node) ---- */
export const APP_CONFIG_CACHE_KEY = 'zavieh_penhan_app_config_v1';
export const SOFT_DISMISS_KEY = 'zavieh_penhan_update_soft_dismissed_v1';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readCachedAppConfig(storage: KeyValueStorage | null | undefined): CachedAppConfig | null {
  try {
    const raw = storage?.getItem(APP_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<CachedAppConfig>;
    if (!p || typeof p.fetchedAt !== 'number' || !Number.isFinite(p.fetchedAt)) return null;
    return { config: normaliseAppConfig(p.config), etag: typeof p.etag === 'string' ? p.etag : null, fetchedAt: p.fetchedAt };
  } catch {
    return null;
  }
}

export function writeCachedAppConfig(storage: KeyValueStorage | null | undefined, entry: CachedAppConfig): void {
  try {
    storage?.setItem(APP_CONFIG_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // storage full / unavailable: the gate still works from memory
  }
}

export function readSoftDismissed(storage: KeyValueStorage | null | undefined): number | null {
  try {
    return parseVersionCode(storage?.getItem(SOFT_DISMISS_KEY) ?? '');
  } catch {
    return null;
  }
}

export function writeSoftDismissed(storage: KeyValueStorage | null | undefined, versionCode: number): void {
  try {
    storage?.setItem(SOFT_DISMISS_KEY, String(versionCode));
  } catch {
    // ignore
  }
}
