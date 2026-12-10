/**
 * 1.3.3 social: numeric player id, friends (invite by id), light co-op rooms.
 * Pure helpers shared by src/services/socialApi.ts and src/components/SocialModal.tsx (no DOM, no network).
 * Server side: supabase/migrations/018_social_rooms.sql.
 */
import type { AvatarChoice } from './profile';
import { isPresetAvatarId } from './profile';
import { toPersianDigits } from './gameRules';

/* ---------------------------------------------------------------- player id */
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toLatinDigits(s: string): string {
  return s.replace(/[۰-۹٠-٩]/g, (ch) => {
    const i = FA_DIGITS.indexOf(ch);
    return String(i >= 0 ? i : AR_DIGITS.indexOf(ch));
  });
}

/** "۱۲۳۴ ۵۶۷۸" → "12345678"; anything that is not exactly 8 digits (first not 0) → null. */
export function parsePlayerNoInput(raw: string): string | null {
  const d = toLatinDigits(String(raw ?? '')).replace(/[\s\-_.]/g, '');
  return /^[1-9][0-9]{7}$/.test(d) ? d : null;
}

/** 12345678 → "1234 5678" (Latin digits; the UI renders Persian digits with toPersianDigits). */
export function formatPlayerNo(no: number | string | null | undefined): string {
  const s = String(no ?? '');
  return /^[0-9]{8}$/.test(s) ? `${s.slice(0, 4)} ${s.slice(4)}` : '';
}

/* ---------------------------------------------------------------- room code */
/** 5 chars from A–Z/2–9 without I, O, 0, 1 (referral codes are 6 chars: the two can never be confused). */
export const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
export function normaliseRoomCode(raw: string): string {
  return toLatinDigits(String(raw ?? '')).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}
export function isRoomCode(code: string): boolean {
  return ROOM_CODE_RE.test(code);
}

/* ---------------------------------------------------------------- cards */
export interface PlayerCard {
  no: number;
  name: string | null;
  avatar: string | null;
  photo_path: string | null;
}

export function avatarChoiceFor(card: Pick<PlayerCard, 'avatar' | 'photo_path'>, photoUrlFor: (path: string, v: number) => string): AvatarChoice {
  if (card.avatar === 'photo' && typeof card.photo_path === 'string' && card.photo_path) {
    return { kind: 'photo', dataUrl: photoUrlFor(card.photo_path, 0) };
  }
  if (isPresetAvatarId(card.avatar)) return { kind: 'preset', id: card.avatar as string };
  return { kind: 'default' };
}

export function cardLabel(card: Pick<PlayerCard, 'name' | 'no'>): string {
  return card.name && card.name.trim() ? card.name : `کارآگاه ${toPersianDigits(formatPlayerNo(card.no))}`;
}

function asCard(v: unknown): PlayerCard | null {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.no !== 'number') return null;
  return {
    no: o.no,
    name: typeof o.name === 'string' ? o.name : null,
    avatar: typeof o.avatar === 'string' ? o.avatar : null,
    photo_path: typeof o.photo_path === 'string' ? o.photo_path : null,
  };
}

/* ---------------------------------------------------------------- social state */
export type InviteStatus = 'sent' | 'pending' | 'accepted' | 'rejected';

export interface FriendRow extends PlayerCard {
  link: number;
  online: boolean;
}
export interface RequestRow extends PlayerCard {
  link: number;
  status: InviteStatus;
}
export interface RoomInviteRow {
  room: string;
  code: string;
  caseId: number;
  from: PlayerCard;
}
export interface SocialState {
  meNo: number | null;
  enabled: boolean;
  friends: FriendRow[];
  incoming: RequestRow[];
  outgoing: RequestRow[];
  roomInvites: RoomInviteRow[];
  room: { id: string; code: string; status: RoomStatus; caseId: number } | null;
  fetchedAt: number;
}

