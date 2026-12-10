/**
 * 1.3.3 part 3: story progress store — local first (instant, offline), cloud copy for signed-in players
 * (migration 022: zp_story_get / zp_story_put with optimistic revisions). A conflict is merged loss-free
 * (logic/story.ts mergeStory) and saved again; a different account's copy is never mixed in.
 */
import { useSyncExternalStore } from 'react';
import { getSupabase } from './supabaseClient';
import { withFallbackTimeout } from '../logic/serverRewards';
import type { StoryChapter } from '../data/storyChapters';
import {
  adoptForOwner,
  applyStoryAction,
  emptyStory,
  mergeStory,
  sanitizeStory,
  type StoryAction,
  type StoryProgress,
  type StoryStep,
} from '../logic/story';

const STORY_KEY = 'zavieh_penhan_story_v1';
const RPC_TIMEOUT_MS = 8000;

function load(): StoryProgress {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORY_KEY) : null;
    return (raw && sanitizeStory(JSON.parse(raw))) || emptyStory(null);
  } catch {
    return emptyStory(null);
  }
}

let current: StoryProgress = load();
let dirty = false;
const listeners = new Set<() => void>();

function commit(next: StoryProgress, markDirty: boolean): void {
  current = next;
  if (markDirty) dirty = true;
  try {
    window.localStorage.setItem(STORY_KEY, JSON.stringify(next));
  } catch {
    // storage full: kept in memory; the cloud copy still saves it
  }
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // a listener never breaks the store
    }
  }
}

export const getStory = (): StoryProgress => current;
export function subscribeStory(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function useStory(): StoryProgress {
  return useSyncExternalStore(subscribeStory, getStory, getStory);
}

/** One player action on a chapter's current stage (blocked actions change nothing). */
export function storyAction(ch: StoryChapter, action: StoryAction): StoryStep {
  const step = applyStoryAction(current, ch, action);
  if (step.progress !== current) {
    commit(step.progress, true);
    scheduleStorySync();
  }
  return step;
}

/* ------------------------------------------------------------------ cloud */
type Rpc = { data: unknown; error: unknown };
async function rpc(fn: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown> | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return null;
    const res = await withFallbackTimeout(sb.rpc(fn, args) as unknown as Promise<Rpc>, { data: null, error: 'timeout' }, RPC_TIMEOUT_MS);
    if (res.error || !res.data || typeof res.data !== 'object') return null;
    return res.data as Record<string, unknown>;
  } catch {
    return null;
  }
}

let owner: string | null = current.owner;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncing: Promise<void> | null = null;

export function scheduleStorySync(delayMs = 1500): void {
  if (!owner) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncStory();
  }, delayMs);
  (syncTimer as unknown as { unref?: () => void }).unref?.();
}

/** Push the local copy; on a revision conflict merge with the server copy and push again (at most 3 rounds). */
export function syncStory(): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    for (let round = 0; round < 3 && owner && dirty; round++) {
      const snap = current;
      const ans = await rpc('zp_story_put', { p_data: snap, p_rev: snap.rev });
      if (!ans) return; // offline / server trouble: stays dirty, retried on the next change / launch / online
      if (ans.ok === true && typeof ans.rev === 'number') {
        // newer local edits made while saving stay dirty and go in the next round
        const edited = current !== snap;
        commit({ ...current, rev: ans.rev }, false);
        dirty = edited;
        continue;
      }
      if (ans.error === 'conflict') {
        const server = sanitizeStory({ ...(ans.data as object | null ?? { v: 1, chapters: {} }), v: 1 }) ?? emptyStory(owner);
        const rev = typeof ans.rev === 'number' ? ans.rev : 0;
        commit({ ...mergeStory(current, { ...server, owner }), owner, rev }, true);
        continue;
      }
      return; // bad_data / rate_limited / locked: keep the local copy, try later
    }
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Pull the cloud copy and merge it in (after sign-in / at launch). */
export async function pullStory(): Promise<void> {
  if (!owner) return;
  const ans = await rpc('zp_story_get');
  if (!ans || ans.ok !== true) return;
  const rev = typeof ans.rev === 'number' ? ans.rev : 0;
  if (ans.data) {
    const server = sanitizeStory({ ...(ans.data as object), v: 1 });
    if (server) {
      const merged = { ...mergeStory(current, { ...server, owner }), owner, rev };
      const changed = JSON.stringify(merged.chapters) !== JSON.stringify(server.chapters);
      commit(merged, changed);
    }
  } else if (rev === 0) {
    commit({ ...current, rev: 0 }, Object.keys(current.chapters).length > 0);
  }
  if (dirty) await syncStory();
}

/** Account changed: a guest copy joins the account, another account's copy is never mixed in. */
export function setStoryOwner(uid: string | null): void {
  owner = uid;
  const adopted = adoptForOwner(current, uid);
  if (adopted !== current) commit(adopted, Boolean(uid) && Object.keys(adopted.chapters).length > 0);
  if (uid) void pullStory();
}

/** test hook */
export function __resetStoryForTests(p: StoryProgress, o: string | null): void {
  current = p;
  owner = o;
  dirty = false;
}
