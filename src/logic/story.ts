/**
 * 1.3.3 part 3: story mode progress (pure). Versioned (schema v1) and owned by one account (or the device for a
 * guest) so two accounts on one phone never mix. Saved locally at once and in the cloud (migration 022,
 * optimistic revision). Two copies are merged without loss: per chapter the furthest stage wins, recorded clues
 * are united, decisions keep the solved answer.
 */
import { STORY_CHAPTERS, type StoryChapter, type StoryStage } from '../data/storyChapters';

export const STORY_SCHEMA = 1;

export interface ChapterProgress {
  /** index of the next stage to do (stages.length = chapter done) */
  stage: number;
  clues: string[];
  /** decision stage id → wrong tries before the right one (solved when present in `solved`) */
  tries: Record<string, number>;
  solved: string[];
  doneAt: number;
}

export interface StoryProgress {
  v: number;
  /** account uid, or null for a guest on this device */
  owner: string | null;
  /** server revision this copy is based on (0 = never saved) */
  rev: number;
  updatedAt: number;
  chapters: Record<string, ChapterProgress>;
}

export const emptyChapter = (): ChapterProgress => ({ stage: 0, clues: [], tries: {}, solved: [], doneAt: 0 });

export function emptyStory(owner: string | null = null): StoryProgress {
  return { v: STORY_SCHEMA, owner, rev: 0, updatedAt: 0, chapters: {} };
}

const ids = (list: unknown, allowed: Set<string>): string[] =>
  Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === 'string' && allowed.has(x)))] : [];

/** Validates untrusted JSON (local storage / server) against the chapters this build knows. */
export function sanitizeStory(raw: unknown, chapters: StoryChapter[] = STORY_CHAPTERS): StoryProgress | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (d.v !== STORY_SCHEMA) return null;
  const out = emptyStory(typeof d.owner === 'string' ? d.owner : null);
  out.rev = typeof d.rev === 'number' && d.rev >= 0 ? Math.floor(d.rev) : 0;
  out.updatedAt = typeof d.updatedAt === 'number' ? d.updatedAt : 0;
  const src = d.chapters && typeof d.chapters === 'object' ? (d.chapters as Record<string, unknown>) : {};
  for (const ch of chapters) {
    const c = src[ch.id] as Record<string, unknown> | undefined;
    if (!c || typeof c !== 'object') continue;
    const clueIds = new Set(ch.stages.filter((s) => s.kind === 'clue').map((s) => s.id));
    const decIds = new Set(ch.stages.filter((s) => s.kind === 'decision').map((s) => s.id));
    const tries: Record<string, number> = {};
    if (c.tries && typeof c.tries === 'object') {
      for (const [k, v] of Object.entries(c.tries as Record<string, unknown>)) {
        if (decIds.has(k) && typeof v === 'number' && v >= 0) tries[k] = Math.min(Math.floor(v), 99);
      }
    }
    out.chapters[ch.id] = {
      stage: typeof c.stage === 'number' ? Math.min(Math.max(Math.floor(c.stage), 0), ch.stages.length) : 0,
      clues: ids(c.clues, clueIds),
      tries,
      solved: ids(c.solved, decIds),
      doneAt: typeof c.doneAt === 'number' ? c.doneAt : 0,
    };
  }
  return out;
}

/** Loss-free merge of two copies of the same owner's progress. */
export function mergeStory(a: StoryProgress, b: StoryProgress): StoryProgress {
  const out: StoryProgress = {
    v: STORY_SCHEMA,
    owner: a.owner ?? b.owner,
    rev: Math.max(a.rev, b.rev),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    chapters: {},
  };
  for (const id of new Set([...Object.keys(a.chapters), ...Object.keys(b.chapters)])) {
    const x = a.chapters[id] ?? emptyChapter();
    const y = b.chapters[id] ?? emptyChapter();
    const tries: Record<string, number> = { ...y.tries };
    for (const [k, v] of Object.entries(x.tries)) tries[k] = Math.max(v, tries[k] ?? 0);
    const doneAt = x.doneAt && y.doneAt ? Math.min(x.doneAt, y.doneAt) : x.doneAt || y.doneAt;
    out.chapters[id] = {
      stage: Math.max(x.stage, y.stage),
      clues: [...new Set([...x.clues, ...y.clues])],
      tries,
      solved: [...new Set([...x.solved, ...y.solved])],
      doneAt,
    };
  }
  return out;
}

export function chapterProgress(p: StoryProgress, id: string): ChapterProgress {
  return p.chapters[id] ?? emptyChapter();
}