export const EMPTY_SOCIAL: SocialState = {
  meNo: null, enabled: true, friends: [], incoming: [], outgoing: [], roomInvites: [], room: null, fetchedAt: 0,
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function parseSocialState(data: unknown, now = Date.now()): SocialState | null {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  if (!d || d.ok !== true) return null;
  const friends: FriendRow[] = [];
  for (const f of list(d.friends)) {
    const c = asCard(f);
    const o = f as Record<string, unknown>;
    if (c && typeof o.link === 'number') friends.push({ ...c, link: o.link, online: o.online === true });
  }
  const incoming: RequestRow[] = [];
  for (const f of list(d.incoming)) {
    const c = asCard(f);
    const o = f as Record<string, unknown>;
    if (c && typeof o.link === 'number') incoming.push({ ...c, link: o.link, status: 'pending' });
  }
  const outgoing: RequestRow[] = [];
  for (const f of list(d.outgoing)) {
    const c = asCard(f);
    const o = f as Record<string, unknown>;
    if (c && typeof o.link === 'number') outgoing.push({ ...c, link: o.link, status: o.status === 'rejected' ? 'rejected' : 'pending' });
  }
  const roomInvites: RoomInviteRow[] = [];
  for (const i of list(d.room_invites)) {
    const o = i as Record<string, unknown>;
    const from = asCard(o.from);
    if (from && typeof o.room === 'string' && typeof o.code === 'string' && typeof o.case_id === 'number') {
      roomInvites.push({ room: o.room, code: o.code, caseId: o.case_id, from });
    }
  }
  const r = d.room && typeof d.room === 'object' ? (d.room as Record<string, unknown>) : null;
  const room =
    r && typeof r.id === 'string' && typeof r.code === 'string' && typeof r.case_id === 'number' && isRoomStatus(r.status)
      ? { id: r.id, code: r.code, status: r.status, caseId: r.case_id }
      : null;
  return {
    meNo: typeof d.me_no === 'number' ? d.me_no : null,
    enabled: d.enabled !== false,
    friends, incoming, outgoing, roomInvites, room, fetchedAt: now,
  };
}

/** Local optimistic invite: shown as «ارسال شد» until the next server answer replaces it. */
export function withLocalInvite(s: SocialState, card: PlayerCard, status: InviteStatus): SocialState {
  if (status === 'accepted') {
    if (s.friends.some((f) => f.no === card.no)) return s;
    return { ...s, outgoing: s.outgoing.filter((o) => o.no !== card.no), friends: [{ ...card, link: -1, online: false }, ...s.friends] };
  }
  return { ...s, outgoing: [{ ...card, link: -1, status }, ...s.outgoing.filter((o) => o.no !== card.no)] };
}

/* ---------------------------------------------------------------- rooms */
export type RoomStatus = 'lobby' | 'playing' | 'finished' | 'closed';
function isRoomStatus(v: unknown): v is RoomStatus {
  return v === 'lobby' || v === 'playing' || v === 'finished' || v === 'closed';
}

export interface RoomMember extends PlayerCard {
  ready: boolean;
  host: boolean;
  me: boolean;
  online: boolean;
}
export type RoomEventKind = 'join' | 'leave' | 'start' | 'question' | 'verdict' | 'solved' | 'closed' | 'host';
export interface RoomEvent {
  id: number;
  kind: RoomEventKind;
  by: number | null;
  at: number;
  body: { q?: string; a?: string; note?: string; text?: string; solved?: boolean; feedback?: string };
}
export interface RoomSnapshot {
  id: string;
  code: string;
  caseId: number;
  status: RoomStatus;
  hostNo: number | null;
  isHost: boolean;
  qUsed: number;
  qMax: number;
  solved: boolean;
  version: number;
  expiresIn: number;
  meNo: number | null;
  members: RoomMember[];
  events: RoomEvent[];
  lastEventId: number;
}

export function parseRoomAnswer(data: unknown): RoomSnapshot | null {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  if (!d || d.ok !== true || !d.room || typeof d.room !== 'object') return null;
  const r = d.room as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.code !== 'string' || typeof r.case_id !== 'number' || !isRoomStatus(r.status)) return null;
  const members: RoomMember[] = [];
  for (const m of list(d.members)) {
    const c = asCard(m);
    const o = m as Record<string, unknown>;
    if (c) members.push({ ...c, ready: o.ready === true, host: o.host === true, me: o.me === true, online: o.online === true });
  }
  const events: RoomEvent[] = [];
  for (const e of list(d.events)) {
    const o = e as Record<string, unknown>;
    if (typeof o.id !== 'number' || typeof o.kind !== 'string') continue;
    events.push({
      id: o.id,
      kind: o.kind as RoomEventKind,
      by: typeof o.by === 'number' ? o.by : null,
      at: typeof o.at === 'number' ? o.at : 0,
      body: o.body && typeof o.body === 'object' ? (o.body as RoomEvent['body']) : {},
    });
  }
  return {
    id: r.id,
    code: r.code,
    caseId: r.case_id,
    status: r.status,
    hostNo: typeof r.host_no === 'number' ? r.host_no : null,
    isHost: r.is_host === true,
    qUsed: typeof r.q_used === 'number' ? r.q_used : 0,
    qMax: typeof r.q_max === 'number' ? r.q_max : 0,
    solved: r.solved === true,
    version: typeof r.version === 'number' ? r.version : 0,
    expiresIn: typeof r.expires_in === 'number' ? r.expires_in : 0,
    meNo: typeof d.me_no === 'number' ? d.me_no : null,
    members,
    events,
    lastEventId: events.reduce((m, e) => Math.max(m, e.id), 0),
  };
}

