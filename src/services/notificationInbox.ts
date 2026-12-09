/**
 * Notification inbox — data layer.
 *
 * Source of truth: Supabase `public.notifications` (see supabase/migrations/002_notifications.sql
 * and docs/notifications.md). The server can add rows at any time (coin grants, new cases,
 * system messages, events) and they show up without an app update.
 *
 *  - signed in:  RPC zp_notifications_sync (broadcast + own rows, server read-state)
 *  - signed out: Worker GET /api/notifications/broadcast (broadcast only, ETag/304, edge memo)
 *
 * Network policy (weak internet first):
 *  - incremental: only rows changed after the stored cursor (sync_at,id) are transferred;
 *    the cursor is kept as the exact server string (µs precision) so nothing repeats
 *  - one request in flight at a time (concurrent callers share it)
 *  - polling only while the app is visible and online, with exponential backoff on errors
 *  - read marks are applied locally at once and batched to the server (retried later if offline)
 *  - everything is cached in localStorage, so the inbox opens instantly and works offline
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { CLOUD_API_BASE_URL } from '../config/cloudConfig';
import { getSupabase } from './supabaseClient';

export type NotificationKind = 'coin' | 'case' | 'system' | 'event' | 'message';

export interface InboxNotification {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  broadcast: boolean;
  createdAt: string;
  expiresAt: string | null;
  read: boolean;
}

export interface InboxState {
  /** newest first */
  items: InboxNotification[];
  /** who the cursor belongs to: 'anon' or a user id (per-user rows differ) */
  owner: string;
  cursor: { since: string; sinceId: number } | null;
  /** ETag of the last signed-out broadcast response */
  etag: string | null;
  /** ids marked read locally but not yet confirmed by the server */
  pendingReads: number[];
  /** ids read while signed out (broadcast rows have no server read state for anon) */
  localReadIds: number[];
  /** false until the first successful sync: the first batch only sets the badge, no previews */
  hasBaseline: boolean;
  lastSyncAt: number;
}

export interface SyncPage {
  items: RawNotification[];
  nextSince: string | null;
  nextSinceId: number;
  hasMore: boolean;
}

export interface RawNotification {
  id: number;
  kind?: string;
  title?: string;
  body?: string;
  payload?: Record<string, unknown> | null;
  broadcast?: boolean;
  created_at?: string;
  expires_at?: string | null;
  deleted?: boolean;
  read?: boolean;
}

export const INBOX_STORAGE_KEY = 'zavieh_penhan_inbox_v1';
export const INBOX_MAX_ITEMS = 100;
const KINDS: ReadonlySet<string> = new Set(['coin', 'case', 'system', 'event', 'message']);

export function emptyInboxState(owner = 'anon'): InboxState {
  return {
    items: [],
    owner,
    cursor: null,
    etag: null,
    pendingReads: [],
    localReadIds: [],
    hasBaseline: false,
    lastSyncAt: 0,
  };
}

/* ------------------------------------------------------------------ pure core */

function isExpired(n: { expiresAt: string | null }, nowMs: number): boolean {
  return Boolean(n.expiresAt && Date.parse(n.expiresAt) <= nowMs);
}

/**
 * Merges one sync page into the state. Returns the new state and the notifications that
 * are NEW and unread (for the preview toast). Pure — unit tested.
 */
export function mergeSyncPage(
  state: InboxState,
  page: SyncPage,
  nowMs: number
): { state: InboxState; fresh: InboxNotification[] } {
  const byId = new Map<number, InboxNotification>(state.items.map((n) => [n.id, n]));
  const localRead = new Set([...state.localReadIds, ...state.pendingReads]);
  const fresh: InboxNotification[] = [];

  for (const raw of page.items) {
    if (!raw || typeof raw.id !== 'number') continue;
    if (raw.deleted) {
      byId.delete(raw.id);
      continue;
    }
    const kind = (KINDS.has(raw.kind ?? '') ? raw.kind : 'system') as NotificationKind;
    const existed = byId.get(raw.id);
    const n: InboxNotification = {
      id: raw.id,
      kind,
      title: (raw.title ?? '').trim(),
      body: (raw.body ?? '').trim(),
      payload: raw.payload && typeof raw.payload === 'object' ? raw.payload : {},
      broadcast: Boolean(raw.broadcast),
      createdAt: raw.created_at ?? existed?.createdAt ?? new Date(nowMs).toISOString(),
      expiresAt: raw.expires_at ?? null,
      read: Boolean(raw.read) || localRead.has(raw.id),
    };
    if (!n.title || isExpired(n, nowMs)) {
      byId.delete(raw.id);
      continue;
    }
    byId.set(n.id, n);
    if (!existed && !n.read) fresh.push(n);
  }

  const items = [...byId.values()]
    .filter((n) => !isExpired(n, nowMs))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id)
    .slice(0, INBOX_MAX_ITEMS);

  const cursor =
    page.nextSince != null ? { since: page.nextSince, sinceId: page.nextSinceId || 0 } : state.cursor;

  return {
    state: { ...state, items, cursor, hasBaseline: true, lastSyncAt: nowMs },
    fresh: state.hasBaseline ? fresh : [],
  };
}

