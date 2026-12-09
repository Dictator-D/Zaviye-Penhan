/**
 * Targeted hints («راهنمای هدفمند») and the case-at-a-glance summary («پرونده در یک نگاه»).
 *
 * Fully offline and deterministic: everything is derived from data every case already
 * carries (qaRules + solutionConceptGroups), or from the optional manifest field
 * `hints` when a case provides hand-written tiers. Nothing here talks to the network.
 *
 * A targeted hint is a fact the player has NOT uncovered yet: the hint whose rule none of
 * the player's questions has matched so far. Hints that would give away the solution are
 * never generated (a rule whose keywords — or whose answer text — satisfy the solution
 * concept groups is skipped; the instant-solve card is the way to see the truth).
 */
import type { CaseHintTier, CaseProgress, FeedItem, MysteryCase, PlayerState, VerdictType } from '../types/game';
import { evaluateVerdictOffline, normalizePersianText } from './gameRules';

/** Flat price of one targeted hint (between clue 1 = 15 and clue 2 = 25 coins). */
export const TARGETED_HINT_COST = 20;

export type HintKind = 'deadend' | 'fact' | 'direction';

export interface ResolvedHint {
  id: string;
  text: string;
  kind: HintKind;
  /** normalized keywords whose presence in a player question means this fact is already known */
  keywords: string[];
}

/** Hint texts that only comment on the player's question and carry no fact. */
const META_PATTERNS = [
  'حدس زدی',
  'رسیدی',
  'پیدا کردی',
  'مسیر',
  'سؤال',
  'سوال',
  'بررسی کن',
  'جواب نهایی',
  'ثبت',
  'فرض را',
  'زاویه دیگری',
  'دقیق',
  'درست می',
  'زدی',
  'آفرین',
];

function isMetaHint(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 4) return true;
  return META_PATTERNS.some((p) => text.includes(p));
}

function solutionWords(caseItem: MysteryCase): Set<string> {
  // words that ALONE solve the case (single-list concept groups)
  const out = new Set<string>();
  for (const group of caseItem.solutionConceptGroups ?? []) {
    if (group.length === 1) for (const w of group[0]) out.add(normalizePersianText(w));
  }
  return out;
}

function revealsSolution(caseItem: MysteryCase, text: string, keywords: string[]): boolean {
  const solving = solutionWords(caseItem);
  if (keywords.some((k) => solving.has(normalizePersianText(k)))) return true;
  if (!caseItem.solutionConceptGroups?.length) return false;
  return evaluateVerdictOffline(caseItem, text).solved;
}

function stripLeadingYesNo(text: string): string {
  return text
    .replace(/^\s*(بله|خیر|آره)[،,!:]?\s+/u, '')
    .replace(/^\s*نه[،,!:]\s*/u, '')
    .replace(/^\s*(بسیار نزدیک|خیلی نزدیک|گرم شدی|نزدیک شدی)[!؛،:.]*\s*(اما\s+)?/u, '')
    .trim();
}

const KIND_ORDER: Record<HintKind, number> = { deadend: 0, fact: 1, direction: 2 };

function kindForVerdict(v: VerdictType): HintKind | null {
  if (v === 'no' || v === 'irrelevant') return 'deadend';
  if (v === 'yes') return 'fact';
  if (v === 'close') return 'direction';
  return null;
}

function isValidManifestTier(t: unknown): t is CaseHintTier {
  return Boolean(t) && typeof (t as CaseHintTier).text === 'string' && (t as CaseHintTier).text.trim().length > 0;
}

/**
 * Ordered hint tiers for a case, gentlest first.
 *  - Manifest `hints` (optional) win when present and valid, in their given order.
 *  - Otherwise generated from qaRules: dead ends (no/irrelevant) → facts (yes) → directions (close),
 *    keeping rule order inside each group; meta comments and solution-revealing rules are dropped;
 *    duplicate texts are merged.
 */
export function getCaseHintTiers(caseItem: MysteryCase): ResolvedHint[] {
  const manifest = Array.isArray(caseItem.hints) ? caseItem.hints.filter(isValidManifestTier) : [];
  if (manifest.length > 0) {
    return manifest.map((h, i) => ({
      id: typeof h.id === 'string' && h.id.trim() ? `m:${h.id.trim()}` : `m${i + 1}`,
      text: h.text.trim(),
      kind: h.kind === 'deadend' || h.kind === 'direction' ? h.kind : 'fact',
      keywords: (Array.isArray(h.keywords) ? h.keywords : [])
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map(normalizePersianText),
    }));
  }

  const seen = new Set<string>();
  const generated: Array<ResolvedHint & { order: number }> = [];
  (caseItem.qaRules ?? []).forEach((rule, idx) => {
    if (!rule || !Array.isArray(rule.keywords) || !rule.hint) return;
    const kind = kindForVerdict(rule.verdict);
    if (!kind) return;
    const text = stripLeadingYesNo(rule.hint);
    if (!text || isMetaHint(text)) return;
    if (revealsSolution(caseItem, text, rule.keywords)) return;
    const dedupe = normalizePersianText(text);
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    generated.push({
      id: `r${idx}`,
      text,
      kind,
      keywords: rule.keywords.map(normalizePersianText).filter(Boolean),
      order: KIND_ORDER[kind] * 1000 + idx,
    });
  });
  return generated.sort((a, b) => a.order - b.order).map(({ order: _o, ...h }) => h);
}

function askedQuestions(feed: FeedItem[]): string[] {
  return feed
    .filter((f): f is Extract<FeedItem, { kind: 'qa' }> => f.kind === 'qa')
    .map((f) => normalizePersianText(f.question));
}