/**
 * Merges a fresh answer into what is on screen: events are appended by id (no duplicates, never
 * reordered, capped), everything else follows the newer answer. A late/stale answer for another room is ignored.
 */
export const ROOM_EVENTS_KEEP = 120;
export function mergeRoom(prev: RoomSnapshot | null, next: RoomSnapshot): RoomSnapshot {
  if (!prev || prev.id !== next.id) return next;
  if (next.version < prev.version && next.lastEventId <= prev.lastEventId) return prev; // out-of-order reply
  const seen = new Set(prev.events.map((e) => e.id));
  const events = [...prev.events, ...next.events.filter((e) => !seen.has(e.id))].sort((a, b) => a.id - b.id).slice(-ROOM_EVENTS_KEEP);
  return { ...next, events, lastEventId: Math.max(prev.lastEventId, next.lastEventId) };
}

export function canStartRoom(room: RoomSnapshot | null, minPlayers = 2): boolean {
  if (!room || room.status !== 'lobby' || !room.isHost) return false;
  if (room.members.length < minPlayers) return false;
  return room.members.every((m) => m.ready || m.host);
}

/** Poll cadence: quick while playing and visible, slower in the lobby, backs off on errors (max 30 s). */
export function nextPollDelay(status: RoomStatus | null, failures: number, hidden: boolean): number {
  if (!status || status === 'closed' || status === 'finished') return 15000;
  const base = status === 'playing' ? 2500 : 4000;
  const slow = hidden ? 4 : 1;
  return Math.min(30000, base * slow * Math.pow(2, Math.min(Math.max(failures, 0), 3)));
}