export function applyLocalRead(state: InboxState, ids: number[] | 'all', signedIn: boolean): InboxState {
  const target = new Set(ids === 'all' ? state.items.filter((n) => !n.read).map((n) => n.id) : ids);
  if (target.size === 0) return state;
  const items = state.items.map((n) => (target.has(n.id) && !n.read ? { ...n, read: true } : n));
  const add = [...target];
  return signedIn
    ? { ...state, items, pendingReads: [...new Set([...state.pendingReads, ...add])] }
    : { ...state, items, localReadIds: [...new Set([...state.localReadIds, ...add])].slice(-500) };
}

export function unreadCount(state: InboxState, nowMs = Date.now()): number {
  let c = 0;
  for (const n of state.items) if (!n.read && !isExpired(n, nowMs)) c++;
  return c;
}

/** Normalises either the RPC or the Worker JSON into a SyncPage. */
export function parseSyncResponse(data: unknown): SyncPage | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.items)) return null;
  return {
    items: d.items as RawNotification[],
    nextSince: typeof d.next_since === 'string' ? d.next_since : null,
    nextSinceId: Number(d.next_since_id) || 0,
    hasMore: Boolean(d.has_more),
  };
}

/* ------------------------------------------------------------------ store */

function loadState(): InboxState {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(INBOX_STORAGE_KEY) : null;
    if (!raw) return emptyInboxState();
    const parsed = JSON.parse(raw) as Partial<InboxState>;
    return { ...emptyInboxState(), ...parsed, items: Array.isArray(parsed.items) ? parsed.items : [] };
  } catch {
    return emptyInboxState();
  }
}

let state: InboxState | null = null;
const listeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function getState(): InboxState {
  if (!state) state = loadState();
  return state;
}

function setState(next: InboxState): void {
  if (next === state) return;
  state = next;
  for (const l of [...listeners]) l();
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      window.localStorage.setItem(INBOX_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full / unavailable: the inbox still works in memory
    }
  }, 250);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/* ------------------------------------------------------------------ network */

type FetchLike = typeof fetch;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_PAGES_PER_SYNC = 3;

