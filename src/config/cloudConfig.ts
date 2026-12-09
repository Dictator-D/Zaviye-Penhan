/**
 * Unified Cloud Connection Hub for «زاویه پنهان: با هوش مصنوعی»
 *
 * Switching the finished game to an external production cloud server later
 * requires editing ONLY the addresses below — zero UI or gameplay files need changes.
 */
/** Production Cloudflare Worker (AI proxy + content updates + accounts/cloud save). */
export const CLOUD_API_BASE_URL = 'https://zaviye-penhan-api.hh09981960321.workers.dev';

/**
 * Supabase project (accounts via "Continue with Google" + cloud save + rewards).
 * The client key is public by design; all data is protected by row-level security.
 * Builds prefer the new publishable key (sb_publishable_..., build-time env
 * VITE_SUPABASE_PUBLISHABLE_KEY) and fall back to the legacy JWT anon key
 * (VITE_SUPABASE_ANON_KEY) when it is not set. See docs/key-rotation.md.
 */
const viteEnv = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;

export const SUPABASE_CONFIG = {
  URL: 'https://upfacxrhhpjevcreuwft.supabase.co',
  ANON_KEY: (viteEnv.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim() || (viteEnv.VITE_SUPABASE_ANON_KEY || '').trim(),
} as const;

export const CLOUD_CONFIG = {
  /**
   * Optional remote AI Cloud Proxy base URL (e.g. 'https://api.yourdomain.com').
   * Leave empty '' to use the built-in server AI endpoints (/api/ai/*) seamlessly.
   */
  AI_CLOUD_PROXY_URL: CLOUD_API_BASE_URL,

  /**
   * Remote Stage & Season Update manifest URL (e.g. 'https://cdn.yourdomain.com/content-v2.json').
   * Leave empty '' for offline-first mode; the update engine checks silently on launch
   * with a strict timeout and never displays errors when unreachable or unconfigured.
   */
  REMOTE_CONTENT_UPDATE_URL: `${CLOUD_API_BASE_URL}/api/content/manifest`,

  /**
   * Optional Cloudflare Workers / D1 Account & Cloud Save base URL (e.g. 'https://sync.yourdomain.com').
   * Leave empty '' for seamless local preview fallback on the device while testing.
   */
  CLOUD_AUTH_SYNC_URL: CLOUD_API_BASE_URL,

  /** Network timeout for silent background content update checks (milliseconds). */
  CONTENT_CHECK_TIMEOUT_MS: 4000,

  /**
   * Real-currency Myket In-App Billing bridge toggle.
   * All Toman coin bundles route through src/services/myketBilling.ts.
   */
  ENABLE_REAL_CURRENCY_BILLING: true,
} as const;

export function buildAiEndpoint(path: '/api/ai/interrogate' | '/api/ai/verdict' | '/api/ai/test'): string {
  const base = CLOUD_CONFIG.AI_CLOUD_PROXY_URL.trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export function buildCloudAccountEndpoint(
  path: '/api/auth/register' | '/api/auth/login' | '/api/cloud/sync'
): string | null {
  const base = CLOUD_CONFIG.CLOUD_AUTH_SYNC_URL.trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : null;
}
