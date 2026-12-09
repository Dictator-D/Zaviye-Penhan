/**
 * Client side of the server-controlled update gate (see docs/force-update.md).
 *
 * checkAppVersionGate() asks the Worker (GET /api/app/config, ETag/304, 4 s timeout),
 * caches the answer in localStorage and returns the decision. It never throws and never
 * blocks on failure: see resolveGateDecision() in src/logic/forceUpdate.ts.
 */
import { CLOUD_API_BASE_URL } from '../config/cloudConfig';
import {
  type AppVersionConfig,
  type CachedAppConfig,
  type GateDecision,
  type KeyValueStorage,
  normaliseAppConfig,
  parseVersionCode,
  readCachedAppConfig,
  resolveGateDecision,
  writeCachedAppConfig,
} from '../logic/forceUpdate';

export const APP_CONFIG_URL = `${CLOUD_API_BASE_URL.replace(/\/+$/, '')}/api/app/config`;
const FETCH_TIMEOUT_MS = 4000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Fetch the config. Returns the fresh cache entry, or null when the server could not be reached. */
export async function fetchAppConfig(
  cached: CachedAppConfig | null,
  now: number,
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
  url = APP_CONFIG_URL,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<CachedAppConfig | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const headers: Record<string, string> = {};
    if (cached?.etag) headers['If-None-Match'] = cached.etag;
    const res = await fetchImpl(url, { headers, signal: ctrl?.signal, cache: 'no-cache' });
    if (res.status === 304 && cached) return { ...cached, fetchedAt: now };
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    const config: AppVersionConfig = normaliseAppConfig(body);
    return { config, etag: res.headers.get('ETag'), fetchedAt: now };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** One full check: cache -> network -> decision. Writes the cache on success. */
export async function checkAppVersionGate(opts: {
  current: number | null;
  storage: KeyValueStorage | null;
  now?: number;
  fetchImpl?: FetchLike;
  url?: string;
}): Promise<GateDecision> {
  const now = opts.now ?? Date.now();
  const cached = readCachedAppConfig(opts.storage);
  const fresh = await fetchAppConfig(cached, now, opts.fetchImpl, opts.url);
  if (fresh) writeCachedAppConfig(opts.storage, fresh);
  return resolveGateDecision(opts.current, fresh?.config ?? null, cached, now);
}

/** Decision from the cache alone (used for the first paint, before the network answers). */
export function cachedGateDecision(current: number | null, storage: KeyValueStorage | null, now = Date.now()): GateDecision {
  return resolveGateDecision(current, null, readCachedAppConfig(storage), now);
}

/** Build-time versionCode (vite define from android/app/build.gradle). */
export function buildTimeVersionCode(): number | null {
  try {
    return parseVersionCode(typeof __APP_VERSION_CODE__ !== 'undefined' ? __APP_VERSION_CODE__ : '');
  } catch {
    return null;
  }
}

/**
 * The running app's versionCode: the native one on Android (App.getInfo().build), else the
 * build-time constant. Unknown -> null, which never gates.
 */
export async function getRunningVersionCode(): Promise<number | null> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { App: CapApp } = await import('@capacitor/app');
      const info = await CapApp.getInfo();
      const native = parseVersionCode(info?.build);
      if (native !== null) return native;
    }
  } catch {
    // fall through to the build constant
  }
  return buildTimeVersionCode();
}