async function fetchBroadcastPage(
  cursor: InboxState['cursor'],
  etag: string | null,
  fetcher: FetchLike
): Promise<{ page: SyncPage | null; etag: string | null; notModified: boolean }> {
  const params = new URLSearchParams();
  if (cursor) {
    params.set('since', cursor.since);
    params.set('since_id', String(cursor.sinceId));
  }
  const url = `${CLOUD_API_BASE_URL}/api/notifications/broadcast${params.toString() ? `?${params}` : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetcher(url, {
      method: 'GET',
      headers: etag ? { Accept: 'application/json', 'If-None-Match': etag } : { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 304) return { page: null, etag, notModified: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = parseSyncResponse(await res.json());
    if (!page) throw new Error('bad payload');
    return { page, etag: res.headers.get('ETag'), notModified: false };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUserPage(cursor: InboxState['cursor']): Promise<SyncPage> {
  const sb = getSupabase();
  if (!sb) throw new Error('supabase unavailable');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const { data, error } = await sb
      .rpc('zp_notifications_sync', {
        p_since: cursor?.since ?? null,
        p_since_id: cursor?.sinceId ?? 0,
        p_limit: 50,
      })
      .abortSignal(controller.signal);
    if (error) throw new Error(error.message);
    const page = parseSyncResponse(data);
    if (!page) throw new Error('bad payload');
    return page;
  } finally {
    clearTimeout(timer);
  }
}

async function flushPendingReads(): Promise<void> {
  const s = getState();
  if (s.owner === 'anon' || s.pendingReads.length === 0) return;
  const sb = getSupabase();
  if (!sb) return;
  const ids = s.pendingReads.slice(0, 200);
  const { error } = await sb.rpc('zp_notifications_mark_read', { p_ids: ids });
  if (error) throw new Error(error.message);
  const cur = getState();
  setState({ ...cur, pendingReads: cur.pendingReads.filter((id) => !ids.includes(id)) });
}

let inFlightSync: Promise<InboxNotification[]> | null = null;

/**
 * Pulls what changed since the cursor. Returns the NEW unread notifications (for the preview).
 * `userId` null = signed out (broadcast via Worker).
 */
export function syncInbox(userId: string | null, fetcher: FetchLike = fetch): Promise<InboxNotification[]> {
  if (inFlightSync) return inFlightSync;
  inFlightSync = (async () => {
    const owner = userId ?? 'anon';
    let s = getState();
    if (s.owner !== owner) {
      // account switched: per-user rows differ, keep only broadcast items + local reads
      s = {
        ...emptyInboxState(owner),
        items: s.items.filter((n) => n.broadcast),
        localReadIds: s.localReadIds,
        hasBaseline: s.hasBaseline,
      };
      setState(s);
    }
    if (userId) {
      await flushPendingReads().catch(() => {});
    }

    const fresh: InboxNotification[] = [];
    for (let i = 0; i < MAX_PAGES_PER_SYNC; i++) {
      const cur = getState();
      let page: SyncPage | null;
      if (userId) {
        page = await fetchUserPage(cur.cursor);
      } else {
        const r = await fetchBroadcastPage(cur.cursor, cur.etag, fetcher);
        if (r.notModified) {
          setState({ ...cur, lastSyncAt: Date.now(), hasBaseline: true });
          break;
        }
        page = r.page;
        if (r.etag !== cur.etag) setState({ ...getState(), etag: r.etag });
      }
      if (!page) break;
      const merged = mergeSyncPage(getState(), page, Date.now());
      setState(merged.state);
      fresh.push(...merged.fresh);
      if (!page.hasMore) break;
    }
    return fresh;
  })().finally(() => {
    inFlightSync = null;
  });
  return inFlightSync;
}

let readFlushTimer: ReturnType<typeof setTimeout> | null = null;

export function markInboxRead(ids: number[] | 'all', userId: string | null): void {
  const s = getState();
  const next = applyLocalRead(s, ids, Boolean(userId) && s.owner === userId);
  setState(next);
  if (!userId || next.pendingReads.length === 0) return;
  if (readFlushTimer) clearTimeout(readFlushTimer);
  // batch quick taps into one request
  readFlushTimer = setTimeout(() => {
    readFlushTimer = null;
    flushPendingReads().catch(() => {
      /* kept in pendingReads, retried on next sync */
    });
  }, 800);
}

/* ------------------------------------------------------------------ React binding */

export function useInboxState(): InboxState {
  return useSyncExternalStore(subscribe, getState, getState);
}

const FOREGROUND_INTERVAL_SIGNED_IN_MS = 60_000;
const FOREGROUND_INTERVAL_SIGNED_OUT_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const FIRST_SYNC_DELAY_MS = 2500;
const MIN_GAP_ON_RESUME_MS = 30_000;

/**
 * Keeps the inbox fresh while the app is in the foreground. No timers run while the app is
 * hidden (backgrounded) or offline. Calls `onFresh` with newly-arrived unread notifications.
 */
export function useInboxSync(
  userId: string | null,
  enabled: boolean,
  onFresh: (items: InboxNotification[]) => void
): { syncNow: () => void } {
  const onFreshRef = useRef(onFresh);
  onFreshRef.current = onFresh;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failuresRef = useRef(0);
  const runRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const base = userId ? FOREGROUND_INTERVAL_SIGNED_IN_MS : FOREGROUND_INTERVAL_SIGNED_OUT_MS;

    const clear = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    const schedule = (ms: number) => {
      clear();
      if (cancelled || document.hidden) return;
      timerRef.current = setTimeout(run, ms);
    };
    const run = () => {
      clear();
      if (cancelled) return;
      if (document.hidden) return; // resumes on visibilitychange
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return; // resumes on 'online'
      syncInbox(userId)
        .then((fresh) => {
          if (cancelled) return;
          failuresRef.current = 0;
          if (fresh.length) onFreshRef.current(fresh);
          schedule(base);
        })
        .catch(() => {
          if (cancelled) return;
          failuresRef.current = Math.min(failuresRef.current + 1, 6);
          schedule(Math.min(MAX_BACKOFF_MS, base * 2 ** failuresRef.current));
        });
    };
    runRef.current = run;

    const onVisible = () => {
      if (document.hidden) {
        clear();
        return;
      }
      const since = Date.now() - getState().lastSyncAt;
      if (since >= MIN_GAP_ON_RESUME_MS) run();
      else schedule(Math.max(1000, base - since));
    };
    const onOnline = () => run();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    schedule(FIRST_SYNC_DELAY_MS);

    return () => {
      cancelled = true;
      clear();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [userId, enabled]);

  const syncNow = useCallback(() => runRef.current(), []);
  return { syncNow };
}

/** test helper */
export function __setInboxStateForTests(next: InboxState | null): void {
  state = next;
}
