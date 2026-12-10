import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CONFIG } from '../config/cloudConfig';

let client: SupabaseClient | null = null;

/**
 * Anti-tamper context headers (x-zp-build = Android versionCode, x-zp-device = hashed install id). The server ties
 * security events and locks to the install with them; absent on older builds. Filled once at start-up.
 */
const ctxHeaders: Record<string, string> = {};
export function setClientContext(build: number | null, deviceId: string | null): void {
  if (build && Number.isInteger(build) && build > 0 && build < 1_000_000) ctxHeaders['x-zp-build'] = String(build);
  if (deviceId && /^[A-Za-z0-9_.:-]{6,128}$/.test(deviceId)) ctxHeaders['x-zp-device'] = deviceId;
}
/** 1.3.3: the hashed install id (also sent with AI questions for the server's per-device allowance). */
export function getClientDeviceId(): string | null {
  return ctxHeaders['x-zp-device'] ?? null;
}
const fetchWithContext: typeof fetch = (input, init) => {
  if (Object.keys(ctxHeaders).length === 0) return fetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  for (const [k, v] of Object.entries(ctxHeaders)) if (!headers.has(k)) headers.set(k, v);
  return fetch(input, { ...init, headers });
};

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_CONFIG.URL && SUPABASE_CONFIG.ANON_KEY);
}

/** Single shared Supabase client (PKCE flow; session persisted in localStorage). */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_CONFIG.URL, SUPABASE_CONFIG.ANON_KEY, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: { fetch: fetchWithContext },
    });
  }
  return client;
}