/** True when one of the player's questions already touched this hint's keywords. */
export function isHintCovered(hint: ResolvedHint, questions: string[]): boolean {
  if (hint.keywords.length === 0) return false;
  return questions.some((q) => hint.keywords.some((k) => k && q.includes(k)));
}

export interface TargetedHintPick {
  hint: ResolvedHint;
  /** 1-based position among the case's tiers */
  tierNumber: number;
  totalTiers: number;
}

/**
 * The next hint worth buying: the gentlest tier the player has neither bought nor already
 * uncovered with a question. null when nothing useful is left (every tier is bought or
 * already covered by the player's own questions) — so coins are never spent on a fact the
 * player already has.
 */
export function pickTargetedHint(
  caseItem: MysteryCase,
  progress: Pick<CaseProgress, 'feed' | 'boughtHints'>
): TargetedHintPick | null {
  const tiers = getCaseHintTiers(caseItem);
  const bought = new Set(progress.boughtHints ?? []);
  const questions = askedQuestions(progress.feed ?? []);
  const notBought = tiers.filter((t) => !bought.has(t.id));
  const pick = notBought.find((t) => !isHintCovered(t, questions));
  if (!pick) return null;
  return { hint: pick, tierNumber: tiers.indexOf(pick) + 1, totalTiers: tiers.length };
}

/** Hints already bought for this case, in tier order (unknown ids from older content are skipped). */
export function getBoughtHints(caseItem: MysteryCase, progress: Pick<CaseProgress, 'boughtHints'>): ResolvedHint[] {
  const bought = new Set(progress.boughtHints ?? []);
  return getCaseHintTiers(caseItem).filter((t) => bought.has(t.id));
}

export type HintPurchaseResult =
  | { ok: true; state: PlayerState; charged: number }
  | { ok: false; reason: 'already_bought' | 'insufficient_coins' | 'unknown_hint'; state: PlayerState };

/**
 * Pure purchase: charges TARGETED_HINT_COST once per (case, hint id). Buying the same hint
 * again is a no-op that returns the SAME state object (never charges twice).
 */
export function applyHintPurchase(
  state: PlayerState,
  caseItem: MysteryCase,
  hintId: string,
  cost: number = TARGETED_HINT_COST
): HintPurchaseResult {
  if (!getCaseHintTiers(caseItem).some((t) => t.id === hintId)) {
    return { ok: false, reason: 'unknown_hint', state };
  }
  const current = state.cases[caseItem.id];
  const bought = current?.boughtHints ?? [];
  if (bought.includes(hintId)) return { ok: false, reason: 'already_bought', state };
  if (state.coins < cost) return { ok: false, reason: 'insufficient_coins', state };
  const base: CaseProgress =
    current ??
    ({
      caseId: caseItem.id,
      solved: false,
      stars: 0,
      questionsUsed: 0,
      wrongAttempts: 0,
      unlockedClues: [],
      feed: [],
      coinsEarned: 0,
      xpEarned: 0,
      clearedViaSolution: false,
    } as CaseProgress);
  return {
    ok: true,
    charged: cost,
    state: {
      ...state,
      coins: state.coins - cost,
      cases: { ...state.cases, [caseItem.id]: { ...base, boughtHints: [...bought, hintId] } },
    },
  };
}

/* ==================== «پرونده در یک نگاه» ==================== */

export interface SummaryFact {
  id: string;
  text: string;
  verdict: VerdictType;
}

export interface CaseSummary {
  brief: string;
  people: string[];
  confirmed: SummaryFact[]; // answered «بله»
  close: SummaryFact[]; // answered «نزدیک شدی»
  ruledOut: SummaryFact[]; // answered «خیر»
  clues: Array<{ index: number; text: string }>;
  hints: ResolvedHint[];
  questionsUsed: number;
  maxQuestions: number;
  wrongAttempts: number;
}

/** Derives the at-a-glance sheet from the case and the persisted chat feed (no AI, no network). */
export function deriveCaseSummary(caseItem: MysteryCase, progress: CaseProgress): CaseSummary {
  const confirmed: SummaryFact[] = [];
  const close: SummaryFact[] = [];
  const ruledOut: SummaryFact[] = [];
  const seen = new Set<string>();
  const clues: CaseSummary['clues'] = [];
  for (const item of progress.feed ?? []) {
    if (item.kind === 'clue') {
      if (!clues.some((c) => c.index === item.clueIndex)) clues.push({ index: item.clueIndex, text: item.text });
      continue;
    }
    if (item.kind !== 'qa') continue;
    const key = `${item.verdict}:${normalizePersianText(item.question)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fact = { id: item.id, text: item.question.trim(), verdict: item.verdict };
    if (item.verdict === 'yes') confirmed.push(fact);
    else if (item.verdict === 'close') close.push(fact);
    else if (item.verdict === 'no') ruledOut.push(fact);
  }
  clues.sort((a, b) => a.index - b.index);
  return {
    brief: caseItem.narrative,
    people: Array.isArray(caseItem.people)
      ? caseItem.people.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim())
      : [],
    confirmed,
    close,
    ruledOut,
    clues,
    hints: getBoughtHints(caseItem, progress),
    questionsUsed: progress.questionsUsed,
    maxQuestions: caseItem.maxQuestions,
    wrongAttempts: progress.wrongAttempts ?? 0,
  };
}

/* ==================== stage list status ==================== */

export type CaseListStatus = 'locked' | 'new' | 'in_progress' | 'solved';

export function getCaseListStatus(unlocked: boolean, progress: CaseProgress | undefined): CaseListStatus {
  if (progress?.solved) return 'solved';
  if (!unlocked) return 'locked';
  const started = Boolean(progress && (progress.questionsUsed > 0 || (progress.feed?.length ?? 0) > 0));
  return started ? 'in_progress' : 'new';
}
