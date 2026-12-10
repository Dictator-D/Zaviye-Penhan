/**
 * 1.3.3 player profile: display name + avatar (pure logic, no network).
 *
 * The same rules run on the server (migration 016, zp_private.profile_name_problem): 3..20 characters,
 * Persian / Latin letters, digits, _ and ZWNJ, at least one letter, no reserved / impersonating or offensive
 * words. The folded key (Arabic ي/ك → Persian, digits → ASCII, ZWNJ and _ removed, lower case) is what the
 * server keeps unique.
 */

export const PROFILE_NAME_MIN = 3;
export const PROFILE_NAME_MAX = 20;
export const PRESET_AVATAR_COUNT = 20;
/** photo avatar target: square, this many px, below PHOTO_MAX_BYTES */
export const PHOTO_SIZE_PX = 256;
export const PHOTO_MAX_BYTES = 60 * 1024;

export type AvatarChoice = { kind: 'preset'; id: string } | { kind: 'photo'; /** data: URL of the local copy, or the uploaded file's https url */ dataUrl: string } | { kind: 'default' };

export interface LocalProfile {
  name: string;
  avatar: AvatarChoice;
  /** ms epoch of the last local change */
  updatedAt: number;
  /** local change not yet accepted by the server */
  dirty: boolean;
  /** what the server last refused (shown once in the editor), e.g. 'taken' */
  lastError?: string | null;
}

export const EMPTY_PROFILE: LocalProfile = { name: '', avatar: { kind: 'default' }, updatedAt: 0, dirty: false, lastError: null };

const ZWNJ = '\u200c';
const LETTER = 'A-Za-zءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچژکگی';
const NAME_RE = new RegExp(`^[${LETTER}0-9_${ZWNJ}۰-۹٠-٩]+$`, 'u');
const HAS_LETTER_RE = new RegExp(`[${LETTER}]`, 'u');

const RESERVED = [
  'admin', 'administrator', 'admins', 'moderator', 'mod', 'support', 'official', 'system', 'root', 'owner', 'staff',
  'zaviye', 'zaviyepenhan', 'zaviyehpenhan', 'myket', 'tapsell', 'hark', 'developer', 'dev', 'bot', 'null', 'undefined',
  'ادمین', 'مدیر', 'مدیریت', 'پشتیبانی', 'پشتیبان', 'رسمی', 'سیستم', 'ناظر', 'زاویهپنهان', 'زاویه', 'توسعهدهنده', 'مایکت', 'سازنده',
];
const OFFENSIVE = [
  'fuck', 'shit', 'bitch', 'dick', 'pussy', 'sex', 'porn', 'nigger', 'kir', 'kos', 'koon', 'jende', 'kiri', 'koskesh',
  'کیر', 'کس', 'کون', 'جنده', 'کسکش', 'گاییدم', 'سکس', 'پورن', 'حرومزاده', 'حرامزاده', 'لاشی', 'کونی', 'بیناموس', 'بیشرف',
];

/** Same fold as zp_private.profile_name_key. */
export function profileNameKey(name: string): string {
  const map: Record<string, string> = { ي: 'ی', ك: 'ک', ى: 'ی' };
  let out = '';
  for (const ch of name) {
    if (ch === ZWNJ || ch === '_') continue;
    const fa = '۰۱۲۳۴۵۶۷۸۹'.indexOf(ch);
    const ar = '٠١٢٣٤٥٦٧٨٩'.indexOf(ch);
    out += fa >= 0 ? String(fa) : ar >= 0 ? String(ar) : (map[ch] ?? ch);
  }
  return out.toLowerCase();
}

export type NameProblem = 'empty' | 'short' | 'long' | 'chars' | 'no_letter' | 'reserved' | null;

export function nameProblem(raw: string): NameProblem {
  const name = raw.normalize('NFC').trim();
  if (!name) return 'empty';
  const len = [...name].length;
  if (len < PROFILE_NAME_MIN) return 'short';
  if (len > PROFILE_NAME_MAX) return 'long';
  if (!NAME_RE.test(name)) return 'chars';
  if (name.startsWith(ZWNJ) || name.endsWith(ZWNJ) || name.includes(ZWNJ + ZWNJ)) return 'chars';
  if (!HAS_LETTER_RE.test(name)) return 'no_letter';
  const key = profileNameKey(name);
  for (const w of [...RESERVED, ...OFFENSIVE]) {
    const wk = profileNameKey(w);
    if (key === wk || ([...w].length >= 4 && key.includes(wk))) return 'reserved';
  }
  return null;
}

export const NAME_PROBLEM_FA: Record<Exclude<NameProblem, null>, string> = {
  empty: 'یه نام کاربری بنویس.',
  short: `نام کاربری باید دست‌کم ${toFa(PROFILE_NAME_MIN)} حرف باشه.`,
  long: `نام کاربری حداکثر ${toFa(PROFILE_NAME_MAX)} حرف می‌تونه باشه.`,
  chars: 'فقط حروف فارسی یا انگلیسی، عدد و _ مجازه (بدون فاصله).',
  no_letter: 'نام کاربری باید دست‌کم یک حرف داشته باشه.',
  reserved: 'این نام مجاز نیست؛ یه نام دیگه انتخاب کن.',
};

