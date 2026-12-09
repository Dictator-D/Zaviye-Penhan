/**
 * Chat feed helpers for the interrogation screen.
 *
 * Message model (FeedItem in src/types/game.ts):
 *  - `id` is the stable React key AND the idempotency key. For a question it is
 *    `qa-<clientMsgId>`, created when the player presses send, so the optimistic
 *    bubble and the recorded turn are the same element (no remount / no jump).
 *  - display order is the order of the `feed` array (append-only, one in-flight
 *    question per case), never a timestamp sort, so a slow reply cannot reorder.
 *  - `createdAt` (client clock, ms) and `serverTime`/`serverId` (from the Worker)
 *    are optional metadata for timing/diagnostics; older saves simply lack them.
 */
import type { CaseProgress, FeedItem, VerdictType } from '../types/game';

let feedSeq = 0;

/** Collision-free id (time + per-session counter + random), URL-safe for the Worker. */
export function makeClientMsgId(prefix = 'm'): string {
  feedSeq = (feedSeq + 1) % 1_000_000;
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')
      : Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${feedSeq.toString(36)}_${rand}`;
}

export function makeFeedId(kind: 'qa' | 'clue' | 'wrong'): string {
  return `${kind}-${makeClientMsgId('f')}`;
}

export function questionFeedId(clientMsgId: string): string {
  return `qa-${clientMsgId}`;
}

/**
 * Render keys for a feed. Old saves could contain duplicate ids (e.g. `wrong-<Date.now()>`
 * twice in the same millisecond); duplicate keys make React drop or merge bubbles, so the
 * second occurrence gets a deterministic suffix. Order is preserved exactly.
 */
export function feedRenderKeys(feed: readonly FeedItem[]): string[] {
  const seen = new Map<string, number>();
  return feed.map((item, index) => {
    const base = item.id || `${item.kind}-${index}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}~${n}`;
  });
}

/** True when the feed already holds this id (a replayed/duplicate record is ignored). */
export function feedHasId(feed: readonly FeedItem[], id: string | undefined): boolean {
  if (!id) return false;
  for (let i = feed.length - 1; i >= 0; i--) if (feed[i].id === id) return true;
  return false;
}

export interface QuestionTurnInput {
  question: string;
  verdict: VerdictType;
  hint?: string;
  source: 'gemini' | 'offline';
  id?: string;
  createdAt?: number;
  serverId?: string;
  serverTime?: number;
}

/**
 * Appends one answered question to a case (pure; used by App's state reducer).
 * Returns the SAME object when the id is already recorded (idempotent replay).
 */
export function appendQuestionTurn(
  current: CaseProgress,
  maxQuestions: number,
  turn: QuestionTurnInput,
  nowMs: number = Date.now()
): CaseProgress {
  if (turn.id && feedHasId(current.feed, turn.id)) return current;
  const nextCount = Math.min(maxQuestions, current.questionsUsed + 1);
  const item: FeedItem = {
    id: turn.id ?? makeFeedId('qa'),
    kind: 'qa',
    question: turn.question,
    verdict: turn.verdict,
    hint: turn.hint,
    questionNumber: nextCount,
    maxQuestions,
    source: turn.source,
    createdAt: turn.createdAt ?? nowMs,
    ...(turn.serverId ? { serverId: turn.serverId } : {}),
    ...(turn.serverTime ? { serverTime: turn.serverTime } : {}),
  };
  return { ...current, questionsUsed: nextCount, feed: [...current.feed, item] };
}
