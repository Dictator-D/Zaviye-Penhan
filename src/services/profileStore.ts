/**
 * 1.3.3 player profile store: local first (instant, works offline), synced to the Supabase profile
 * (migration 016) when signed in.
 *
 *  - saveProfile(): when signed in + online the server answers first (name rules / uniqueness), so the editor can
 *    show "taken" without saving a name the server refuses; offline / server trouble saves locally as `dirty`
 *    and a later sync pushes it.
 *  - syncProfile(): debounced push of a dirty local profile; pullProfile(): merge after sign-in / app start.
 *  - Photos: cropped square + compressed to 256 px WebP (JPEG fallback) < 60 KB before saving or uploading,
 *    in an idle callback / off the input handler; uploaded to Storage avatars/<uid>/avatar.webp.
 */
import { useSyncExternalStore } from 'react';
import { SUPABASE_CONFIG } from '../config/cloudConfig';
import { getSupabase } from './supabaseClient';
import {
  EMPTY_PROFILE,
  PHOTO_MAX_BYTES,
  PHOTO_SIZE_PX,
  PROFILE_SERVER_ERRORS_FA,
  centreSquare,
  dataUrlBytes,
  isPresetAvatarId,
  mergeProfiles,
  nameProblem,
  NAME_PROBLEM_FA,
  parseNameCharge,
  parseServerProfile,
  serverAvatarFor,
  type AvatarChoice,
  type LocalProfile,
} from '../logic/profile';

const PROFILE_KEY = 'zavieh_penhan_profile_v1';
const SYNC_DEBOUNCE_MS = 1500;
const RPC_TIMEOUT_MS = 9000;

let current: LocalProfile = load();
const listeners = new Set<() => void>();

function load(): LocalProfile {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(PROFILE_KEY) : null;
    if (!raw) return { ...EMPTY_PROFILE };
    const p = JSON.parse(raw) as Partial<LocalProfile>;
    let avatar: AvatarChoice = { kind: 'default' };
    const a = p.avatar as AvatarChoice | undefined;
    if (a?.kind === 'preset' && isPresetAvatarId(a.id)) avatar = a;
    else if (a?.kind === 'photo' && typeof a.dataUrl === 'string' && /^(data:image\/(webp|jpeg);base64,|https:\/\/)/.test(a.dataUrl)) avatar = a;
    return {
      name: typeof p.name === 'string' ? p.name.slice(0, 40) : '',
      avatar,
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : 0,
      dirty: p.dirty === true,
      lastError: null,
    };
  } catch {
    return { ...EMPTY_PROFILE };
  }
}

function commit(next: LocalProfile): void {
  current = next;
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...next, lastError: undefined }));
  } catch {
    // storage full: keep it in memory for this session
  }
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // a listener must never break the store
    }
  }
}

export function getProfile(): LocalProfile {
  return current;
}

export function subscribeProfile(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLocalProfile(): LocalProfile {
  return useSyncExternalStore(subscribeProfile, getProfile, getProfile);
}

/* ---------------------------------------------------------------------------------------------- */

async function session(): Promise<{ uid: string } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    const s = data.session;
    return s?.access_token && s.user?.id ? { uid: s.user.id } : null;
  } catch {
    return null;
  }
}

function online(): boolean {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      }
    );
  });
}

export function photoUrlFor(path: string, v: number): string {
  return `${SUPABASE_CONFIG.URL}/storage/v1/object/public/avatars/${path}?v=${v}`;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',', 2);
  const type = /data:([^;]+)/.exec(head)?.[1] ?? 'image/webp';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

type RpcAnswer = { kind: 'ok'; data: unknown } | { kind: 'refused'; error: string } | { kind: 'network' };

async function uploadPhotoIfLocal(uid: string, avatar: AvatarChoice): Promise<'ok' | 'network'> {
  if (avatar.kind !== 'photo' || !avatar.dataUrl.startsWith('data:')) return 'ok';
  const sb = getSupabase();
  if (!sb) return 'network';
  const blob = dataUrlToBlob(avatar.dataUrl);
  const res = await withTimeout(
    sb.storage.from('avatars').upload(`${uid}/avatar.webp`, blob, { upsert: true, contentType: blob.type, cacheControl: '3600' }),
    15000,
    { data: null, error: new Error('timeout') } as never
  );
  return (res as { error: unknown }).error ? 'network' : 'ok';
}