/** Server refusal codes (zp_set_profile) → calm Persian text. */
export const PROFILE_SERVER_ERRORS_FA: Record<string, string> = {
  invalid: NAME_PROBLEM_FA.chars,
  reserved: NAME_PROBLEM_FA.reserved,
  taken: 'این نام قبلاً گرفته شده؛ یه نام دیگه امتحان کن.',
  rate_limited: 'امروز چند بار نامت رو عوض کردی؛ فردا دوباره امتحان کن.',
  no_photo: 'عکس پروفایل هنوز بارگذاری نشده؛ دوباره امتحان کن.',
  invalid_avatar: 'این چهره قابل انتخاب نیست.',
  payment_required: 'تغییر نام ۵۰۰ سکه هزینه داره؛ دوباره «ذخیره» رو بزن.',
  not_enough_coins: 'برای تغییر نام ۵۰۰ سکه در ذخیره ابری لازمه.',
};

/**
 * 1.3.3 (migration 019): the first name is free (onboarding); changing an existing name costs this many coins.
 * Signed in: the server takes the coins from the cloud save in the same transaction as the rename.
 * Guest: the coins are taken from the local balance.
 */
export const NAME_CHANGE_COST = 500;

/** Coins a rename from `currentName` to `nextName` costs (0 = first name / unchanged). */
export function nameChangeCost(currentName: string, nextName: string, cost = NAME_CHANGE_COST): number {
  const cur = currentName.normalize('NFC').trim();
  const next = nextName.normalize('NFC').trim();
  if (!cur || !next || cur === next) return 0;
  return Math.max(0, Math.floor(cost));
}

/** Server answer of a paid rename: what was charged (once per nonce) — 0 when nothing was charged. */
export function parseNameCharge(data: unknown): { charged: number; nonce: string | null; duplicate: boolean } {
  if (!data || typeof data !== 'object') return { charged: 0, nonce: null, duplicate: false };
  const d = data as Record<string, unknown>;
  const charged = typeof d.charged === 'number' && d.charged > 0 && d.charged <= 100000 ? Math.floor(d.charged) : 0;
  return { charged, nonce: typeof d.nonce === 'string' ? d.nonce : null, duplicate: d.duplicate === true };
}

function toFa(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

export function presetAvatarId(index: number): string {
  return `p${String(index).padStart(2, '0')}`;
}

export function isPresetAvatarId(id: unknown): id is string {
  return typeof id === 'string' && /^p(0[1-9]|1[0-9]|20)$/.test(id);
}

/** What the server stores for an avatar choice ('photo' needs the uploaded object). */
export function serverAvatarFor(a: AvatarChoice): string | null {
  if (a.kind === 'preset') return a.id;
  if (a.kind === 'photo') return 'photo';
  return null;
}

export interface ServerProfile {
  name: string | null;
  avatar: string | null;
  photoUrl: string | null;
  updatedAt: number;
}

export function parseServerProfile(data: unknown, photoUrlFor: (path: string, v: number) => string): ServerProfile | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.ok !== true) return null;
  const updatedAt = typeof d.updated_at === 'number' ? d.updated_at : Number(d.updated_at) || 0;
  const path = typeof d.photo_path === 'string' && d.photo_path ? d.photo_path : null;
  return {
    name: typeof d.name === 'string' && d.name ? d.name : null,
    avatar: typeof d.avatar === 'string' && d.avatar ? d.avatar : null,
    photoUrl: path ? photoUrlFor(path, updatedAt) : null,
    updatedAt,
  };
}

/**
 * Merge after sign-in / on start: a newer local edit that the server has not seen yet wins (it is pushed);
 * otherwise the server's profile is adopted. Never loses a name: an empty side never overwrites a filled one.
 */
export function mergeProfiles(local: LocalProfile, server: ServerProfile | null): { profile: LocalProfile; push: boolean } {
  if (!server) return { profile: local, push: local.dirty };
  const serverEmpty = !server.name && !server.avatar;
  if (serverEmpty) return { profile: local, push: Boolean(local.name) || local.avatar.kind !== 'default' };
  if (local.dirty && local.updatedAt > server.updatedAt) return { profile: local, push: true };
  let avatar: AvatarChoice = local.avatar;
  if (isPresetAvatarId(server.avatar)) avatar = { kind: 'preset', id: server.avatar };
  else if (server.avatar === 'photo' && server.photoUrl) {
    // keep the local copy of the same (or a newer) upload; otherwise show the uploaded one by its url
    const localPhotoCurrent = local.avatar.kind === 'photo' && local.updatedAt >= server.updatedAt;
    if (!localPhotoCurrent) avatar = { kind: 'photo', dataUrl: server.photoUrl };
  }
  return {
    profile: { name: server.name ?? local.name, avatar, updatedAt: Math.max(server.updatedAt, local.updatedAt), dirty: false, lastError: null },
    push: false,
  };
}

/** Centre square crop of a w×h image: [sx, sy, side]. */
export function centreSquare(w: number, h: number): [number, number, number] {
  const side = Math.max(1, Math.min(w, h));
  return [Math.floor((w - side) / 2), Math.floor((h - side) / 2), side];
}

/** Rough byte size of a base64 data URL payload. */
export function dataUrlBytes(dataUrl: string): number {
  const i = dataUrl.indexOf(',');
  const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}
