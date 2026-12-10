/**
 * Server play sessions (anti-tamper, docs/security-anti-tamper.md): the server records when a case was started
 * and when it was solved (zp_play_start / zp_play_finish with a one-time nonce). Best effort, signed-in players
 * only, never blocks gameplay (any failure is ignored). No UI.
 */
import { getSupabase } from './supabaseClient';

type Open = { session: string; nonce: string; at: number };
const open = new Map<number, Open>();
const starting = new Set<number>();

async function signedIn(): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { data } = await sb.auth.getSession();
    return Boolean(data.session);
  } catch {
    return false;
  }
}

/** Called when the player works on a case (first question); starts one server session per case. */
export function notePlayActivity(caseId: number, deviceId?: string, build?: number): void {
  if (!Number.isInteger(caseId) || open.has(caseId) || starting.has(caseId)) return;
  starting.add(caseId);
  (async () => {
    if (!(await signedIn())) return;
    const { data, error } = await getSupabase()!.rpc('zp_play_start', { p_case: caseId, p_device: deviceId || null, p_build: build ?? null });
    const d = data as { ok?: boolean; session?: string; nonce?: string } | null;
    if (!error && d?.ok && d.session && d.nonce) open.set(caseId, { session: d.session, nonce: d.nonce, at: Date.now() });
  })()
    .catch(() => {})
    .finally(() => starting.delete(caseId));
}

/** Called when the case is solved (not for instant-solve purchases). */
export function notePlaySolved(caseId: number, questions: number): void {
  const o = open.get(caseId);
  if (!o) return;
  open.delete(caseId);
  (async () => {
    await getSupabase()?.rpc('zp_play_finish', { p_session: o.session, p_nonce: o.nonce, p_solved: true, p_questions: questions });
  })().catch(() => {});
}

/** test helper */
export function __openPlaySessions(): number {
  return open.size;
}