async function pushToServer(name: string, avatar: AvatarChoice, payNonce: string | null = null): Promise<RpcAnswer> {
  const sb = getSupabase();
  const s = await session();
  if (!sb || !s || !online()) return { kind: 'network' };
  if ((await uploadPhotoIfLocal(s.uid, avatar)) === 'network') return { kind: 'network' };
  const res = await withTimeout(
    sb.rpc('zp_set_profile', {
      p_name: name || null,
      p_avatar: serverAvatarFor(avatar),
      p_client_ts: Date.now(),
      ...(payNonce ? { p_pay_nonce: payNonce } : {}),
    }) as unknown as Promise<{
      data: unknown;
      error: unknown;
    }>,
    RPC_TIMEOUT_MS,
    { data: null, error: 'timeout' }
  );
  if (res.error || !res.data) return { kind: 'network' };
  const d = res.data as { ok?: boolean; error?: string };
  if (d.ok) return { kind: 'ok', data: d };
  if (d.error && d.error in PROFILE_SERVER_ERRORS_FA) return { kind: 'refused', error: d.error };
  return { kind: 'network' }; // not_authenticated / no_profile / lock answers: keep it local, retry later
}

export type SaveProfileResult = { ok: true; synced: boolean; charged?: number } | { ok: false; message: string };

/* ------------------------------------------------------------------ 1.3.3 paid rename (migration 019) */
const PENDING_RENAME_KEY = 'zavieh_penhan_rename_pending_v1';
const PAID_NONCES_KEY = 'zavieh_penhan_rename_paid_v1';
type PendingRename = { nonce: string; name: string; at: number };
let chargeHandler: ((charged: number, nonce: string) => void) | null = null;