export function isChapterDone(p: StoryProgress, ch: StoryChapter): boolean {
  return chapterProgress(p, ch.id).stage >= ch.stages.length;
}

export type ChapterLock = { open: true } | { open: false; reason: 'previous' | 'case'; caseId?: number };

/**
 * A chapter opens when the previous one is done and its case is open on the season map (the story never
 * skips the normal case order).
 */
export function chapterLock(
  p: StoryProgress,
  index: number,
  caseUnlocked: (caseId: number) => boolean,
  chapters: StoryChapter[] = STORY_CHAPTERS
): ChapterLock {
  const ch = chapters[index];
  if (!ch) return { open: false, reason: 'previous' };
  if (index > 0 && !isChapterDone(p, chapters[index - 1])) return { open: false, reason: 'previous' };
  if (!caseUnlocked(ch.caseId)) return { open: false, reason: 'case', caseId: ch.caseId };
  return { open: true };
}

export function currentStage(p: StoryProgress, ch: StoryChapter): StoryStage | null {
  return ch.stages[chapterProgress(p, ch.id).stage] ?? null;
}

function withChapter(p: StoryProgress, ch: StoryChapter, next: ChapterProgress, now: number): StoryProgress {
  const done = next.stage >= ch.stages.length;
  return {
    ...p,
    updatedAt: now,
    chapters: { ...p.chapters, [ch.id]: { ...next, doneAt: done ? next.doneAt || now : 0 } },
  };
}

export type StoryAction =
  | { kind: 'continue' } // intro / conclusion read
  | { kind: 'record_clue' }
  | { kind: 'case_done'; solved: boolean }
  | { kind: 'decide'; option: number };

export type StoryStep = { progress: StoryProgress; result: 'advanced' | 'wrong' | 'blocked' | 'done' };

/**
 * Applies one player action to the CURRENT stage of a chapter. Actions that do not belong to the current
 * stage are refused ('blocked'), so a double tap or a stale screen can never skip a stage.
 */
export function applyStoryAction(p: StoryProgress, ch: StoryChapter, action: StoryAction, now = Date.now()): StoryStep {
  const cp = chapterProgress(p, ch.id);
  const stage = ch.stages[cp.stage];
  if (!stage) return { progress: p, result: 'done' };
  const advance = (extra: Partial<ChapterProgress> = {}): StoryStep => ({
    progress: withChapter(p, ch, { ...cp, ...extra, stage: cp.stage + 1 }, now),
    result: 'advanced',
  });
  switch (stage.kind) {
    case 'intro':
    case 'conclusion':
      return action.kind === 'continue' ? advance() : { progress: p, result: 'blocked' };
    case 'clue':
      return action.kind === 'record_clue'
        ? advance({ clues: cp.clues.includes(stage.id) ? cp.clues : [...cp.clues, stage.id] })
        : { progress: p, result: 'blocked' };
    case 'case':
      return action.kind === 'case_done' && action.solved ? advance() : { progress: p, result: 'blocked' };
    case 'decision': {
      if (action.kind !== 'decide') return { progress: p, result: 'blocked' };
      if (action.option === stage.correct) return advance({ solved: [...new Set([...cp.solved, stage.id])] });
      const tries = { ...cp.tries, [stage.id]: Math.min((cp.tries[stage.id] ?? 0) + 1, 99) };
      return { progress: withChapter(p, ch, { ...cp, tries }, now), result: 'wrong' };
    }
  }
}

/**
 * The decision stage is shown only with its clues recorded: they are the evidence the right answer rests on.
 * (Clue stages come before the decision in every chapter, so this holds by construction; kept as a guard.)
 */
export function decisionEvidence(p: StoryProgress, ch: StoryChapter): StoryStage[] {
  const cp = chapterProgress(p, ch.id);
  return ch.stages.filter((s) => s.kind === 'clue' && cp.clues.includes(s.id));
}

export function storySummary(p: StoryProgress, chapters: StoryChapter[] = STORY_CHAPTERS): { done: number; total: number } {
  return { done: chapters.filter((c) => isChapterDone(p, c)).length, total: chapters.length };
}

/** Which copy to start from after a sign-in: a guest copy joins the account; another account's copy is dropped. */
export function adoptForOwner(local: StoryProgress, owner: string | null): StoryProgress {
  if (local.owner === owner) return local;
  if (local.owner === null && owner) return { ...local, owner, rev: 0 };
  return emptyStory(owner);
}
