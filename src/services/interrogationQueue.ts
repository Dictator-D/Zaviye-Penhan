/**
 * Per-case in-flight question registry (module level, outlives the case screen).
 *
 * Why: the case screen unmounts when the player taps back / opens the next case while
 * a reply is still on its way. Before, the reply was recorded "blind" and a re-opened
 * screen showed nothing pending (and allowed a second send in parallel), so messages
 * appeared to vanish and then pop in out of nowhere. Now:
 *  - at most ONE question per case is in flight (a second tap / double submit is ignored)
 *  - the pending bubble is restored when the screen is opened again
 *  - the reply is always recorded exactly once, into the case it was asked in,
 *    and the pending entry is cleared in the same tick (one React render, no flicker)
 */
import { useSyncExternalStore } from 'react';
import { makeClientMsgId } from '../logic/chatFeed';

export interface PendingQuestion {
  caseId: number;
  clientMsgId: string;
  question: string;
  startedAt: number;
}

type Listener = () => void;

const pending = new Map<number, PendingQuestion>();
const listeners = new Set<Listener>();

function notify(): void {
  for (const l of [...listeners]) l();
}

export function getPendingQuestion(caseId: number): PendingQuestion | null {
  return pending.get(caseId) ?? null;
}

export function subscribePendingQuestions(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface SendQuestionArgs<R> {
  caseId: number;
  question: string;
  /** performs the request; should not reject (aiClient never does) */
  run: (clientMsgId: string) => Promise<R>;
  /** used if `run` rejects anyway, so the player's message is never lost */
  fallback: () => R;
  /** records the turn; called exactly once */
  onSettled: (result: R, p: PendingQuestion) => void;
  now?: () => number;
}

/** Starts a question unless one is already in flight for this case. Returns null when ignored. */
export function sendQuestion<R>(args: SendQuestionArgs<R>): PendingQuestion | null {
  if (pending.has(args.caseId)) return null;
  const p: PendingQuestion = {
    caseId: args.caseId,
    clientMsgId: makeClientMsgId('q'),
    question: args.question,
    startedAt: (args.now ?? Date.now)(),
  };
  pending.set(args.caseId, p);
  notify();

  const finish = (result: R) => {
    try {
      args.onSettled(result, p);
    } finally {
      if (pending.get(args.caseId) === p) pending.delete(args.caseId);
      notify();
    }
  };

  let promise: Promise<R>;
  try {
    promise = args.run(p.clientMsgId);
  } catch {
    promise = Promise.reject(new Error('run threw'));
  }
  promise.then(finish, () => finish(args.fallback()));
  return p;
}

/** React binding: the pending question of one case (re-renders only when it changes). */
export function usePendingQuestion(caseId: number): PendingQuestion | null {
  return useSyncExternalStore(
    subscribePendingQuestions,
    () => getPendingQuestion(caseId),
    () => null
  );
}

/** test helper */
export function __resetPendingQuestionsForTests(): void {
  pending.clear();
  notify();
}
