import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { TIER_CONFIG } from '../data/cases';
import {
  HEART_RECOVERY_COIN_COST,
  getAssignedDifficultyTier,
  getInstantSolveCost,
  evaluateQuestionOffline,
  getNextClueInfo,
  toPersianDigits,
} from '../logic/gameRules';
import { feedRenderKeys, questionFeedId } from '../logic/chatFeed';
import {
  sendQuestion,
  usePendingQuestion,
  type PendingQuestion,
} from '../services/interrogationQueue';
import { useChatAutoScroll } from './useChatAutoScroll';
import { useKeyboardOpen } from './useKeyboardOpen';
import {
  TARGETED_HINT_COST,
  deriveCaseSummary,
  pickTargetedHint,
  type ResolvedHint,
} from '../logic/caseHints';
import type {
  CaseProgress,
  FeedItem,
  MysteryCase,
  PlayerState,
  VerdictType,
} from '../types/game';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  CloseIcon,
  ClueVoucherIcon,
  FocusBulbIcon,
  GoldMedallionCoinIcon,
  HeroMagnifierIcon,
  PadlockIcon,
  SendArrowUpIcon,
  SparkleBadgeIcon,
  StarIcon,
} from './icons/DetectiveIcons';
import { FocusBulbCapsule } from './TactileUI';
import { RollingNumber } from './RollingNumber';
import { askInterrogator, judgeFinalVerdict } from '../services/aiClient';
import { soundEngine } from '../audio/soundEngine';
import { useReducedMotionMode } from './MotionPreference';

/** Optional message metadata passed with a recorded question (stable id = idempotency key). */
export interface RecordQuestionMeta {
  id: string;
  createdAt: number;
  serverId?: string;
  serverTime?: number;
}

export interface CaseSolveSummary {
  stars: 1 | 2 | 3;
  coins: number;
  xp: number;
  nextCaseId: number | null;
  questionsUsed: number;
  cluesUsed: number;
  wrongAttempts: number;
  isReplay: boolean;
  improvedStars: boolean;
  clearedViaSolution: boolean;
}

/** 1.3.3: result of one tap on «رد کردن با ۳ ویدیو» (one ad per tap; the third one clears the case). */
export type SkipCaseResult =
  | { status: 'busy' }
  | { status: 'progress'; watched: number }
  | { status: 'error'; message: string; watched: number }
  | { status: 'done'; summary: CaseSolveSummary };

interface ActiveCaseScreenProps {
  caseItem: MysteryCase;
  allCases: MysteryCase[];
  seasonTwoTitle: string;
  progress: CaseProgress;
  state: PlayerState;
  onBack: () => void;
  onGoToShop: () => void;
  onRecordQuestion: (
    caseId: number,
    question: string,
    verdict: VerdictType,
    hint: string | undefined,
    source: 'gemini' | 'offline',
    meta?: RecordQuestionMeta
  ) => void;
  onUnlockClue: (caseId: number, clueIndex: number, cost: number, text: string) => boolean;
  /** buys one targeted hint (idempotent per hint id); false when it could not be paid */
  onBuyHint?: (caseId: number, hintId: string) => boolean;
  onRecordWrongVerdict: (caseId: number, attempt: string, feedback: string) => void;
  onSolveCase: (caseId: number) => CaseSolveSummary;
  onInstantSolveCase: (
    caseId: number
  ) => { ok: true; summary: CaseSolveSummary } | { ok: false; message: string };
  /** 1.3.3: skip this case by watching 3 rewarded ads */
  onSkipCaseWithAds?: (caseId: number) => Promise<SkipCaseResult>;
  /** rewarded skip-ads already watched for this case (0..3, kept across app restarts) */
  skipAdsWatched?: number;
  onShowInsufficientCoinsToast: (message: string) => void;
  onRecoverHeartsWithCoins: () => boolean;
  onRecoverHeartsWithVideo: () => void;
  onOpenNextCase: (nextCaseId: number) => void;
  onReplayCase: (caseId: number) => void;
}

const VERDICT_META: Record<VerdictType, { label: string; badgeClass: string }> = {
  yes: {
    label: 'بله',
    badgeClass: 'bg-[#14B8A6] text-[#0B101B] shadow-[0_3px_0_#0F766E]',
  },
  no: {
    label: 'خیر',
    badgeClass: 'bg-[#F43F5E] text-[#F8FAFC] shadow-[0_3px_0_#BE123C]',
  },
  close: {
    label: 'نزدیک شدی',
    badgeClass: 'bg-[#F59E0B] text-[#0B101B] shadow-[0_3px_0_#B45309]',
  },
  irrelevant: {
    label: 'بی‌ربط',
    badgeClass: 'bg-[#334155] text-[#F8FAFC] shadow-[0_3px_0_#1E293B]',
  },
};

const CONFETTI_PIECES = [
  { id: 1, x: -115, y: -95, r: 45, c: '#F59E0B', w: 10, h: 6 },
  { id: 2, x: -75, y: -125, r: -30, c: '#14B8A6', w: 8, h: 8 },
  { id: 3, x: -30, y: -135, r: 70, c: '#F43F5E', w: 10, h: 5 },
  { id: 4, x: 25, y: -140, r: -55, c: '#FBBF24', w: 9, h: 6 },
  { id: 5, x: 80, y: -115, r: 28, c: '#14B8A6', w: 8, h: 8 },
  { id: 6, x: 120, y: -85, r: -72, c: '#F59E0B', w: 11, h: 6 },
  { id: 7, x: -128, y: -35, r: 120, c: '#F43F5E', w: 7, h: 7 },
  { id: 8, x: 125, y: -25, r: -110, c: '#FBBF24', w: 9, h: 5 },
  { id: 9, x: -95, y: 25, r: 50, c: '#14B8A6', w: 9, h: 6 },
  { id: 10, x: 98, y: 30, r: -40, c: '#F43F5E', w: 8, h: 6 },
  { id: 11, x: -50, y: -80, r: 85, c: '#F8FAFC', w: 6, h: 6 },
  { id: 12, x: 55, y: -78, r: -95, c: '#F8FAFC', w: 6, h: 6 },
];

/* ==================== CHAT FEED (memoized, stable keys, no re-entry animations) ==================== */

interface ChatFeedListProps {
  feed: FeedItem[];
  pending: PendingQuestion | null;
}

/**
 * Renders the interrogation turns in array order.
 *  - keys are the persisted feed ids (deduplicated for legacy saves), never indexes
 *  - turns that already existed when the screen opened render in their final state
 *    (no 12 springs firing at once when re-opening a long case)
 *  - the optimistic question bubble uses the SAME key as the turn it becomes
 *    (`qa-<clientMsgId>`), so when the reply lands the bubble stays put and only the
 *    verdict badge animates in — no unmount/remount, no jump, nothing disappears
 */
