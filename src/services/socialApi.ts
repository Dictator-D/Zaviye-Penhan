/**
 * 1.3.3 social client: numeric id, friends by id, co-op rooms (supabase/migrations/018_social_rooms.sql).
 *
 *  - Every call is a SECURITY DEFINER RPC with an 8 s fallback timeout: a slow / dropped network never
 *    freezes the UI, it resolves to { error: 'offline' } and the caller shows a calm message.
 *  - Live sync is "poll + nudge": the room screen polls zp_room_state (events after the last id) and
 *    members ping each other on a Supabase Realtime broadcast channel so the others poll at once.
 *    If Realtime cannot connect, polling alone keeps the room correct (only a little slower).
 *  - The last social answer is cached in localStorage so friends / invite statuses show offline.
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from './supabaseClient';
import { withFallbackTimeout } from '../logic/serverRewards';
import { randomId } from '../logic/rewards';
import { EMPTY_SOCIAL, parseRoomAnswer, parseSocialState, type RoomSnapshot, type SocialState } from '../logic/social';

const SOCIAL_CACHE_KEY = 'zavieh_penhan_social_v1';
const RPC_TIMEOUT_MS = 8000;

export type RpcAnswer = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

function online(): boolean {
  try {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  } catch {
    return true;
  }
}

export async function call(fn: string, args: Record<string, unknown> = {}): Promise<RpcAnswer> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'unavailable' };
  if (!online()) return { ok: false, error: 'offline' };
  try {
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return { ok: false, error: 'not_authenticated' };
    const p = sb.rpc(fn, args) as unknown as Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
    const { data, error } = await withFallbackTimeout(p, { data: null, error: { code: 'timeout' } }, RPC_TIMEOUT_MS);
    if (error) {
      // timeout → offline; zp_security gate (ZP401/403/423 …) → locked; anything else → unavailable
      const code = String(error.code ?? '');
      return { ok: false, error: code === 'timeout' ? 'offline' : /^ZP4\d\d$/.test(code) ? 'locked' : 'unavailable' };
    }
    const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    if (!d) return { ok: false, error: 'unavailable' };
    if (d.ok !== true) {
      // sec_guard (locked / blocked account) answers with its own shape: always a calm message, never a crash
      const e = typeof d.error === 'string' ? d.error : d.locked || d.lock ? 'locked' : 'unavailable';
      return { ok: false, error: e === 'account_locked' || e === 'blocked' ? 'locked' : e };
    }
    return { ok: true, data: d };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

/* ------------------------------------------------------------------ social state (cached) */
export function readCachedSocial(): SocialState {
  try {
    const raw = window.localStorage.getItem(SOCIAL_CACHE_KEY);
    const v = raw ? (JSON.parse(raw) as SocialState) : null;
    if (v && typeof v === 'object' && Array.isArray(v.friends)) return { ...EMPTY_SOCIAL, ...v };
  } catch {
    // ignore
  }
  return EMPTY_SOCIAL;
}
export function writeCachedSocial(s: SocialState): void {
  try {
    window.localStorage.setItem(SOCIAL_CACHE_KEY, JSON.stringify(s));
  } catch {
    // storage full: the server stays the source of truth
  }
}
export function clearCachedSocial(): void {
  try {
    window.localStorage.removeItem(SOCIAL_CACHE_KEY);
  } catch {
    // ignore
  }
}

export async function fetchSocialState(): Promise<{ state: SocialState } | { error: string }> {
  const r = await call('zp_social_state');
  if (!r.ok) return { error: r.error };
  const s = parseSocialState(r.data);
  if (!s) return { error: 'unavailable' };
  writeCachedSocial(s);
  return { state: s };
}

/* ------------------------------------------------------------------ friends */
export const inviteFriend = (playerNo: string) => call('zp_friend_invite', { p_player_no: playerNo });
export const respondFriend = (link: number, accept: boolean) => call('zp_friend_respond', { p_link_id: link, p_accept: accept });
/** 1.3.3 part 3 (migration 020): another player's public card + basic stats by numeric id */
export const viewPlayer = (playerNo: string) => call('zp_view_player', { p_player_no: playerNo });
export const removeFriend = (playerNo: string) => call('zp_friend_remove', { p_player_no: playerNo });

/* ------------------------------------------------------------------ rooms */
type RoomResult = { room: RoomSnapshot } | { error: string };
async function roomCall(fn: string, args: Record<string, unknown>): Promise<RoomResult> {
  const r = await call(fn, args);
  if (!r.ok) return { error: r.error };
  const room = parseRoomAnswer(r.data);
  return room ? { room } : { error: 'unavailable' };
}
export const createRoom = (caseId: number) => roomCall('zp_room_create', { p_case_id: caseId });
export const joinRoom = (code: string) => roomCall('zp_room_join', { p_code: code });
export const setRoomReady = (roomId: string, ready: boolean) => roomCall('zp_room_ready', { p_room: roomId, p_ready: ready });
export const startRoom = (roomId: string) => roomCall('zp_room_start', { p_room: roomId });
export const pollRoom = (roomId: string, since: number) => roomCall('zp_room_state', { p_room: roomId, p_since: since });
export const leaveRoom = (roomId: string | null) => call('zp_room_leave', { p_room: roomId });
export const inviteToRoom = (roomId: string, playerNo: string) => call('zp_room_invite', { p_room: roomId, p_player_no: playerNo });

/** Shared action; the nonce makes a retry after a network drop apply only once. */
export function postToRoom(
  roomId: string,
  kind: 'question' | 'verdict',
  body: Record<string, unknown>,
  nonce: string = randomId()
): Promise<RoomResult> {
  return roomCall('zp_room_post', { p_room: roomId, p_kind: kind, p_body: body, p_nonce: nonce });
}

/* ------------------------------------------------------------------ realtime nudge (optional) */
/**
 * Joins the room's broadcast channel. `onNudge` runs when another member changed something.
 * Returns { nudge, close }: always call close() on unmount (no leaked sockets / listeners).
 */
export function openRoomChannel(roomId: string, onNudge: () => void): { nudge: () => void; close: () => void } {
  const sb = getSupabase();
  let ch: RealtimeChannel | null = null;
  let closed = false;
  try {
    if (sb) {
      ch = sb.channel(`zp-room-${roomId}`, { config: { broadcast: { self: false, ack: false } } });
      ch.on('broadcast', { event: 'nudge' }, () => {
        if (!closed) onNudge();
      });
      ch.subscribe();
    }
  } catch {
    ch = null; // polling alone keeps the room in sync
  }
  return {
    nudge: () => {
      if (closed || !ch) return;
      try {
        void ch.send({ type: 'broadcast', event: 'nudge', payload: {} }).catch(() => undefined);
      } catch {
        // ignore: the others poll anyway
      }
    },
    close: () => {
      closed = true;
      if (ch && sb) {
        try {
          void sb.removeChannel(ch).catch(() => undefined);
        } catch {
          // ignore
        }
      }
      ch = null;
    },
  };
}