/* ---------------------------------------------------------------- messages */
export const SOCIAL_ERRORS_FA: Record<string, string> = {
  invalid_id: 'شناسه باید ۸ رقم باشه؛ دوباره نگاهش کن.',
  not_found: 'بازیکنی با این شناسه پیدا نشد.',
  self: 'این شناسه خودته! شناسه دوستت رو وارد کن.',
  already_friends: 'شما همین حالا با هم دوستید.',
  already_pending: 'دعوتت قبلاً فرستاده شده و منتظر جوابه.',
  recently_rejected: 'این دعوت تازه رد شده؛ فردا دوباره امتحان کن.',
  friends_full: 'فهرست دوستانت پر شده.',
  too_many_pending: 'دعوت‌های بی‌جواب زیادی داری؛ کمی صبر کن.',
  daily_limit: 'سقف امروز پر شده؛ فردا دوباره امتحان کن.',
  rate_limited: 'کمی آهسته‌تر کارآگاه! چند لحظه بعد دوباره امتحان کن.',
  bad_code: 'کد اتاق ۵ حرف و عدد انگلیسیه؛ دوباره بررسیش کن.',
  full: 'این اتاق پره (حداکثر ۴ نفر).',
  started: 'بازی این اتاق شروع شده؛ اتاق تازه‌ای بساز.',
  finished: 'این پرونده حل شد و بازی اتاق تموم شده.',
  not_playing: 'بازی این اتاق هنوز شروع نشده یا بسته شده.',
  not_in_lobby: 'این اتاق دیگه در حال انتظار نیست.',
  not_member: 'دیگه عضو این اتاق نیستی.',
  not_friends: 'فقط دوستانت رو می‌تونی به اتاق دعوت کنی.',
  already_in_room: 'این دوست همین حالا توی اتاقه.',
  already_invited: 'این دوست قبلاً دعوت شده.',
  not_host: 'فقط سازنده اتاق می‌تونه بازی رو شروع کنه.',
  need_players: 'برای شروع دست‌کم ۲ نفر لازمه.',
  not_ready: 'همه اعضا باید «آماده‌ام» رو بزنن.',
  no_questions: 'سؤال‌های مشترک اتاق تموم شده؛ وقت اعلام حقیقته!',
  empty: 'اول متن رو بنویس.',
  disabled: 'دوستان و اتاق بازی فعلاً در دسترس نیست.',
  locked: 'دسترسی حسابت فعلاً محدود شده.',
  not_authenticated: 'برای دوستان و اتاق بازی، اول وارد حساب گوگل شو.',
  offline: 'اینترنت وصل نیست؛ به‌محض وصل شدن دوباره تلاش می‌کنیم.',
  unavailable: 'دوستان و اتاق بازی فعلاً در دسترس نیست؛ کمی بعد دوباره امتحان کن.',
};

export function socialMessage(error: string | null | undefined): string {
  return (error && SOCIAL_ERRORS_FA[error]) || SOCIAL_ERRORS_FA.unavailable;
}

export const INVITE_STATUS_FA: Record<InviteStatus, string> = {
  sent: 'ارسال شد',
  pending: 'در انتظار',
  accepted: 'پذیرفته شد',
  rejected: 'رد شد',
};

/* ---------------------------------------------------------------- 1.3.3 part 3: view a player by id (migration 020) */
export type FriendRelation = 'none' | 'friends' | 'pending_out' | 'pending_in' | 'rejected_out';
export interface PlayerView {
  card: PlayerCard;
  me: boolean;
  friend: FriendRelation;
  stats: { xp: number; solved: number; stars: number };
}

const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 0), max) : 0);

export function parsePlayerView(data: unknown): PlayerView | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const p = d.player as Record<string, unknown> | undefined;
  if (d.ok !== true || !p || typeof p.no !== 'number') return null;
  const s = (d.stats as Record<string, unknown> | undefined) ?? {};
  const rel = d.friend;
  return {
    card: {
      no: p.no,
      name: typeof p.name === 'string' && p.name ? p.name : null,
      avatar: typeof p.avatar === 'string' ? p.avatar : null,
      photo_path: typeof p.photo_path === 'string' ? p.photo_path : null,
    },
    me: d.me === true,
    friend: rel === 'friends' || rel === 'pending_out' || rel === 'pending_in' || rel === 'rejected_out' ? rel : 'none',
    stats: { xp: num(s.xp, 10_000_000), solved: num(s.solved, 100_000), stars: num(s.stars, 300_000) },
  };
}

export const FRIEND_RELATION_FA: Record<FriendRelation, string> = {
  none: '',
  friends: 'دوست شما',
  pending_out: 'دعوت فرستاده شده',
  pending_in: 'برات درخواست دوستی فرستاده',
  rejected_out: 'دعوت رد شده',
};
