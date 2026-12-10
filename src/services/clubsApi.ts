/**
 * 1.3.3 part 3: clubs client (supabase/migrations/021_clubs.sql). Same RPC wrapper as the social client
 * (8 s timeout → calm 'offline'), last state cached so the club shows at once / offline.
 */
import { call } from './socialApi';
import { EMPTY_CLUBS, parseClubState, parseClubView, type ClubState, type ClubView } from '../logic/clubs';

const CLUBS_CACHE_KEY = 'zavieh_penhan_clubs_v1';

export function readCachedClubs(): ClubState {
  try {
    const raw = window.localStorage.getItem(CLUBS_CACHE_KEY);
    const v = raw ? (JSON.parse(raw) as ClubState) : null;
    if (v && typeof v === 'object' && Array.isArray(v.members) && Array.isArray(v.invites)) return { ...EMPTY_CLUBS, ...v };
  } catch {
    // ignore
  }
  return EMPTY_CLUBS;
}
function writeCachedClubs(s: ClubState): void {
  try {
    window.localStorage.setItem(CLUBS_CACHE_KEY, JSON.stringify(s));
  } catch {
    // storage full: the server stays the source of truth
  }
}
export function clearCachedClubs(): void {
  try {
    window.localStorage.removeItem(CLUBS_CACHE_KEY);
  } catch {
    // ignore
  }
}

export type ClubAnswer = { state: ClubState } | { error: string };
async function stateCall(fn: string, args: Record<string, unknown> = {}): Promise<ClubAnswer> {
  const r = await call(fn, args);
  if (!r.ok) return { error: r.error };
  const s = parseClubState(r.data);
  if (!s) return { error: 'unavailable' };
  writeCachedClubs(s);
  return { state: s };
}

export const fetchClubState = () => stateCall('zp_club_state');
export const createClub = (name: string, desc: string, open: boolean) => stateCall('zp_club_create', { p_name: name, p_desc: desc, p_open: open });
export const joinClub = (clubNo: string) => stateCall('zp_club_join', { p_club_no: clubNo });
export const leaveClub = () => stateCall('zp_club_leave');
export const respondClubInvite = (id: number, accept: boolean) => stateCall('zp_club_respond', { p_invite_id: id, p_accept: accept });
export const kickFromClub = (playerNo: string) => stateCall('zp_club_kick', { p_player_no: playerNo });
export const updateClub = (desc: string | null, open: boolean | null) => stateCall('zp_club_update', { p_desc: desc, p_open: open });
export async function inviteToClub(playerNo: string): Promise<{ ok: true } | { error: string }> {
  const r = await call('zp_club_invite', { p_player_no: playerNo });
  return r.ok ? { ok: true } : { error: r.error };
}
export async function viewClub(clubNo: string): Promise<{ view: ClubView } | { error: string }> {
  const r = await call('zp_club_view', { p_club_no: clubNo });
  if (!r.ok) return { error: r.error };
  const v = parseClubView(r.data);
  return v ? { view: v } : { error: 'unavailable' };
}