/** App registers how a server-confirmed rename charge is taken from the local balance (called once per nonce). */
export function setNameChargeHandler(fn: ((charged: number, nonce: string) => void) | null): void {
  chargeHandler = fn;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, v: unknown): void {
  try {
    if (v === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage full: the server still never charges twice for the same nonce
  }
}

/** The nonce for a paid rename to `name`: the pending one when the same rename is retried, else a fresh one. */
export function renameNonceFor(name: string): string {
  const p = readJson<PendingRename>(PENDING_RENAME_KEY);
  if (p && p.name === name && typeof p.nonce === 'string' && Date.now() - p.at < 7 * 86400000) return p.nonce;
  const bytes = new Uint8Array(12);
  (globalThis.crypto ?? ({} as Crypto)).getRandomValues?.(bytes);
  const nonce = 'rn' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') + Date.now().toString(36);
  writeJson(PENDING_RENAME_KEY, { nonce, name, at: Date.now() } satisfies PendingRename);
  return nonce;
}

/** Applies a confirmed charge to the local balance exactly once per nonce (app kill / retry safe). */
function applyChargeOnce(charged: number, nonce: string | null): void {
  if (!nonce || charged <= 0) return;
  const paid = readJson<string[]>(PAID_NONCES_KEY) ?? [];
  if (paid.includes(nonce)) return;
  writeJson(PAID_NONCES_KEY, [...paid, nonce].slice(-30));
  try {
    chargeHandler?.(charged, nonce);
  } catch {
    // the handler must never break the save
  }
}

let saving = false;
/**
 * Editor "save": validates, then (signed in + online) asks the server first. A refused name is NOT saved.
 * Never throws; never leaves the caller waiting longer than ~25 s (photo upload included).
 * `payNonce` = a paid rename of a signed-in player: it needs the server (never saved locally only), and the
 * charge the server confirms is taken from the local balance once.
 */
export async function saveProfile(
  patch: { name?: string; avatar?: AvatarChoice },
  opts: { payNonce?: string | null } = {}
): Promise<SaveProfileResult> {
  if (saving) return { ok: false, message: 'در حال ذخیره…' };
  const name = (patch.name ?? current.name).normalize('NFC').trim();
  const avatar = patch.avatar ?? current.avatar;
  if (patch.name !== undefined) {
    const prob = nameProblem(name);
    if (prob) return { ok: false, message: NAME_PROBLEM_FA[prob] };
  }
  const payNonce = opts.payNonce ?? null;
  saving = true;
  try {
    const answer = await pushToServer(name, avatar, payNonce);
    if (answer.kind === 'refused') {
      if (payNonce) writeJson(PENDING_RENAME_KEY, null); // refused = nothing was charged
      return { ok: false, message: PROFILE_SERVER_ERRORS_FA[answer.error] };
    }
    if (answer.kind === 'ok') {
      const server = parseServerProfile(answer.data, photoUrlFor);
      const charge = parseNameCharge(answer.data);
      commit({ name: server?.name ?? name, avatar, updatedAt: server?.updatedAt || Date.now(), dirty: false, lastError: null });
      if (payNonce) {
        applyChargeOnce(charge.charged, charge.nonce ?? payNonce);
        writeJson(PENDING_RENAME_KEY, null);
      }
      return { ok: true, synced: true, charged: charge.charged };
    }
    if (payNonce) {
      // the pending nonce is kept: a retry (or the next launch) asks the server again and is charged at most once
      return { ok: false, message: 'برای تغییر نام به اینترنت نیاز داری؛ وصل شو و دوباره «ذخیره» رو بزن.' };
    }
    commit({ name, avatar, updatedAt: Date.now(), dirty: true, lastError: null });
    scheduleProfileSync(8000);
    return { ok: true, synced: false };
  } finally {
    saving = false;
  }
}

/**
 * Launch / sign-in: a paid rename whose answer never arrived (network drop, app killed) is asked again with the
 * same nonce: the server answers the original charge (duplicate) or does it now — charged once either way.
 */
export async function resumePendingRename(): Promise<void> {
  const p = readJson<PendingRename>(PENDING_RENAME_KEY);
  if (!p || saving) return;
  if (Date.now() - p.at > 7 * 86400000) {
    writeJson(PENDING_RENAME_KEY, null);
    return;
  }
  saving = true;
  try {
    const answer = await pushToServer(p.name, current.avatar, p.nonce);
    if (answer.kind === 'ok') {
      const server = parseServerProfile(answer.data, photoUrlFor);
      const charge = parseNameCharge(answer.data);
      if (charge.charged > 0) {
        commit({ ...current, name: server?.name ?? p.name, dirty: false, updatedAt: server?.updatedAt || Date.now(), lastError: null });
      }
      applyChargeOnce(charge.charged, charge.nonce ?? p.nonce);
      writeJson(PENDING_RENAME_KEY, null);
    } else if (answer.kind === 'refused') {
      writeJson(PENDING_RENAME_KEY, null);
    }
  } finally {
    saving = false;
  }
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncing: Promise<void> | null = null;

export function scheduleProfileSync(delayMs = SYNC_DEBOUNCE_MS): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncProfile();
  }, delayMs);
  (syncTimer as unknown as { unref?: () => void }).unref?.(); // node tests only
}

/** Pushes a dirty local profile (no-op otherwise). A name refused later (e.g. taken meanwhile) is dropped. */
export function syncProfile(): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    const snap = current;
    if (!snap.dirty || saving) return;
    const answer = await pushToServer(snap.name, snap.avatar);
    if (current !== snap) return; // edited meanwhile: the next sync sends the newer one
    if (answer.kind === 'ok') {
      const server = parseServerProfile(answer.data, photoUrlFor);
      commit({ ...snap, dirty: false, updatedAt: server?.updatedAt || snap.updatedAt });
    } else if (answer.kind === 'refused') {
      // keep the avatar, give back the server's name (or none) and tell the editor once
      const server = await fetchServerProfile();
      commit({ ...snap, name: server?.name ?? '', dirty: snap.avatar.kind !== 'default', lastError: PROFILE_SERVER_ERRORS_FA[answer.error] });
      if (current.dirty) scheduleProfileSync(4000);
    }
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

async function fetchServerProfile() {
  const sb = getSupabase();
  if (!sb || !(await session()) || !online()) return null;
  const res = await withTimeout(sb.rpc('zp_get_my_profile') as unknown as Promise<{ data: unknown; error: unknown }>, RPC_TIMEOUT_MS, {
    data: null,
    error: 'timeout',
  });
  if (res.error) return null;
  return parseServerProfile(res.data, photoUrlFor);
}

/** After sign-in / on start (signed in): merge the server profile into the local one. */
export async function pullProfile(): Promise<void> {
  try {
    await resumePendingRename();
    const server = await fetchServerProfile();
    if (!server) {
      if (current.dirty) scheduleProfileSync();
      return;
    }
    const { profile, push } = mergeProfiles(current, server);
    commit(push ? { ...profile, dirty: true } : profile);
    if (push) scheduleProfileSync(300);
  } catch {
    // profile sync must never disturb the game
  }
}

