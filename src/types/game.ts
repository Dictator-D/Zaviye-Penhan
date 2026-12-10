export type DifficultyTier = 'easy' | 'medium' | 'hard';

export type VerdictType = 'yes' | 'no' | 'close' | 'irrelevant';

export type MainTab = 'home' | 'stages' | 'shop' | 'settings';

export type AiMode = 'live' | 'offline';

export interface ClueItem {
  id: number;
  cost: number;
  text: string;
}

export interface QaRule {
  keywords: string[];
  /** Optional secondary keyword set: if provided, at least one word from keywords AND one from requireAlso must match */
  requireAlso?: string[];
  verdict: VerdictType;
  hint?: string;
}

/**
 * Optional hand-written targeted-hint tier (manifest field `hints`, gentlest first).
 * When a case has none, tiers are generated from its qaRules (see logic/caseHints.ts).
 */
export interface CaseHintTier {
  /** stable id (keeps purchases valid if tiers are reordered); defaults to its position */
  id?: string;
  text: string;
  /** player-question keywords meaning this fact is already uncovered */
  keywords?: string[];
  kind?: 'deadend' | 'fact' | 'direction';
}

export interface MysteryCase {
  id: number;
  season?: 1 | 2;
  slug: string;
  tier: DifficultyTier;
  tierIndex: number; // 1..4 within tier (or 1..N within Season 2)
  title: string;
  preview: string;
  narrative: string;
  hiddenTruth: string;
  maxQuestions: number;
  maxCoinReward: number;
  baseXpReward: number;
  clues: [ClueItem, ClueItem, ClueItem, ClueItem, ClueItem];
  /**
   * Array of concept groups. If the player's answer matches ANY concept group
   * (where all sub-arrays in that group have at least one keyword hit),
   * the answer is accepted as capturing the core hidden truth.
   */
  solutionConceptGroups: string[][][];
  /** Keywords that signal the player is warm (close to the truth) even if wrong */
  warmKeywords: string[];
  /** Structured offline Q&A rules evaluated in order */
  qaRules: QaRule[];
  /** Starter suggestion questions for guided discovery */
  suggestedQuestions: string[];
  /** Optional (manifest v3+): targeted-hint tiers; generated from qaRules when absent */
  hints?: CaseHintTier[];
  /** Optional (manifest v3+): people / suspects shown in «پرونده در یک نگاه» */
  people?: string[];
  /**
   * 1.3.3: false = not designed for AI yes/no questions (answered by the offline rules only).
   * Absent/true = the server judges questions strictly from this case's hidden truth («حقیقت قطعی»).
   */
  aiInterrogation?: boolean;
}

export type PlayerSegmentId = 'completed' | 'active_midway' | 'inactive_midway';

export interface PlayerSegmentSnapshot {
  segment: PlayerSegmentId;
  labelFa: string;
  lastActiveAt: number;
  activeCaseTitle: string;
  contentVersion: number;
  notificationStrategy: 'instant_new_stages' | 'silent_no_interrupt' | 'friendly_reminder';
}

export interface RemoteContentPayload {
  version: number;
  seasonTwoUnlocked?: boolean;
  seasonTwoTitle?: string;
  announcementLabel?: string;
  stages: MysteryCase[];
}

export interface DownloadedContentStore {
  version: number;
  seenVersion: number;
  seasonTwoUnlocked: boolean;
  seasonTwoTitle: string;
  announcementLabel?: string;
  extraCases: MysteryCase[];
  simulatedSeasonTwo: boolean;
}

export type FeedItem =
  | {
      id: string;
      kind: 'qa';
      question: string;
      verdict: VerdictType;
      hint?: string;
      questionNumber: number;
      maxQuestions: number;
      source: 'gemini' | 'offline';
      /** client clock (ms) when the question was sent — optional, absent in old saves */
      createdAt?: number;
      /** Worker reply metadata (optional) */
      serverId?: string;
      serverTime?: number;
    }
  | {
      id: string;
      kind: 'clue';
      clueIndex: number; // 1..5
      text: string;
    }
  | {
      id: string;
      kind: 'wrong_answer';
      attempt: string;
      feedback: string;
      remainingHearts: number;
      createdAt?: number;
    };

export interface CaseProgress {
  caseId: number;
  solved: boolean;
  stars: number; // 0..3
  questionsUsed: number;
  wrongAttempts: number;
  unlockedClues: number[]; // indices 1..5
  feed: FeedItem[];
  coinsEarned: number;
  xpEarned: number;
  clearedViaSolution?: boolean;
  /** ids of targeted hints bought for this case (kept across replays; never charged twice) */
  boughtHints?: string[];
}

export interface DailyChestState {
  currentDay: number; // 1..7
  claimedToday: boolean;
  doubledToday: boolean;
  nextResetAt: number; // epoch ms
}

export interface ReferralState {
  inviteCode: string;
  friendsJoined: number;
  friendsSolved: number;
  coinsEarned: number;
  redeemedCodes: string[];
}

export interface AudioSettings {
  masterMuted: boolean;
  musicEnabled: boolean;
  sfxEnabled: boolean;
}

export interface PlayerState {
  coins: number;
  hearts: number;
  maxHearts: number;
  xp: number;
  activeCaseId: number;
  cases: Record<number, CaseProgress>;
  dailyChest: DailyChestState;
  dailyVideoWatched: number; // 0..5
  referrals: ReferralState;
  aiMode: AiMode;
  audio: AudioSettings;
  tutorialSeen: boolean;
  // New Myket-ready gear & wheel inventory
  freeClueVouchers: number;
  bonusWheelTickets: number;
  luckyWheelNextSpinAt: number;
  luckyWheelAdUsedForWindowAt: number;
  // New segmentation & content version tracking
  lastActiveAt: number;
  playerSegment: PlayerSegmentId;
  contentVersionSeen: number;
  // Account & Cloud Save UX tracking
  accountLinkBonusClaimed: boolean;
  cloudPromptDismissed: boolean;
}

export interface InterrogationResponse {
  verdict: VerdictType;
  hint?: string;
  source: 'gemini' | 'offline';
  modelUsed?: string;
  /** Worker envelope (2026-12): server message id, echoed client id, server clock */
  id?: string;
  clientMsgId?: string | null;
  serverTime?: number;
}

export interface FinalVerdictResponse {
  solved: boolean;
  warmth: 'solved' | 'hot' | 'warm' | 'cold';
  feedback: string;
  source: 'gemini' | 'offline';
  modelUsed?: string;
}