const ChatFeedListInner: React.FC<ChatFeedListProps> = ({ feed, pending }) => {
  // ids present on first render: shown without an entrance animation
  const initialIdsRef = useRef<Set<string> | null>(null);
  if (initialIdsRef.current === null) {
    initialIdsRef.current = new Set(feed.map((f) => f.id));
  }
  const initialIds = initialIdsRef.current;
  const keys = useMemo(() => feedRenderKeys(feed), [feed]);
  const pendingKey = pending ? questionFeedId(pending.clientMsgId) : null;
  const pendingAlreadyRecorded = pendingKey ? keys.includes(pendingKey) : false;

  const nodes = feed.map((item, index) => {
    const key = keys[index];
    const animateIn = !initialIds.has(item.id);
    if (item.kind === 'clue') {
      return (
        <motion.div
          key={key}
          initial={animateIn ? { opacity: 0, rotateX: -72, y: 12 } : false}
          animate={{ opacity: 1, rotateX: 0, y: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 24 }}
          style={{ transformPerspective: 800 }}
          className="rounded-[20px] bg-[#221D14] border-2 border-[#F59E0B]/65 p-4 space-y-1.5 shadow-[0_8px_20px_rgba(4,7,15,0.45)]"
        >
          <div className="flex items-center gap-1.5 text-xs font-black text-[#FBBF24]">
            <HeroMagnifierIcon size={16} />
            <span>مدرک و سرنخ {toPersianDigits(item.clueIndex)}</span>
          </div>
          <p className="text-[13px] leading-[1.8] text-[#F8FAFC] break-words [overflow-wrap:anywhere]">
            {item.text}
          </p>
        </motion.div>
      );
    }

    if (item.kind === 'wrong_answer') {
      return (
        <motion.div
          key={key}
          initial={animateIn ? { opacity: 0, y: 14 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 340, damping: 24 }}
          className="space-y-2.5"
        >
          <div className="flex justify-start">
            <div className="max-w-[84%] rounded-[20px] rounded-tr-[4px] bg-[#163138] border border-[#14B8A6]/50 px-4 py-2.5 text-xs text-[#F8FAFC] break-words [overflow-wrap:anywhere]">
              <div className="text-[10px] font-black text-[#2DD4BF] mb-1">حدس نهایی تو</div>
              <p className="leading-[1.8]">{item.attempt}</p>
            </div>
          </div>
          <div className="flex justify-end">
            <motion.div
              initial={animateIn ? { opacity: 0, x: -18, scale: 0.92 } : false}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24 }}
              className="max-w-[86%] rounded-[20px] rounded-tl-[4px] bg-[#28151D] border border-[#F43F5E]/65 px-4 py-3 space-y-1.5 shadow-[0_6px_16px_rgba(4,7,15,0.45)] break-words [overflow-wrap:anywhere]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-black text-[#FB7185]">
                  <FocusBulbIcon size={15} active={false} cracking />
                  ۱ لامپ تمرکز سوخت
                </span>
                <span className="text-[10px] font-bold text-[#94A3B8] tabular-nums shrink-0">
                  باقی‌مانده: {toPersianDigits(item.remainingHearts)}
                </span>
              </div>
              <p className="text-xs leading-[1.8] text-[#F8FAFC]">{item.feedback}</p>
            </motion.div>
          </div>
        </motion.div>
      );
    }

    // Standard Q&A Turn
    const vMeta = VERDICT_META[item.verdict] ?? VERDICT_META.irrelevant;
    return (
      <div key={key} className="space-y-2.5">
        {/* Player Question Bubble (same element as the optimistic bubble it replaces) */}
        <motion.div
          initial={animateIn ? { opacity: 0, y: 26, scale: 0.92 } : false}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 380, damping: 24 }}
          className="flex justify-start"
        >
          <div className="max-w-[84%] rounded-[20px] rounded-tr-[4px] bg-[#1E2942] border border-[#314369] px-4 py-2.5 text-[13px] leading-[1.8] text-[#F8FAFC] break-words [overflow-wrap:anywhere] shadow-[0_4px_12px_rgba(4,7,15,0.35)] transition-colors duration-300">
            {item.question}
          </div>
        </motion.div>

        {/* AI Investigator 3D-Lipped Verdict Badge + Counter + 1-line Investigator Note */}
        <div className="flex justify-end">
          <div className="max-w-[86%] flex flex-col items-end gap-1.5">
            <motion.div
              initial={animateIn ? { opacity: 0, x: -20, scale: 0.8 } : false}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={{ type: 'spring', stiffness: 460, damping: 22 }}
              className="flex items-center gap-2"
            >
              <span className="text-[10px] font-bold text-[#94A3B8] tabular-nums whitespace-nowrap">
                سؤال {toPersianDigits(item.questionNumber)} از{' '}
                {toPersianDigits(item.maxQuestions)}
              </span>
              <span
                className={`px-4 py-1.5 rounded-full text-xs font-black tracking-tight whitespace-nowrap leading-none ${vMeta.badgeClass}`}
              >
                {vMeta.label}
              </span>
            </motion.div>
            {item.hint && (
              <motion.div
                initial={animateIn ? { opacity: 0, y: 6 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.08, duration: 0.2 }}
                className="rounded-[16px] rounded-tl-[4px] bg-[#151D2E] border border-[#263450] px-3.5 py-2.5 text-[12.5px] leading-[1.85] text-[#AAB6C8] text-right break-words [overflow-wrap:anywhere]"
              >
                {item.hint}
              </motion.div>
            )}
          </div>
        </div>
      </div>
    );
  });

  if (pending && pendingKey && !pendingAlreadyRecorded) {
    // Optimistic Launched Question Bubble while AI Thinks — same key/structure as its QA turn
    nodes.push(
      <div key={pendingKey} className="space-y-2.5">
        <motion.div
          initial={{ opacity: 0, y: 38, scale: 0.88 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="flex justify-start"
        >
          <div className="max-w-[84%] rounded-[20px] rounded-tr-[4px] bg-[#1E2942] border border-[#F59E0B]/55 px-4 py-2.5 text-[13px] leading-[1.8] text-[#F8FAFC] break-words [overflow-wrap:anywhere] shadow-[0_4px_12px_rgba(4,7,15,0.35)] transition-colors duration-300">
            {pending.question}
          </div>
        </motion.div>
      </div>
    );
  }

  return <>{nodes}</>;
};

const ChatFeedList = React.memo(
  ChatFeedListInner,
  (a, b) =>
    a.pending === b.pending &&
    (a.feed === b.feed || (a.feed.length === 0 && b.feed.length === 0))
);

/* ==================== «پرونده در یک نگاه» building blocks ==================== */

const SUMMARY_TONES = {
  amber: 'text-[#FBBF24]',
  mint: 'text-[#2DD4BF]',
  rose: 'text-[#FB7185]',
  slate: 'text-[#CBD5E1]',
} as const;

const SummarySection: React.FC<{ title: string; tone: keyof typeof SUMMARY_TONES; children: React.ReactNode }> = ({
  title,
  tone,
  children,
}) => (
  <section className="rounded-[18px] bg-[#111827]/70 border border-[#263450] p-3.5 space-y-2">
    <h3 className={`text-[12px] font-black leading-snug ${SUMMARY_TONES[tone]}`}>{title}</h3>
    {children}
  </section>
);

const FactRow: React.FC<{ text: string; label: string; labelClass: string }> = ({ text, label, labelClass }) => (
  <li className="flex items-start gap-2">
    <span className={`mt-[3px] px-2 py-0.5 rounded-full text-[10px] font-black leading-[1.4] whitespace-nowrap shrink-0 ${labelClass}`}>
      {label}
    </span>
    <span className="text-[12.5px] leading-[1.8] text-[#F8FAFC] break-words [overflow-wrap:anywhere] min-w-0">{text}</span>
  </li>
);

export const ActiveCaseScreen: React.FC<ActiveCaseScreenProps> = ({
  caseItem,
  allCases,
  seasonTwoTitle,
  progress,
  state,
  onBack,
  onGoToShop,
  onRecordQuestion,
  onUnlockClue,
  onBuyHint,
  onRecordWrongVerdict,
  onSolveCase,
  onInstantSolveCase,
  onSkipCaseWithAds,
  skipAdsWatched = 0,
  onShowInsufficientCoinsToast,
  onRecoverHeartsWithCoins,
  onRecoverHeartsWithVideo,
  onOpenNextCase,
  onReplayCase,
}) => {
  const reducedMotionMode = useReducedMotionMode();
  const [inputTab, setInputTab] = useState<'question' | 'answer'>('question');
  // a returning player already knows the brief: start collapsed so the chat gets the room
  const [dossierCollapsed, setDossierCollapsed] = useState(() => progress.feed.length > 0);
  const [questionText, setQuestionText] = useState('');
  const [answerText, setAnswerText] = useState('');
  // In-flight question lives outside the component (survives back/re-open, one per case)
  const pendingQuestion = usePendingQuestion(caseItem.id);
  const [sendLaunching, setSendLaunching] = useState(false);
  const [verdictThinking, setVerdictThinking] = useState(false);
  const isThinking = pendingQuestion !== null || verdictThinking;
  const verdictInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // latest callback, so a reply that lands after a re-render still records through it
  const onRecordQuestionRef = useRef(onRecordQuestion);
  onRecordQuestionRef.current = onRecordQuestion;
  const [cluesOpen, setCluesOpen] = useState(false);
  const [clueError, setClueError] = useState<string | null>(null);
  const [confirmInstantSolveOpen, setConfirmInstantSolveOpen] = useState(false);
  const [skipBusy, setSkipBusy] = useState(false);
  const [skipNote, setSkipNote] = useState<string | null>(null);
  const skipBusyRef = useRef(false);
  const [shakeMode, setShakeMode] = useState<'none' | 'solved' | 'wrong'>('none');
  const [victorySummary, setVictorySummary] = useState<CaseSolveSummary | null>(null);
  const [showHeartModal, setShowHeartModal] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  /** targeted-hint dialog: confirm (before paying) → reveal (after paying) */
  const [hintDialog, setHintDialog] = useState<
    null | { mode: 'confirm'; hint: ResolvedHint; tierNumber: number; totalTiers: number } | { mode: 'reveal'; hint: ResolvedHint } | { mode: 'empty' }
  >(null);
  const keyboardOpen = useKeyboardOpen();

  const { scrollerRef, contentRef, pinToBottom } = useChatAutoScroll<HTMLDivElement, HTMLDivElement>();

  const remainingQuestions = Math.max(0, caseItem.maxQuestions - progress.questionsUsed);
  const nextClue = getNextClueInfo(caseItem, progress.unlockedClues);

  // Subtle wall-clock tick when 3 or fewer questions remain
  useEffect(() => {
    if (remainingQuestions > 0 && remainingQuestions <= 3 && !progress.solved && !victorySummary) {
      const interval = window.setInterval(() => {
        soundEngine.playClockTick();
      }, 3600);
      return () => clearInterval(interval);
    }
  }, [remainingQuestions, progress.solved, victorySummary]);

  const handleSwitchInputTab = (next: 'question' | 'answer') => {
    if (next === inputTab) return;
    soundEngine.playClick();
    setInputTab(next);
  };

  const handleAskQuestion = (rawText?: string) => {
    const q = (rawText ?? questionText).trim();
    if (!q || isThinking || remainingQuestions <= 0) return;

    const caseRef = caseItem;
    const aiMode = state.aiMode;
    // sendQuestion is synchronous-guarded: a double tap / double submit is ignored
    const started = sendQuestion({
      caseId: caseRef.id,
      question: q,
      run: (clientMsgId) => askInterrogator(caseRef, q, aiMode, { clientMsgId }),
      fallback: () => evaluateQuestionOffline(caseRef, q),
      onSettled: (response, p) => {
        if (mountedRef.current) soundEngine.playTypewriterTick();
        onRecordQuestionRef.current(caseRef.id, q, response.verdict, response.hint, response.source, {
          id: questionFeedId(p.clientMsgId),
          createdAt: p.startedAt,
          serverId: response.id,
          serverTime: response.serverTime,
        });
      },
    });
    if (!started) return;

    soundEngine.playClick();
    setSendLaunching(true);
    window.setTimeout(() => {
      if (mountedRef.current) setSendLaunching(false);
    }, 260);
    setQuestionText('');
    pinToBottom();
  };

  const handleSubmitVerdict = async (e: React.FormEvent) => {
    e.preventDefault();
    const ans = answerText.trim();
    if (!ans || isThinking) return;

    if (state.hearts <= 0) {
      soundEngine.playWrongBuzz();
      setShowHeartModal(true);
      return;
    }

    if (verdictInFlightRef.current) return;
    verdictInFlightRef.current = true;
    soundEngine.playClick();
    setVerdictThinking(true);
    pinToBottom();
    let result: Awaited<ReturnType<typeof judgeFinalVerdict>>;
    try {
      result = await judgeFinalVerdict(caseItem, ans, state.aiMode);
    } finally {
      verdictInFlightRef.current = false;
      if (mountedRef.current) setVerdictThinking(false);
    }

    if (result.solved) {
      setAnswerText('');
      setShakeMode('solved');
      soundEngine.playStampThud();
      const summary = onSolveCase(caseItem.id);
      setVictorySummary(summary);
      window.setTimeout(() => setShakeMode('none'), 500);
    } else {
      setAnswerText('');
      setShakeMode('wrong');
      soundEngine.playCrystalShatter();
      soundEngine.playWrongBuzz();
      onRecordWrongVerdict(caseItem.id, ans, result.feedback);
      window.setTimeout(() => setShakeMode('none'), 420);
      if (state.hearts - 1 <= 0) {
        window.setTimeout(() => setShowHeartModal(true), 520);
      }
    }
  };

  const hasFreeClueVoucher = state.freeClueVouchers > 0;
  // Pre-made suggested questions are strictly restricted to Stage 1 ONLY ("باران بی‌اثر")
  const showSuggestedStarterQuestions = caseItem.id === 1 && caseItem.suggestedQuestions.length > 0;

  const handleUnlockNextClue = (clueIndex: number, cost: number, text: string) => {
    setClueError(null);
    if (!hasFreeClueVoucher && state.coins < cost) {
      soundEngine.playWrongBuzz();
      setClueError(`سکه کافی نداری! برای این سرنخ به ${toPersianDigits(cost)} سکه نیاز است.`);
      return;
    }
    const ok = onUnlockClue(caseItem.id, clueIndex, cost, text);
    if (ok) {
      soundEngine.playPaperRustle();
      soundEngine.playCoinClink();
    }
  };

  // the hint the button would sell right now (null = nothing useful left → no price shown)
  const nextTargetedHint = useMemo(() => pickTargetedHint(caseItem, progress), [caseItem, progress]);

  const handleOpenTargetedHint = () => {
    soundEngine.playClick();
    const pick = nextTargetedHint;
    if (!pick) {
      setHintDialog({ mode: 'empty' });
      return;
    }
    setHintDialog({ mode: 'confirm', ...pick });
  };

  const handleConfirmTargetedHint = () => {
    if (!hintDialog || hintDialog.mode !== 'confirm') return;
    if (state.coins < TARGETED_HINT_COST) {
      soundEngine.playWrongBuzz();
      setHintDialog(null);
      onShowInsufficientCoinsToast(
        `سکه کافی نداری؛ راهنمای هدفمند ${toPersianDigits(TARGETED_HINT_COST)} سکه است`
      );
      return;
    }
    const ok = onBuyHint ? onBuyHint(caseItem.id, hintDialog.hint.id) : false;
    if (!ok) {
      soundEngine.playWrongBuzz();
      setHintDialog(null);
      return;
    }
    soundEngine.playPaperRustle();
    soundEngine.playCoinClink();
    setHintDialog({ mode: 'reveal', hint: hintDialog.hint });
  };

  const summary = useMemo(
    () => (summaryOpen ? deriveCaseSummary(caseItem, progress) : null),
    [summaryOpen, caseItem, progress]
  );

  const nextCaseObj =
    victorySummary?.nextCaseId != null
      ? allCases.find((c) => c.id === victorySummary.nextCaseId) ?? null
      : null;

  const caseDisplayNum = caseItem.season === 2 ? caseItem.tierIndex : caseItem.id;
  const caseTier = caseItem.tier ?? getAssignedDifficultyTier(caseDisplayNum);
  const tierMeta = TIER_CONFIG[caseTier];
  const instantSolveCost = getInstantSolveCost(caseTier);

  const handleRequestInstantSolve = () => {
    setClueError(null);
    // 1.3.3: a player without enough coins can still skip with 3 rewarded videos (the dialog offers both)
    if (state.coins < instantSolveCost && !onSkipCaseWithAds) {
      soundEngine.playWrongBuzz();
      onShowInsufficientCoinsToast('سکه کافی نداری؛ از گردونه شانس یا ویدیوی جایزه‌دار سکه بگیر');
      return;
    }
    soundEngine.playClick();
    setConfirmInstantSolveOpen(true);
  };

  const handleSkipWithAds = async () => {
    if (!onSkipCaseWithAds || skipBusyRef.current) return;
    skipBusyRef.current = true;
    soundEngine.playClick();
    setSkipNote(null);
    setSkipBusy(true);
    let res: SkipCaseResult;
    try {
      res = await onSkipCaseWithAds(caseItem.id);
    } catch {
      res = { status: 'error', message: 'تبلیغ در دسترس نیست؛ چند لحظه بعد دوباره امتحان کن', watched: skipAdsWatched };
    } finally {
      skipBusyRef.current = false;
      if (mountedRef.current) setSkipBusy(false);
    }
    if (!mountedRef.current) return;
    if (res.status === 'done') {
      setConfirmInstantSolveOpen(false);
      setCluesOpen(false);
      setShakeMode('solved');
      soundEngine.playPaperRustle();
      soundEngine.playStampThud();
      setVictorySummary(res.summary);
      window.setTimeout(() => setShakeMode('none'), 500);
    } else if (res.status === 'progress') {
      soundEngine.playCoinClink();
      setSkipNote(`ویدیو ${toPersianDigits(res.watched)} از ۳ ثبت شد؛ ${toPersianDigits(3 - res.watched)} ویدیوی دیگه مونده.`);
    } else if (res.status === 'error') {
      soundEngine.playWrongBuzz();
      setSkipNote(res.message);
    }
  };

  const handleConfirmInstantSolve = () => {
    const result = onInstantSolveCase(caseItem.id);
    if (!result.ok) {
      soundEngine.playWrongBuzz();
      setConfirmInstantSolveOpen(false);
      onShowInsufficientCoinsToast(result.message);
      return;
    }
    setConfirmInstantSolveOpen(false);
    setCluesOpen(false);
    setShakeMode('solved');
    soundEngine.playPaperRustle();
    soundEngine.playStampThud();
    setVictorySummary(result.summary);
    window.setTimeout(() => setShakeMode('none'), 500);
  };

  return (
    <div
      className={`relative flex flex-col w-full h-full sapphire-backdrop overflow-hidden ${
        shakeMode === 'solved'
          ? 'animate-screen-shake'
          : shakeMode === 'wrong'
          ? 'animate-soft-shake'
          : ''
      }`}
      data-testid="active-case-screen"
    >
      {/* COMPACT TOP BAR */}
      <header className="shrink-0 bg-[#0B101B]/90 backdrop-blur-md border-b border-[#263450]/70">
        <div
          className={`${keyboardOpen ? 'min-h-[48px] py-1.5' : 'min-h-[58px] py-2'} px-4 flex items-center justify-between gap-2`}
          data-keyboard-open={keyboardOpen ? 'true' : 'false'}
        >
          {/* Right: Back arrow + Case Title */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => {
                soundEngine.playClick();
                onBack();
              }}
              aria-label="بازگشت"
              className="w-9 h-9 rounded-full bg-[#151D2E] border border-[#263450] hover:border-[#F59E0B]/55 flex items-center justify-center text-[#F8FAFC] cursor-pointer shrink-0"
            >
              <ChevronRightIcon size={19} />
            </motion.button>
            <div className="min-w-0 flex-1">
              <h1 className="text-[14px] font-black text-[#F8FAFC] leading-snug break-words">
                {caseItem.title}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[9.5px] font-black leading-none ${tierMeta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${tierMeta.dotClass}`} aria-hidden="true" />
                  <span>{tierMeta.label}</span>
                </span>
                <span className="text-[10px] font-bold text-[#94A3B8] leading-snug tabular-nums">
                  {caseItem.season === 2
                    ? `${seasonTwoTitle} • پرونده ${toPersianDigits(caseDisplayNum)}`
                    : `پرونده ${toPersianDigits(caseDisplayNum)}`}
                </span>
              </div>
            </div>
          </div>

          {/* Left: Chunky Clues pill (with Mint-Teal Free Voucher indicator when available) + Coin pill */}
          <div className="flex items-center gap-1.5 shrink-0">
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => {
                soundEngine.playPaperRustle();
                setClueError(null);
                setCluesOpen(true);
              }}
              aria-label={`سرنخ‌ها (${toPersianDigits(progress.unlockedClues.length)} از ۵)`}
              className={`h-[36px] px-3 rounded-[18px] border flex items-center gap-1.5 text-xs font-black cursor-pointer whitespace-nowrap ${
                hasFreeClueVoucher
                  ? 'bg-[#11262A] border-[#14B8A6]/70 text-[#2DD4BF] shadow-[0_3px_0_#0F766E]'
                  : 'bg-[#241E14] border-[#F59E0B]/55 text-[#FBBF24] shadow-[0_3px_0_#78350F]'
              }`}
            >
              {hasFreeClueVoucher ? (
                <ClueVoucherIcon size={17} />
              ) : (
                <HeroMagnifierIcon size={16} />
              )}
              <span>{hasFreeClueVoucher ? 'سرنخ رایگان' : 'سرنخ‌ها'}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums leading-none ${
                  hasFreeClueVoucher
                    ? 'bg-[#14B8A6] text-[#0B101B]'
                    : 'bg-[#F59E0B] text-[#0B101B]'
                }`}
              >
                {hasFreeClueVoucher
                  ? toPersianDigits(state.freeClueVouchers)
                  : `${toPersianDigits(progress.unlockedClues.length)}/۵`}
              </span>
            </motion.button>

            <motion.button
              type="button"
              data-coin-target="true"
              whileTap={{ scale: 0.94 }}
              onClick={() => {
                soundEngine.playClick();
                onGoToShop();
              }}
              aria-label={`موجودی سکه: ${toPersianDigits(state.coins)} سکه`}
              className="h-[36px] px-3 rounded-[18px] bg-[#151D2E] border border-[#263450] flex items-center gap-1.5 text-xs font-black text-[#FBBF24] cursor-pointer whitespace-nowrap"
            >
              <GoldMedallionCoinIcon size={18} animated={false} />
              <RollingNumber value={state.coins} />
            </motion.button>
          </div>
        </div>

        {/* Live Focus Bulbs Strip (hidden while the keyboard is open to keep the chat usable) */}
        <div className={`px-4 pb-2 flex items-center justify-between gap-2 ${keyboardOpen ? 'hidden' : ''}`}>
          <span className="text-[11px] font-bold text-[#94A3B8]">لامپ‌های تمرکز</span>
          <FocusBulbCapsule hearts={state.hearts} maxHearts={state.maxHearts} size="sm" />
        </div>
      </header>

      {/* SMART COLLAPSIBLE CASE DOSSIER CARD (margin 12px 16px, radius 20px, padding 14px 16px) */}
      <section className={`shrink-0 mx-4 mt-3 ${keyboardOpen ? 'hidden' : ''}`} data-testid="case-dossier">
        <div className="game-card rounded-[20px] px-4 py-3.5 border-r-[4px] border-r-[#F59E0B]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-black text-[#FBBF24]">شرح پرونده</span>
              {progress.solved && (
                <span className="px-2 py-0.5 rounded-full bg-[#14B8A6]/20 text-[#2DD4BF] text-[10px] font-black">
                  حل شده
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setDossierCollapsed((prev) => !prev);
              }}
              aria-expanded={!dossierCollapsed}
              aria-label={dossierCollapsed ? 'گسترش شرح پرونده' : 'جمع کردن شرح پرونده'}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1D273D] text-[10px] font-extrabold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              <span>{dossierCollapsed ? 'نمایش کامل' : 'جمع کردن'}</span>
              <motion.span
                animate={{ rotate: dossierCollapsed ? 180 : 0 }}
                transition={{ duration: 0.2 }}
                className="flex"
              >
                <ChevronDownIcon size={13} />
              </motion.span>
            </button>
          </div>

          <p
            className={`mt-2 text-[13px] leading-[1.85] text-[#F8FAFC] break-words transition-all ${
              dossierCollapsed ? 'line-clamp-1 text-[#94A3B8]' : ''
            }`}
          >
            {caseItem.narrative}
          </p>

          {/* Case tools: at-a-glance summary + targeted hint (coin cost shown on the button) */}
          <div className="mt-2.5 pt-2.5 border-t border-[#263450]/75 flex items-stretch gap-2">
            <button
              type="button"
              data-testid="open-case-summary"
              onClick={() => {
                soundEngine.playPaperRustle();
                setSummaryOpen(true);
              }}
              aria-label="پرونده در یک نگاه"
              className="flex-1 min-w-0 min-h-[38px] px-2 py-1.5 rounded-[13px] bg-[#1D273D] border border-[#2C3E5E] text-[11.5px] font-black text-[#F8FAFC] flex items-center justify-center gap-1.5 cursor-pointer leading-tight whitespace-nowrap"
            >
              <HeroMagnifierIcon size={15} />
              <span>در یک نگاه</span>
            </button>
            <button
              type="button"
              data-testid="open-targeted-hint"
              disabled={progress.solved}
              onClick={handleOpenTargetedHint}
              aria-label={`راهنمای هدفمند، ${toPersianDigits(TARGETED_HINT_COST)} سکه`}
              className="flex-[1.35] min-w-0 min-h-[38px] px-2 py-1.5 rounded-[13px] bg-[#241E14] border border-[#F59E0B]/50 text-[11.5px] font-black text-[#FBBF24] flex items-center justify-center gap-1.5 cursor-pointer leading-tight tabular-nums whitespace-nowrap disabled:opacity-45"
            >
              <SparkleBadgeIcon size={15} />
              <span>راهنمای هدفمند</span>
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#F59E0B] text-[#0B101B] text-[10px] leading-none">
                {nextTargetedHint ? toPersianDigits(TARGETED_HINT_COST) : '—'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* LIVELY ANIMATED CHAT FEED (padding 12px 16px, 14px vertical gap) */}
      <MotionConfig reducedMotion={reducedMotionMode}>
      <div
        ref={scrollerRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain noir-scroll px-4 py-3"
        style={{ overflowAnchor: 'none' }}
      >
       <div ref={contentRef} className="space-y-[14px] max-w-[640px] mx-auto">
        {/* Empty Starter State: Suggested Starter Questions STRICTLY on Stage 1 ONLY */}
        {progress.feed.length === 0 && !pendingQuestion && (
          <div className="rounded-[20px] bg-[#151D2E]/85 border border-[#263450] p-4 space-y-3">
            {showSuggestedStarterQuestions ? (
              <>
                <p className="text-xs leading-[1.8] text-[#94A3B8] break-words">
                  در این پرونده آموزشی می‌توانی سؤال‌های بله و خیرت را از بازپرس بپرسی تا زاویه پنهان پرونده آشکار شود. برای شروع یکی از این پرسش‌ها را لمس کن یا سؤال خودت را بنویس:
                </p>
                <div
                  data-testid="stage-1-suggested-questions"
                  className="flex flex-wrap gap-2"
                >
                  {caseItem.suggestedQuestions.map((sq) => (
                    <motion.button
                      key={sq}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      disabled={isThinking || remainingQuestions <= 0}
                      onClick={() => handleAskQuestion(sq)}
                      className="px-3.5 py-2 rounded-[14px] bg-[#1D273D] hover:bg-[#253350] border border-[#2C3E60] text-[11.5px] font-bold leading-relaxed text-[#F8FAFC] text-right cursor-pointer transition-colors break-words"
                    >
                      {sq}
                    </motion.button>
                  ))}
                </div>
              </>
            ) : (
              <div data-testid="stage-2plus-clean-empty" className="text-center py-2 space-y-2">
                <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-[#1D273D] border border-[#263450]">
                  <HeroMagnifierIcon size={24} />
                </div>
                <div className="text-xs font-black text-[#F8FAFC]">
                  بازجویی آزاد کارآگاهی آغاز شد
                </div>
                <p className="text-xs leading-[1.8] text-[#94A3B8] max-w-[300px] mx-auto break-words">
                  شرح پرونده را با دقت بخوان و نخستین سؤال بله یا خیر خودت را در کادر پایین بنویس تا زاویه پنهان ماجرا را کشف کنی.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Chat Feed Entries (memoized: typing in the console does not re-render the feed) */}
        <ChatFeedList feed={progress.feed} pending={pendingQuestion} />

        {/* Smooth 3-Dot Investigative Wave Indicator */}
        {isThinking && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex justify-end"
          >
            <div className="rounded-[18px] rounded-tl-[4px] bg-[#151D2E] border border-[#263450] px-4 py-2.5 flex items-center gap-2.5">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                {[0, 1, 2].map((dot) => (
                  <motion.span
                    key={dot}
                    animate={{ y: [0, -5, 0], opacity: [0.45, 1, 0.45] }}
                    transition={{
                      duration: 0.75,
                      repeat: Infinity,
                      delay: dot * 0.14,
                      ease: 'easeInOut',
                    }}
                    className="w-2 h-2 rounded-full bg-[#14B8A6]"
                  />
                ))}
              </div>
              <span className="text-[11px] font-bold text-[#94A3B8]">
                بازپرس در حال بررسی...
              </span>
            </div>
          </motion.div>
        )}

        {/* Solved Truth Recap Card when revisiting a solved case */}
        {progress.solved && !victorySummary && (
          <div className="game-card rounded-[20px] border-[#14B8A6]/55 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-[#14B8A6]">حقیقت پنهان پرونده</span>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playPaperRustle();
                  onReplayCase(caseItem.id);
                }}
                className="btn-3d btn-3d-navy px-3 py-1.5 rounded-[12px] text-[11px] font-extrabold cursor-pointer"
              >
                بازی مجدد
              </button>
            </div>
            <p className="text-[13px] leading-6 text-[#F8FAFC]">{caseItem.hiddenTruth}</p>
          </div>
        )}

       </div>
      </div>
      </MotionConfig>

      {/* UNIFIED FLOATING BOTTOM COMMAND CONSOLE (bg #151D2E, top corners 26px radius, padding 12px 16px 18px) */}
      <div
        className={`shrink-0 bg-[#151D2E] rounded-t-[26px] border-t border-[#2A3A59] px-4 shadow-[0_-12px_28px_rgba(3,6,14,0.72)] ${
          keyboardOpen ? 'pt-2 pb-2 space-y-2' : 'pt-3 pb-[18px] space-y-3'
        }`}
        data-testid="case-console"
      >
       <div className={`max-w-[640px] mx-auto ${keyboardOpen ? 'space-y-2' : 'space-y-3'}`}>
        {/* 2-Way Segmented Sliding Pill Switch (height 44px, radius 16px, 4px inner padding) */}
        <div
          className={`relative ${keyboardOpen ? 'h-[38px]' : 'h-[44px]'} rounded-[16px] p-1 bg-[#0B101B] border border-[#263450] grid grid-cols-2 gap-1`}
          role="tablist"
          aria-label="حالت ورودی پرونده"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'question'}
            onClick={() => handleSwitchInputTab('question')}
            className="relative rounded-[12px] flex items-center justify-center text-xs font-black cursor-pointer tabular-nums"
          >
            {inputTab === 'question' && (
              <motion.div
                layoutId="consoleSegmentPill"
                transition={{ type: 'spring', stiffness: 440, damping: 30 }}
                className="absolute inset-0 rounded-[12px] bg-[#F59E0B] shadow-[0_2px_0_#B45309]"
              />
            )}
            <span
              className={`relative z-10 ${
                inputTab === 'question' ? 'text-[#0B101B]' : 'text-[#94A3B8]'
              }`}
            >
              بازجویی ({toPersianDigits(remainingQuestions)}/{toPersianDigits(caseItem.maxQuestions)})
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'answer'}
            onClick={() => handleSwitchInputTab('answer')}
            className="relative rounded-[12px] flex items-center justify-center gap-1.5 text-xs font-black cursor-pointer tabular-nums"
          >
            {inputTab === 'answer' && (
              <motion.div
                layoutId="consoleSegmentPill"
                transition={{ type: 'spring', stiffness: 440, damping: 30 }}
                className="absolute inset-0 rounded-[12px] bg-[#14B8A6] shadow-[0_2px_0_#0F766E]"
              />
            )}
            <span
              className={`relative z-10 flex items-center gap-1 ${
                inputTab === 'answer' ? 'text-[#0B101B]' : 'text-[#94A3B8]'
              }`}
            >
              <span>ثبت جواب ({toPersianDigits(state.hearts)} تمرکز)</span>
            </span>
          </button>
        </div>

        {/* Mode 1: Interrogation OR Mode 2: Final Verdict */}
        <AnimatePresence mode="wait">
          {inputTab === 'question' ? (
            <motion.div
              key="mode-interrogation"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              {remainingQuestions > 0 ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAskQuestion();
                  }}
                  className="flex items-center gap-2.5"
                >
                  <input
                    type="text"
                    value={questionText}
                    onChange={(e) => setQuestionText(e.target.value)}
                    readOnly={isThinking}
                    aria-busy={isThinking}
                    enterKeyHint="send"
                    placeholder="سؤال بله یا خیر خودت رو بنویس..."
                    aria-label="سؤال بله یا خیر"
                    className="flex-1 h-[52px] rounded-[18px] bg-[#1D273D] border border-[#2C3E5E] focus:border-[#F59E0B] focus:outline-none px-4 text-[13px] text-[#F8FAFC] placeholder:text-[#94A3B8]/70"
                  />
                  <button
                    type="submit"
                    disabled={isThinking || !questionText.trim()}
                    aria-label="ارسال سؤال"
                    className="btn-3d btn-3d-amber w-[48px] h-[48px] rounded-full flex items-center justify-center disabled:opacity-45 cursor-pointer shrink-0"
                  >
                    <motion.span
                      animate={sendLaunching ? { y: [0, -8, 0] } : { y: 0 }}
                      transition={{ duration: 0.24 }}
                      className="flex"
                    >
                      <SendArrowUpIcon size={21} />
                    </motion.span>
                  </button>
                </form>
              ) : (
                <div className="rounded-[16px] bg-[#1D273D] border border-[#263450] p-3 flex items-center justify-between gap-2">
                  <span className="text-xs text-[#94A3B8]">
                    سؤال‌هایت تمام شد؛ حالا جواب نهایی را ثبت کن یا سرنخ باز کن.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSwitchInputTab('answer')}
                    className="btn-3d btn-3d-mint h-[38px] px-3.5 rounded-[12px] text-xs font-black shrink-0 cursor-pointer"
                  >
                    ثبت جواب
                  </button>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.form
              key="mode-verdict"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleSubmitVerdict}
              className="space-y-2.5"
            >
              <textarea
                value={answerText}
                onChange={(e) => setAnswerText(e.target.value)}
                readOnly={isThinking}
                aria-busy={isThinking}
                placeholder="اصل ماجرا چی بوده؟ خلاصه توضیح بده..."
                aria-label="پاسخ نهایی پرونده"
                className={`w-full ${keyboardOpen ? 'h-[60px]' : 'h-[74px]'} resize-none rounded-[18px] bg-[#1D273D] border border-[#2C3E5E] focus:border-[#14B8A6] focus:outline-none px-4 py-3 text-[13px] leading-5 text-[#F8FAFC] placeholder:text-[#94A3B8]/70`}
              />
              <div className={`flex items-center gap-1.5 text-[12px] font-bold text-[#94A3B8] px-1 ${keyboardOpen ? 'hidden' : ''}`}>
                <FocusBulbIcon size={15} active />
                <span>هر پاسخ اشتباه ۱ لامپ تمرکز کم می‌کنه</span>
              </div>
              <button
                type="submit"
                disabled={isThinking || !answerText.trim()}
                className="btn-3d btn-3d-mint w-full h-[52px] rounded-[18px] text-[15px] font-black disabled:opacity-45 cursor-pointer"
              >
                {isThinking ? 'در حال بررسی پاسخ نهایی...' : 'تأیید و بستن پرونده'}
              </button>
            </motion.form>
          )}
        </AnimatePresence>
       </div>
      </div>

      {/* PROGRESSIVE 5-CLUE BOTTOM SHEET DRAWER */}
      <AnimatePresence>
        {cluesOpen && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end bg-[#05080F]/75 backdrop-blur-[2px]">
            <div className="flex-1" onClick={() => setCluesOpen(false)} aria-hidden="true" />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 340, damping: 32 }}
              role="dialog"
              aria-modal="true"
              aria-label="سرنخ‌های پرونده"
              className="max-h-[82%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_36px_rgba(3,6,14,0.85)] overflow-hidden"
            >
              <div className="px-5 pt-4 pb-3 border-b border-[#263450] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <HeroMagnifierIcon size={24} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-black text-[#F8FAFC]">سرنخ‌های پرونده</h2>
                      {hasFreeClueVoucher && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#14B8A6] text-[#0B101B] text-[10px] font-black leading-none tabular-nums">
                          <ClueVoucherIcon size={13} />
                          <span>{toPersianDigits(state.freeClueVouchers)} سرنخ رایگان</span>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
                      باز شده: {toPersianDigits(progress.unlockedClues.length)} از ۵ • موجودی:{' '}
                      {toPersianDigits(state.coins)} سکه
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCluesOpen(false)}
                  aria-label="بستن سرنخ‌ها"
                  className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto noir-scroll p-4 space-y-2.5">
                {clueError && (
                  <div className="rounded-[16px] bg-[#28151D] border border-[#F43F5E]/70 p-3 flex items-center justify-between gap-2 text-xs text-[#FB7185]">
                    <span className="leading-[1.7] break-words">{clueError}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCluesOpen(false);
                        onGoToShop();
                      }}
                      className="btn-3d btn-3d-amber px-3.5 py-1.5 rounded-[10px] text-[11px] font-black shrink-0 cursor-pointer"
                    >
                      فروشگاه
                    </button>
                  </div>
                )}

                {caseItem.clues.map((clue) => {
                  const isUnlocked = progress.unlockedClues.includes(clue.id);
                  const isNext = nextClue?.clue.id === clue.id;

                  return (
                    <div
                      key={clue.id}
                      className={`rounded-[18px] p-4 border transition-colors ${
                        isUnlocked
                          ? 'bg-[#221D14] border-[#F59E0B]/60'
                          : isNext
                          ? 'bg-[#1D273D] border-[#14B8A6]/60'
                          : 'bg-[#111827] border-[#263450] opacity-65'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[#F8FAFC] tabular-nums">
                          سرنخ {toPersianDigits(clue.id)}
                        </span>
                        {isUnlocked ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black text-[#14B8A6]">
                            <CheckIcon size={13} /> باز شده
                          </span>
                        ) : isNext ? (
                          hasFreeClueVoucher ? (
                            <button
                              type="button"
                              onClick={() => handleUnlockNextClue(clue.id, clue.cost, clue.text)}
                              className="btn-3d btn-3d-mint h-[36px] px-3.5 rounded-[12px] text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <ClueVoucherIcon size={16} />
                              <span>باز کردن رایگان</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleUnlockNextClue(clue.id, clue.cost, clue.text)}
                              className="btn-3d btn-3d-amber h-[36px] px-3.5 rounded-[12px] text-xs font-black flex items-center gap-1.5 cursor-pointer tabular-nums whitespace-nowrap"
                            >
                              <GoldMedallionCoinIcon size={15} animated={false} />
                              <span>باز کردن ({toPersianDigits(clue.cost)})</span>
                            </button>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#94A3B8] tabular-nums">
                            <PadlockIcon size={14} />
                            {toPersianDigits(clue.cost)} سکه
                          </span>
                        )}
                      </div>

                      {isUnlocked ? (
                        <p className="mt-2 text-xs leading-[1.8] text-[#F8FAFC] break-words">
                          {clue.text}
                        </p>
                      ) : (
                        <p className="mt-1.5 text-[11px] leading-[1.7] text-[#94A3B8] break-words">
                          {isNext
                            ? hasFreeClueVoucher
                              ? 'یک بلیت سرنخ رایگان داری! بدون کسر سکه این مدرک را باز کن.'
                              : 'آماده بازگشایی برای نزدیک‌تر شدن به حقیقت پنهان پرونده.'
                            : 'ابتدا سرنخ قبلی را باز کن.'}
                        </p>
                      )}
                    </div>
                  );
                })}

                {/* ULTIMATE CLUE: PREMIUM WARM-AMBER/GOLD INSTANT FULL SOLUTION RESCUE CARD (COINS ONLY) */}
                <div
                  data-testid="instant-solution-card"
                  className="mt-3 rounded-[22px] p-4 border-2 border-[#F59E0B]/70 bg-gradient-to-br from-[#2B2010] via-[#1E1A16] to-[#151D2E] shadow-[0_10px_24px_rgba(3,6,14,0.6)] space-y-3"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-[13px] bg-[#F59E0B]/20 border border-[#F59E0B]/55 flex items-center justify-center shrink-0">
                        <SparkleBadgeIcon size={24} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2.5 py-0.5 rounded-full bg-[#F59E0B] text-[#0B101B] text-[9.5px] font-black leading-none">
                            نجات فوری
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[9.5px] font-black leading-none ${tierMeta.badgeClass}`}
                          >
                            {tierMeta.label}
                          </span>
                        </div>
                        <h3 className="mt-1 text-[13.5px] font-black text-[#FEF3C7] leading-snug break-words">
                          کشف کامل حقیقت و عبور از مرحله
                        </h3>
                      </div>
                    </div>
                  </div>

                  <p className="text-[12px] leading-[1.8] text-[#CBD5E1] break-words">
                    جواب کامل معما رو ببین و مستقیم برو پرونده بعد (ثبت با ۱ ستاره)
                  </p>

                  {hasFreeClueVoucher && !progress.solved && (
                    <div className="rounded-[12px] bg-[#151D2E]/85 border border-[#263450] px-3 py-2 text-[10.5px] font-bold text-[#94A3B8] leading-[1.6]">
                      این گزینه ویژه فقط با سکه قابل خرید است و از بلیت سرنخ رایگان استفاده نمی‌کند.
                    </div>
                  )}

                  {progress.solved ? (
                    <div className="w-full min-h-[42px] px-3 py-2 rounded-[14px] bg-[#11262A] border border-[#14B8A6]/45 text-xs font-black text-[#2DD4BF] flex items-center justify-center gap-1.5">
                      <CheckIcon size={15} />
                      <span>این پرونده قبلاً حل شده است</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRequestInstantSolve}
                      className="btn-3d btn-3d-amber sheen-sweep w-full min-h-[48px] px-4 py-2 rounded-[15px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer tabular-nums"
                    >
                      <GoldMedallionCoinIcon size={18} animated={false} />
                      <span>کشف کامل حقیقت ({toPersianDigits(instantSolveCost)} سکه)</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* TARGETED HINT: CONFIRM (cost + balance) → REVEAL */}
      <AnimatePresence>
        {hintDialog && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-5">
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.94, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              role="dialog"
              aria-modal="true"
              aria-label="راهنمای هدفمند"
              data-testid="targeted-hint-dialog"
              className="game-card w-full max-w-[348px] rounded-[26px] p-5 text-center space-y-4 border-[#F59E0B]/60 shadow-[0_18px_40px_rgba(3,6,14,0.88)]"
            >
              <div className="flex justify-center">
                <div className="w-14 h-14 rounded-full bg-[#241E14] border-2 border-[#F59E0B]/60 flex items-center justify-center">
                  <SparkleBadgeIcon size={30} />
                </div>
              </div>

              {hintDialog.mode === 'confirm' && (
                <>
                  <div className="space-y-2">
                    <h2 className="text-[16px] font-black text-[#F8FAFC] leading-snug">راهنمای هدفمند</h2>
                    <p className="text-[13px] leading-[1.85] text-[#CBD5E1] break-words">
                      یک نکته از چیزهایی که هنوز با سؤال‌هایت کشف نکرده‌ای نشانت می‌دهم؛ جواب نهایی را لو نمی‌دهد.
                    </p>
                  </div>
                  <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-3.5 py-2.5 text-[11.5px] font-bold text-[#94A3B8] leading-[1.8] tabular-nums">
                    هزینه: {toPersianDigits(TARGETED_HINT_COST)} سکه، موجودی: {toPersianDigits(state.coins)} سکه
                    <br />
                    راهنمای {toPersianDigits(hintDialog.tierNumber)} از {toPersianDigits(hintDialog.totalTiers)}، ستاره‌ها کم نمی‌شوند
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      data-testid="confirm-targeted-hint"
                      onClick={handleConfirmTargetedHint}
                      className="btn-3d btn-3d-amber h-[48px] px-3 rounded-[15px] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer tabular-nums"
                    >
                      <GoldMedallionCoinIcon size={16} animated={false} />
                      <span>بله، {toPersianDigits(TARGETED_HINT_COST)} سکه</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        setHintDialog(null);
                      }}
                      className="btn-3d btn-3d-navy h-[48px] px-3 rounded-[15px] text-xs font-extrabold cursor-pointer"
                    >
                      انصراف
                    </button>
                  </div>
                </>
              )}

              {hintDialog.mode === 'reveal' && (
                <>
                  <h2 className="text-[16px] font-black text-[#F8FAFC] leading-snug">
                    {hintDialog.hint.kind === 'deadend'
                      ? 'این مسیر بن‌بست است'
                      : hintDialog.hint.kind === 'direction'
                      ? 'یک قدم نزدیک‌تر'
                      : 'نکته‌ای که هنوز کشف نکرده بودی'}
                  </h2>
                  <p
                    data-testid="targeted-hint-text"
                    className="rounded-[16px] bg-[#221D14] border border-[#F59E0B]/50 px-4 py-3 text-[14px] leading-[1.9] text-[#F8FAFC] text-right break-words"
                  >
                    {hintDialog.hint.text}
                  </p>
                  <p className="text-[11px] leading-[1.7] text-[#94A3B8]">
                    این راهنما در «پرونده در یک نگاه» ذخیره شد.
                  </p>
                  <button
                    type="button"
                    onClick={() => setHintDialog(null)}
                    className="btn-3d btn-3d-mint w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
                  >
                    متوجه شدم
                  </button>
                </>
              )}

              {hintDialog.mode === 'empty' && (
                <>
                  <h2 className="text-[16px] font-black text-[#F8FAFC] leading-snug">راهنمای تازه‌ای نمانده</h2>
                  <p className="text-[13px] leading-[1.85] text-[#CBD5E1]">
                    هر نکته‌ای که راهنمای هدفمند می‌توانست بدهد را با سؤال‌هایت کشف کرده‌ای یا قبلاً گرفته‌ای؛ سکه‌ای کم نشد. از سرنخ‌ها کمک بگیر یا زاویه سؤال‌هایت را عوض کن.
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHintDialog(null);
                        setCluesOpen(true);
                      }}
                      className="btn-3d btn-3d-amber h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
                    >
                      سرنخ‌ها
                    </button>
                    <button
                      type="button"
                      onClick={() => setHintDialog(null)}
                      className="btn-3d btn-3d-navy h-[46px] rounded-[15px] text-xs font-extrabold cursor-pointer"
                    >
                      بستن
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* «پرونده در یک نگاه»: brief, people, uncovered facts, clues and bought hints */}
      <AnimatePresence>
        {summaryOpen && summary && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end bg-[#05080F]/75 backdrop-blur-[2px]">
            <div className="flex-1" onClick={() => setSummaryOpen(false)} aria-hidden="true" />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 340, damping: 32 }}
              role="dialog"
              aria-modal="true"
              aria-label="پرونده در یک نگاه"
              data-testid="case-summary-sheet"
              className="max-h-[86%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_36px_rgba(3,6,14,0.85)] overflow-hidden"
            >
              <div className="px-5 pt-4 pb-3 border-b border-[#263450] flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-black text-[#F8FAFC] leading-snug">پرونده در یک نگاه</h2>
                  <div className="text-[11px] text-[#94A3B8] tabular-nums mt-0.5 leading-[1.6]">
                    {toPersianDigits(summary.questionsUsed)} از {toPersianDigits(summary.maxQuestions)} سؤال،{' '}
                    {toPersianDigits(summary.clues.length)} سرنخ، {toPersianDigits(summary.hints.length)} راهنما
                    {summary.wrongAttempts > 0 ? `، ${toPersianDigits(summary.wrongAttempts)} پاسخ غلط` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSummaryOpen(false)}
                  aria-label="بستن خلاصه پرونده"
                  className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto noir-scroll p-4 space-y-3.5">
                <SummarySection title="شرح پرونده" tone="amber">
                  <p className="text-[13px] leading-[1.85] text-[#E2E8F0] break-words">{summary.brief}</p>
                </SummarySection>

                {summary.people.length > 0 && (
                  <SummarySection title="افراد پرونده" tone="slate">
                    <div className="flex flex-wrap gap-1.5">
                      {summary.people.map((p) => (
                        <span key={p} className="px-2.5 py-1 rounded-full bg-[#1D273D] border border-[#2C3E5E] text-[11.5px] font-bold text-[#F8FAFC] leading-tight">
                          {p}
                        </span>
                      ))}
                    </div>
                  </SummarySection>
                )}

                <SummarySection title={`کشف‌شده‌ها (${toPersianDigits(summary.confirmed.length + summary.close.length)})`} tone="mint">
                  {summary.confirmed.length + summary.close.length === 0 ? (
                    <p className="text-[12px] leading-[1.8] text-[#94A3B8]">هنوز جوابِ «بله» نگرفته‌ای؛ با سؤال‌های بله/خیر دایره را تنگ کن.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {summary.confirmed.map((f) => (
                        <FactRow key={f.id} text={f.text} label="بله" labelClass="bg-[#14B8A6] text-[#0B101B]" />
                      ))}
                      {summary.close.map((f) => (
                        <FactRow key={f.id} text={f.text} label="نزدیک" labelClass="bg-[#F59E0B] text-[#0B101B]" />
                      ))}
                    </ul>
                  )}
                </SummarySection>

                {summary.ruledOut.length > 0 && (
                  <SummarySection title={`رد شده‌ها (${toPersianDigits(summary.ruledOut.length)})`} tone="rose">
                    <ul className="space-y-1.5">
                      {summary.ruledOut.map((f) => (
                        <FactRow key={f.id} text={f.text} label="خیر" labelClass="bg-[#F43F5E] text-[#F8FAFC]" />
                      ))}
                    </ul>
                  </SummarySection>
                )}

                {(summary.clues.length > 0 || summary.hints.length > 0) && (
                  <SummarySection title="سرنخ‌ها و راهنماها" tone="amber">
                    <ul className="space-y-1.5">
                      {summary.clues.map((c) => (
                        <FactRow key={`c${c.index}`} text={c.text} label={`سرنخ ${toPersianDigits(c.index)}`} labelClass="bg-[#241E14] text-[#FBBF24] border border-[#F59E0B]/50" />
                      ))}
                      {summary.hints.map((h) => (
                        <FactRow key={h.id} text={h.text} label="راهنما" labelClass="bg-[#11262A] text-[#2DD4BF] border border-[#14B8A6]/50" />
                      ))}
                    </ul>
                  </SummarySection>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ACCIDENTAL-TAP CONFIRMATION MODAL FOR INSTANT FULL SOLUTION */}
      <AnimatePresence>
        {confirmInstantSolveOpen && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-5">
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 26 }}
              role="dialog"
              aria-modal="true"
              aria-label="تأیید کشف کامل حقیقت"
              data-testid="instant-solve-confirm-modal"
              className="game-card w-full max-w-[348px] rounded-[26px] p-5 text-center space-y-4 border-[#F59E0B]/65 shadow-[0_18px_40px_rgba(3,6,14,0.88)]"
            >
              <div className="flex justify-center">
                <div className="w-16 h-16 rounded-full bg-[#241E14] border-2 border-[#F59E0B]/65 flex items-center justify-center">
                  <SparkleBadgeIcon size={36} />
                </div>
              </div>

              <div className="space-y-2">
                <h2 className="text-[16px] font-black text-[#F8FAFC] leading-snug">
                  کشف کامل حقیقت و عبور از مرحله
                </h2>
                <p className="text-[13px] leading-[1.8] text-[#CBD5E1] break-words">
                  مطمئنی می‌خوای با {toPersianDigits(instantSolveCost)} سکه حقیقت کامل رو ببینی و از این پرونده رد بشی؟
                </p>
              </div>

              <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-3.5 py-2.5 text-[11px] font-bold text-[#94A3B8] leading-[1.7] tabular-nums">
                ثبت با ۱ ستاره • ۲۵ امتیاز کارآگاهی • ۰ سکه جایزه
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={skipBusy || state.coins < instantSolveCost}
                  onClick={handleConfirmInstantSolve}
                  className="btn-3d btn-3d-amber h-[48px] px-3 rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {state.coins < instantSolveCost ? 'سکه کافی نیست' : 'بله، کشف کن'}
                </button>
                <button
                  type="button"
                  disabled={skipBusy}
                  onClick={() => {
                    soundEngine.playClick();
                    setConfirmInstantSolveOpen(false);
                    setSkipNote(null);
                  }}
                  className="btn-3d btn-3d-navy h-[48px] px-3 rounded-[15px] text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  انصراف
                </button>
              </div>

              {onSkipCaseWithAds && (
                <div className="space-y-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="skip-case-with-ads"
                    disabled={skipBusy}
                    onClick={() => void handleSkipWithAds()}
                    className="btn-3d btn-3d-mint w-full h-[48px] px-3 rounded-[15px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <ClapperboardIcon size={20} />
                    <span>{skipBusy ? 'در حال پخش ویدیو…' : 'رد کردن مرحله با دیدن ۳ ویدیو'}</span>
                  </button>
                  <div className="flex items-center justify-center gap-1.5" aria-label={`${toPersianDigits(skipAdsWatched)} از ۳ ویدیو دیده شده`}>
                    {[0, 1, 2].map((i) => (
                      <span
                        key={i}
                        className={`w-7 h-1.5 rounded-full transition-colors ${i < skipAdsWatched ? 'bg-[#14B8A6]' : 'bg-[#263450]'}`}
                      />
                    ))}
                  </div>
                  {skipNote && (
                    <p role="status" data-testid="skip-case-note" className="text-[11px] font-bold text-[#94A3B8] leading-[1.7] break-words">
                      {skipNote}
                    </p>
                  )}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FOCUS BULBS DEPLETED RECOVERY MODAL */}
      <AnimatePresence>
        {showHeartModal && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/82 backdrop-blur-[2px] p-5">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              role="dialog"
              aria-modal="true"
              aria-label="اتمام لامپ‌های تمرکز"
              className="game-card w-full max-w-[348px] rounded-[24px] p-5 text-center space-y-4 border-[#F43F5E]/55"
            >
              <div className="flex justify-center">
                <FocusBulbCapsule hearts={0} maxHearts={state.maxHearts} size="md" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-lg font-black text-[#F8FAFC]">لامپ‌های تمرکز خاموش شدند!</h2>
                <p className="text-xs leading-6 text-[#94A3B8]">
                  همه ۵ لامپ تمرکز برای ثبت پاسخ نهایی مصرف شدند. همین حالا آن‌ها را شارژ کن و پرونده را ببند:
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setShowHeartModal(false);
                    onRecoverHeartsWithVideo();
                  }}
                  className="btn-3d btn-3d-mint w-full h-[50px] rounded-[16px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ClapperboardIcon size={22} />
                  <span>شارژ رایگان ۵ تمرکز (ویدیو ۱۵ ثانیه)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const ok = onRecoverHeartsWithCoins();
                    if (ok) {
                      soundEngine.playCoinClink();
                      setShowHeartModal(false);
                    } else {
                      soundEngine.playWrongBuzz();
                      setShowHeartModal(false);
                      onGoToShop();
                    }
                  }}
                  className="btn-3d btn-3d-amber w-full h-[50px] rounded-[16px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer tabular-nums"
                >
                  <GoldMedallionCoinIcon size={20} animated={false} />
                  <span>
                    {state.coins >= HEART_RECOVERY_COIN_COST
                      ? `شارژ کامل با ${toPersianDigits(HEART_RECOVERY_COIN_COST)} سکه`
                      : 'رفتن به فروشگاه برای تهیه سکه'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowHeartModal(false)}
                  className="w-full py-2 text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  بعداً
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* DRAMATIC CASE SOLVED VICTORY SEAL + MATTE CONFETTI */}
      <AnimatePresence>
        {victorySummary && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/86 backdrop-blur-[3px] p-4 overflow-hidden">
            {/* Matte Geometric Confetti Burst */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
              {CONFETTI_PIECES.map((p) => (
                <motion.span
                  key={p.id}
                  initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.4 }}
                  animate={{ x: p.x, y: p.y, opacity: 0, rotate: p.r * 3, scale: 1.15 }}
                  transition={{ duration: 1.15, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute rounded-[2px]"
                  style={{ width: p.w, height: p.h, backgroundColor: p.c }}
                />
              ))}
            </div>

            <motion.div
              initial={{ scale: 0.88, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              role="dialog"
              aria-modal="true"
              aria-label={victorySummary.clearedViaSolution ? 'حقیقت پرونده کشف شد' : 'پرونده بسته شد'}
              data-testid="case-victory-modal"
              className="game-card relative w-full max-w-[366px] max-h-[90vh] overflow-y-auto noir-scroll rounded-[26px] p-5 text-center space-y-3.5 border-[#F59E0B]/55"
            >
              {/* Heavy Animated Detective Seal */}
              <motion.div
                initial={{ scale: 2.3, rotate: -18, opacity: 0 }}
                animate={{ scale: 1, rotate: -5, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 460, damping: 20, delay: 0.06 }}
                className={`inline-block px-6 py-2.5 rounded-[16px] border-[3px] shadow-[0_12px_24px_rgba(0,0,0,0.6)] ${
                  victorySummary.clearedViaSolution
                    ? 'border-[#FEF3C7] bg-gradient-to-b from-[#F59E0B] to-[#D97706] shadow-[0_6px_0_#92400E,0_12px_24px_rgba(0,0,0,0.6)]'
                    : 'border-[#FBBF24] bg-gradient-to-b from-[#F43F5E] to-[#BE123C] shadow-[0_6px_0_#881337,0_12px_24px_rgba(0,0,0,0.6)]'
                }`}
              >
                <span
                  className={`text-xl font-black tracking-tight ${
                    victorySummary.clearedViaSolution ? 'text-[#0B101B]' : 'text-[#FFFBEB]'
                  }`}
                >
                  {victorySummary.clearedViaSolution ? 'حقیقت پرونده کشف شد!' : 'پرونده بسته شد!'}
                </span>
              </motion.div>

              {/* Animated 1-3 Gold Star Pop-in */}
              <div className="flex items-center justify-center gap-2.5 pt-0.5">
                {[1, 2, 3].map((st) => (
                  <motion.div
                    key={st}
                    initial={{ scale: 0, rotate: -35 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{
                      delay: 0.2 + st * 0.12,
                      type: 'spring',
                      stiffness: 420,
                      damping: 16,
                    }}
                  >
                    <StarIcon size={36} filled={victorySummary.stars >= st} />
                  </motion.div>
                ))}
              </div>

              {/* Status Context Pill (Instant Skip OR Replay Anti-Farming Note) */}
              {victorySummary.clearedViaSolution ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#241E14] border border-[#F59E0B]/55 text-[11px] font-black text-[#FBBF24]">
                  <span>عبور با کشف کامل حقیقت • ثبت با ۱ ستاره</span>
                </div>
              ) : victorySummary.isReplay ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#11262A] border border-[#14B8A6]/45 text-[11px] font-black text-[#2DD4BF]">
                  <span>
                    {victorySummary.improvedStars
                      ? 'رکورد ستاره ارتقا یافت • مابه‌التفاوت پاداش واریز شد'
                      : 'بازپخش پرونده • پاداش کامل قبلاً دریافت شده است'}
                  </span>
                </div>
              ) : null}

              {/* TRANSPARENT 3-STAT SUMMARY STRIP RIGHT UNDER STARS */}
              <div
                data-testid="victory-stats-strip"
                className="grid grid-cols-3 gap-2"
              >
                <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-2 py-2.5 text-center">
                  <div className="text-[13px] font-black text-[#F8FAFC] tabular-nums leading-none">
                    {toPersianDigits(victorySummary.questionsUsed)}/{toPersianDigits(caseItem.maxQuestions)}
                  </div>
                  <div className="text-[10px] font-bold text-[#94A3B8] mt-1">سؤال استفاده‌شده</div>
                </div>

                <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-2 py-2.5 text-center">
                  <div className="text-[13px] font-black text-[#FBBF24] tabular-nums leading-none">
                    {toPersianDigits(victorySummary.cluesUsed)}/۵
                  </div>
                  <div className="text-[10px] font-bold text-[#94A3B8] mt-1">سرنخ استفاده‌شده</div>
                </div>

                <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-2 py-2.5 text-center">
                  <div
                    className={`text-[13px] font-black tabular-nums leading-none ${
                      victorySummary.wrongAttempts > 0 ? 'text-[#FB7185]' : 'text-[#2DD4BF]'
                    }`}
                  >
                    {toPersianDigits(victorySummary.wrongAttempts)}
                  </div>
                  <div className="text-[10px] font-bold text-[#94A3B8] mt-1">پاسخ غلط</div>
                </div>
              </div>

              {/* Styled Detective-Truth Reveal Card */}
              <div className="rounded-[18px] bg-[#1D273D] border-2 border-[#F59E0B]/45 p-4 text-right space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-[#FBBF24]">حقیقت پنهان پرونده</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[9.5px] font-black leading-none ${tierMeta.badgeClass}`}
                  >
                    {tierMeta.label}
                  </span>
                </div>
                <p className="text-[13px] leading-[1.85] text-[#F8FAFC] break-words">
                  {caseItem.hiddenTruth}
                </p>
              </div>

              {/* Rolling Coin & XP Payout */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-[16px] bg-[#221D14] border border-[#F59E0B]/45 p-3">
                  <div className="flex items-center justify-center gap-1.5 text-lg font-black text-[#FBBF24] tabular-nums">
                    <GoldMedallionCoinIcon size={22} animated={false} />
                    <RollingNumber value={victorySummary.coins} prefix="+" />
                  </div>
                  <div className="text-[11px] font-bold text-[#94A3B8] mt-0.5">سکه جایزه</div>
                </div>

                <div className="rounded-[16px] bg-[#11262A] border border-[#14B8A6]/45 p-3">
                  <div className="text-lg font-black text-[#2DD4BF] tabular-nums">
                    <RollingNumber value={victorySummary.xp} prefix="+" />
                  </div>
                  <div className="text-[11px] font-bold text-[#94A3B8] mt-0.5">امتیاز کارآگاهی</div>
                </div>
              </div>

              {/* Chunky Tactile Next Case & Home Buttons */}
              <div className="space-y-2.5 pt-1">
                {nextCaseObj && (
                  <button
                    type="button"
                    aria-label={`رفتن به پرونده بعدی: ${nextCaseObj.title}`}
                    onClick={() => {
                      soundEngine.playPaperRustle();
                      setVictorySummary(null);
                      onOpenNextCase(nextCaseObj.id);
                    }}
                    className="btn-3d btn-3d-amber sheen-sweep w-full min-h-[54px] px-4 py-2 rounded-[18px] text-[14px] font-black flex items-center justify-center gap-2 cursor-pointer leading-snug"
                  >
                    <span>رفتن به پرونده بعدی</span>
                    <ChevronLeftIcon size={19} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setVictorySummary(null);
                    onBack();
                  }}
                  className="btn-3d btn-3d-navy w-full h-[46px] px-4 rounded-[16px] text-xs font-extrabold cursor-pointer"
                >
                  بازگشت به میز کارآگاه
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