/** Sign-out: the local name / avatar stay on the device (they are the player's, not the account's). */
export function clearProfileError(): void {
  if (current.lastError) commit({ ...current, lastError: null });
}

/* ------------------------------------------------------------------------------------------------
 * Photos
 * ---------------------------------------------------------------------------------------------- */

function idle(): Promise<void> {
  return new Promise((r) => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
    if (w.requestIdleCallback) w.requestIdleCallback(() => r(), { timeout: 300 });
    else setTimeout(r, 0);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = src;
  });
}

function canvasToDataUrl(canvas: HTMLCanvasElement, type: string, q: number): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.type !== type) return resolve(null);
          const fr = new FileReader();
          fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : null);
          fr.onerror = () => resolve(null);
          fr.readAsDataURL(blob);
        },
        type,
        q
      );
    } catch {
      resolve(null);
    }
  });
}

/** Square-crops and compresses any image to PHOTO_SIZE_PX WebP (JPEG on WebViews without WebP encode), < 60 KB. */
export async function processPhoto(src: string): Promise<string | null> {
  try {
    await idle();
    const img = await loadImage(src);
    const [sx, sy, side] = centreSquare(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_SIZE_PX;
    canvas.height = PHOTO_SIZE_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, PHOTO_SIZE_PX, PHOTO_SIZE_PX);
    for (const type of ['image/webp', 'image/jpeg']) {
      for (const q of [0.82, 0.7, 0.58, 0.45, 0.35]) {
        await idle();
        const out = await canvasToDataUrl(canvas, type, q);
        if (out && dataUrlBytes(out) <= PHOTO_MAX_BYTES) return out;
        if (!out) break; // this type is not supported: try the next one
      }
    }
    return null;
  } catch {
    return null;
  }
}

export type PhotoPick = { ok: true; dataUrl: string } | { ok: false; cancelled: boolean; message?: string };

function isNative(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

function pickWithInput(capture: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) input.setAttribute('capture', 'user');
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      window.removeEventListener('focus', onFocus);
      resolve(v);
    };
    // a closed picker fires no change event on older WebViews: give up shortly after focus returns
    const onFocus = () => setTimeout(() => { if (!input.files?.length) finish(null); }, 1200);
    window.addEventListener('focus', onFocus);
    input.addEventListener('cancel', () => finish(null));
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return finish(null);
      const fr = new FileReader();
      fr.onload = () => finish(typeof fr.result === 'string' ? fr.result : null);
      fr.onerror = () => finish(null);
      fr.readAsDataURL(f);
    };
    input.click();
  });
}

/** Camera or gallery → processed square photo. Never throws. */
export async function pickPhoto(source: 'camera' | 'gallery'): Promise<PhotoPick> {
  try {
    let raw: string | null = null;
    if (isNative()) {
      const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
      try {
        const photo = await Camera.getPhoto({
          source: source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
          resultType: CameraResultType.DataUrl,
          quality: 70,
          width: 640,
          height: 640,
          correctOrientation: true,
          allowEditing: false,
          saveToGallery: false,
        });
        raw = photo.dataUrl ?? null;
      } catch (e) {
        const msg = String((e as { message?: string })?.message ?? e);
        if (/cancel/i.test(msg)) return { ok: false, cancelled: true };
        if (/camera/i.test(msg) && /permission|denied/i.test(msg)) {
          return { ok: false, cancelled: false, message: 'اجازه دسترسی به دوربین داده نشد.' };
        }
        return { ok: false, cancelled: false, message: 'عکس گرفته نشد؛ دوباره امتحان کن.' };
      }
    } else {
      raw = await pickWithInput(source === 'camera');
    }
    if (!raw) return { ok: false, cancelled: true };
    const out = await processPhoto(raw);
    if (!out) return { ok: false, cancelled: false, message: 'این عکس قابل استفاده نیست؛ یه عکس دیگه انتخاب کن.' };
    return { ok: true, dataUrl: out };
  } catch {
    return { ok: false, cancelled: false, message: 'عکس گرفته نشد؛ دوباره امتحان کن.' };
  }
}

/** test hook */
export function __setProfileForTests(p: LocalProfile): void {
  current = p;
}
