/**
 * Client integrity report (anti-tamper, docs/security-anti-tamper.md → zp_report_integrity). FLAG ONLY:
 * the server compares the APK signing certificate with the release certificate and scores root / emulator /
 * Frida / debugger / hook signals. Signed-in players only, at most every 6 hours, never blocks the game, no UI.
 */
import { getSupabase } from './supabaseClient';
import { getNativeIntegrity, type NativeIntegrity } from '../native/androidBridges';

const LAST_KEY = 'zavieh_penhan_integrity_at_v1';
const EVERY_MS = 6 * 60 * 60 * 1000;
let running = false;

export function integrityPayload(n: NativeIntegrity): Record<string, unknown> {
  const cert = typeof n.cert === 'string' && /^[0-9a-f]{64}$/i.test(n.cert) ? n.cert.toLowerCase() : '';
  return {
    cert,
    root: n.root === true,
    emulator: n.emulator === true,
    debugger: n.debugger === true,
    frida: n.frida === true,
    hook_framework: n.hook_framework === true,
    src: typeof n.installer === 'string' ? n.installer.slice(0, 40) : '',
  };
}

export function integrityDue(last: number, now: number): boolean {
  return !Number.isFinite(last) || last <= 0 || now - last >= EVERY_MS || now < last;
}

export async function reportIntegrity(force = false): Promise<void> {
  if (running) return;
  running = true;
  try {
    const sb = getSupabase();
    if (!sb) return;
    const last = Number(window.localStorage.getItem(LAST_KEY) || 0);
    if (!force && !integrityDue(last, Date.now())) return;
    const { data } = await sb.auth.getSession();
    if (!data.session) return;
    const n = await getNativeIntegrity();
    if (!n) return;
    const { error } = await sb.rpc('zp_report_integrity', { p_report: integrityPayload(n) });
    if (!error) window.localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch {
    // never affects the game
  } finally {
    running = false;
  }
}
