import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { TIER_CONFIG } from '../data/cases';
import {
  getAssignedDifficultyTier,
  isCaseUnlocked,
  toPersianDigits,
} from '../logic/gameRules';
import type { CaseProgress, MysteryCase, PlayerState } from '../types/game';
import { getCaseListStatus, type CaseListStatus } from '../logic/caseHints';
import {
  BellIcon,
  CaseThemeIllustration,
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  GoldMedallionCoinIcon,
  PadlockIcon,
  SealedVaultIcon,
  StarIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface StagesTabProps {
  state: PlayerState;
  allCases: MysteryCase[];
  seasonTwoUnlocked: boolean;
  seasonTwoTitle: string;
  selectedSeason: 's1' | 's2';
  onSelectSeason: (season: 's1' | 's2') => void;
  onOpenCase: (caseId: number) => void;
  onNotifySeasonTwo: () => void;
}

// Shared 320px playfield coordinate geometry (immune to RTL mirroring)
const PLAYFIELD_WIDTH = 320;
const X_PATTERN_PCT = [0.5, 0.76, 0.5, 0.24]; // Center -> Right -> Center -> Left -> Center...
const FIRST_NODE_Y = 82;
const BASE_STEP_Y = 154;

const STATUS_META: Record<CaseListStatus, { label: string; className: string }> = {
  locked: { label: 'قفل', className: 'bg-[#111827] border-[#2C3C5B] text-[#94A3B8]' },
  new: { label: 'آماده شروع', className: 'bg-[#1D273D] border-[#3B527A] text-[#E2E8F0]' },
  in_progress: { label: 'نیمه‌کاره', className: 'bg-[#11262A] border-[#14B8A6]/60 text-[#2DD4BF]' },
  solved: { label: 'حل شده', className: 'bg-[#14B8A6] border-[#14B8A6] text-[#0B101B]' },
};

/** One status chip used by the map callout and the brief sheet (locked / new / in progress / solved). */
const CaseStatusBadge: React.FC<{ status: CaseListStatus; testId?: string }> = ({ status, testId }) => {
  const meta = STATUS_META[status];
  return (
    <span
      data-testid={testId}
      data-status={status}
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10.5px] font-black leading-none whitespace-nowrap ${meta.className}`}
    >
      {status === 'solved' ? <CheckIcon size={12} /> : status === 'locked' ? <PadlockIcon size={11} tone="slate" /> : null}
      <span>{meta.label}</span>
    </span>
  );
};

/** «۳ از ۱۰ سؤال • ۱ سرنخ» — progress facts for a started case, '' when nothing to say. */
function progressLine(c: MysteryCase, prog: CaseProgress | undefined): string {
  if (!prog) return '';
  const parts: string[] = [];
  if (prog.questionsUsed > 0) parts.push(`${toPersianDigits(prog.questionsUsed)} از ${toPersianDigits(c.maxQuestions)} سؤال`);
  if (prog.unlockedClues.length > 0) parts.push(`${toPersianDigits(prog.unlockedClues.length)} سرنخ`);
  if ((prog.wrongAttempts ?? 0) > 0) parts.push(`${toPersianDigits(prog.wrongAttempts)} پاسخ غلط`);
  return parts.join('، ');
}

interface PositionedNode {
  caseItem: MysteryCase;
  displayNum: number;
  idx: number;
  x: number;
  y: number;
  xPct: number;
  solved: boolean;
  unlocked: boolean;
  isActive: boolean;
  stars: number;
}

export const StagesTab: React.FC<StagesTabProps> = ({
  state,
  allCases,
  seasonTwoUnlocked,
  seasonTwoTitle,
  selectedSeason,
  onSelectSeason,
  onOpenCase,
  onNotifySeasonTwo,
}) => {
  const [notifiedS2, setNotifiedS2] = useState(false);
  const [briefCase, setBriefCase] = useState<MysteryCase | null>(null);
  const [calloutHeight, setCalloutHeight] = useState<number>(232);
  const activeNodeRef = useRef<HTMLDivElement | null>(null);
  const calloutCardRef = useRef<HTMLDivElement | null>(null);

  const isViewingSeason2Map = selectedSeason === 's2' && seasonTwoUnlocked;

  const visibleCases = useMemo(() => {
    if (isViewingSeason2Map) {
      return allCases
        .filter((c) => c.season === 2)
        .sort((a, b) => a.tierIndex - b.tierIndex || a.id - b.id);
    }
    // Unified single progression trail for ALL Season 1 stages (no difficulty filters or locks)
    return allCases
      .filter((c) => (c.season ?? 1) === 1)
      .sort((a, b) => a.id - b.id);
  }, [allCases, isViewingSeason2Map]);

  const seasonSolvedCount = visibleCases.filter((c) => state.cases[c.id]?.solved).length;

  const currentActiveInView =
    visibleCases.find(
      (c) =>
        isCaseUnlocked(c, state, allCases) &&
        !state.cases[c.id]?.solved &&
        c.id === state.activeCaseId
    ) ??
    visibleCases.find((c) => isCaseUnlocked(c, state, allCases) && !state.cases[c.id]?.solved) ??
    null;

  // Measure the Active Case Callout Card live so taller Persian hooks never collide with the next stage node
  useLayoutEffect(() => {
    const el = calloutCardRef.current;
    if (!el) return;
    const updateHeight = () => {
      const measured = Math.ceil(el.getBoundingClientRect().height);
      if (measured > 120) {
        setCalloutHeight(measured);
      }
    };
    updateHeight();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [currentActiveInView?.id, selectedSeason]);

  // Compute exact geometric centers (X, Y) for every node on the 320px playfield
  const { nodes, totalCanvasHeight } = useMemo(() => {
    const computed: PositionedNode[] = [];
    let currentY = FIRST_NODE_Y;

    visibleCases.forEach((c, idx) => {
      const xPct = X_PATTERN_PCT[idx % X_PATTERN_PCT.length];
      const x = Math.round(PLAYFIELD_WIDTH * xPct);
      const prog = state.cases[c.id];
      const solved = Boolean(prog?.solved);
      const unlocked = isCaseUnlocked(c, state, allCases);
      const isActive = currentActiveInView?.id === c.id;
      const displayNum = c.season === 2 ? idx + 1 : c.id;

      // Guarantee generous vertical breathing room above an active node so "در جریان" never crowds the prior title pill
      if (idx > 0 && isActive) {
        currentY += 32;
      }

      computed.push({
        caseItem: c,
        displayNum,
        idx,
        x,
        y: currentY,
        xPct,
        solved,
        unlocked,
        isActive,
        stars: prog?.stars ?? 0,
      });

      const activeExtra = isActive ? Math.max(210, calloutHeight + 48) : 0;
      currentY += BASE_STEP_Y + activeExtra;
    });

    const lastNode = computed[computed.length - 1];
    const height = lastNode
      ? lastNode.y + (lastNode.isActive ? calloutHeight + 92 : 136)
      : 320;

    return { nodes: computed, totalCanvasHeight: height };
  }, [visibleCases, state, allCases, currentActiveInView, calloutHeight]);

  // Smoothly center the active stage in view when opening Stages tab or switching seasons
  useEffect(() => {
    if (selectedSeason === 's2' && !seasonTwoUnlocked) return;
    const t = window.setTimeout(() => {
      activeNodeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
    return () => clearTimeout(t);
  }, [selectedSeason, seasonTwoUnlocked, currentActiveInView?.id]);

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto noir-scroll px-4 pt-4 pb-[148px] space-y-4">
        {/* TOP SEASON SWITCHER (min-height 48px, radius 18px, 6px inner padding) */}
        <div
          className="relative min-h-[48px] rounded-[18px] bg-[#151D2E] border border-[#263450] p-[6px] grid grid-cols-2 gap-1.5"
          role="tablist"
          aria-label="انتخاب فصل"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedSeason === 's1'}
            onClick={() => {
              soundEngine.playClick();
              onSelectSeason('s1');
            }}
            className="relative min-h-[36px] rounded-[13px] px-3 py-1 flex items-center justify-center text-[11px] font-black cursor-pointer transition-colors"
          >
            {selectedSeason === 's1' && (
              <motion.div
                layoutId="seasonSwitcherPill"
                transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                className="absolute inset-0 rounded-[13px] bg-[#F59E0B] shadow-[0_2px_0_#B45309]"
              />
            )}
            <span
              className={`relative z-10 text-center leading-tight ${
                selectedSeason === 's1' ? 'text-[#0B101B]' : 'text-[#94A3B8]'
              }`}
            >
              فصل ۱: سایه‌های شهر
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={selectedSeason === 's2'}
            onClick={() => {
              soundEngine.playClick();
              onSelectSeason('s2');
            }}
            className="relative min-h-[36px] rounded-[13px] px-3 py-1 flex items-center justify-center gap-1.5 text-[11px] font-black cursor-pointer transition-colors"
          >
            {selectedSeason === 's2' && (
              <motion.div
                layoutId="seasonSwitcherPill"
                transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                className={`absolute inset-0 rounded-[13px] ${
                  seasonTwoUnlocked
                    ? 'bg-[#14B8A6] shadow-[0_2px_0_#0F766E]'
                    : 'bg-[#1D273D] border border-[#334568]'
                }`}
              />
            )}
            <span
              className={`relative z-10 flex items-center justify-center gap-1 text-center leading-tight ${
                selectedSeason === 's2'
                  ? seasonTwoUnlocked
                    ? 'text-[#0B101B]'
                    : 'text-[#F8FAFC]'
                  : 'text-[#94A3B8]'
              }`}
            >
              <span>{seasonTwoTitle}</span>
              {!seasonTwoUnlocked ? (
                <PadlockIcon size={13} tone={selectedSeason === 's2' ? 'amber' : 'slate'} />
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-[#0B101B]/20 text-[9px] font-black shrink-0">
                  جدید
                </span>
              )}
            </span>
          </button>
        </div>

        <AnimatePresence mode="wait">
          {selectedSeason === 's2' && !seasonTwoUnlocked ? (
            /* SEASON 2 LOCKED TEASER SCREEN: SEALED VAULT + "خبرم کن" */
            <motion.section
              key="season-2-vault"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              className="game-card rounded-[24px] p-6 text-center space-y-5 mt-2"
            >
              <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#241E14] border border-[#F59E0B]/45 text-xs font-black text-[#FBBF24]">
                <PadlockIcon size={14} tone="amber" />
                <span>به زودی...</span>
              </div>

              <motion.div
                animate={{ y: [0, -5, 0] }}
                transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut' }}
                className="flex justify-center py-2"
              >
                <SealedVaultIcon size={118} />
              </motion.div>

              <div className="space-y-2">
                <h2 className="text-xl font-black text-[#F8FAFC] leading-snug break-words">
                  {seasonTwoTitle}
                </h2>
                <p className="text-[13px] leading-[1.8] text-[#94A3B8] max-w-[300px] mx-auto break-words">
                  پرونده‌های عمارت متروکه در حال رمزگشایی هستند. با تکمیل پرونده‌های فصل اول برای ورود به این عمارت آماده شو!
                </p>
              </div>

              <div className="rounded-[16px] bg-[#1D273D] border border-[#263450] px-4 py-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-[#94A3B8] font-bold">وضعیت بایگانی فصل ۲</span>
                <span className="text-[#14B8A6] font-black">پرونده‌های جدید در دست ساخت</span>
              </div>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playCoinClink();
                  setNotifiedS2(true);
                  onNotifySeasonTwo();
                }}
                className={`btn-3d w-full h-[54px] px-4 rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer ${
                  notifiedS2 ? 'btn-3d-mint' : 'btn-3d-amber'
                }`}
              >
                {notifiedS2 ? (
                  <>
                    <CheckIcon size={18} />
                    <span>اطلاع‌رسانی فعال شد</span>
                  </>
                ) : (
                  <>
                    <BellIcon size={18} />
                    <span>خبرم کن</span>
                  </>
                )}
              </button>
            </motion.section>
          ) : (
            /* UNIFIED CONTINUOUS WINDING S-CURVE DETECTIVE MAP */
            <motion.div
              key={`season-map-${selectedSeason}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.24 }}
              className="space-y-4"
            >
              {/* Unified Season Summary Banner with Color-Coded Difficulty Legend */}
              <div className="game-card rounded-[20px] px-4 py-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-black text-[#F8FAFC] leading-snug break-words">
                      {isViewingSeason2Map ? seasonTwoTitle : 'فصل ۱: سایه‌های شهر'}
                    </h2>
                    <p className="text-[11px] leading-[1.7] text-[#94A3B8] mt-0.5 break-words">
                      {isViewingSeason2Map
                        ? 'بایگانی رمزگشایی‌شده عمارت متروکه • قابل بازی آفلاین'
                        : 'مسیر یکپارچه پرونده‌ها با دشواری پلکانی بدون قفل امتیاز'}
                    </p>
                  </div>
                  <span className="px-3 py-1.5 rounded-full bg-[#1D273D] border border-[#263450] text-xs font-black text-[#14B8A6] tabular-nums shrink-0 leading-none">
                    {toPersianDigits(seasonSolvedCount)} از {toPersianDigits(visibleCases.length)}
                  </span>
                </div>

                {/* Compact Difficulty Color Key */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5 border-t border-[#263450]/75">
                  {(['easy', 'medium', 'hard'] as const).map((tierKey) => {
                    const tCfg = TIER_CONFIG[tierKey];
                    return (
                      <span
                        key={tierKey}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-black leading-none ${tCfg.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${tCfg.dotClass}`} aria-hidden="true" />
                        <span>{tCfg.label}</span>
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* SHARED 320px COORDINATE PLAYFIELD (dir="ltr" locks exact X coordinates against RTL flip) */}
              <div
                dir="ltr"
                data-testid="winding-map-playfield"
                className="relative mx-auto"
                style={{ width: `${PLAYFIELD_WIDTH}px`, height: `${totalCanvasHeight}px` }}
              >
                {/* LAYER 0: PERFECT CONNECTING 4px DASHED SVG PATH (dead-center node-to-node) */}
                <svg
                  width={PLAYFIELD_WIDTH}
                  height={totalCanvasHeight}
                  viewBox={`0 0 ${PLAYFIELD_WIDTH} ${totalCanvasHeight}`}
                  fill="none"
                  className="pointer-events-none absolute inset-0 z-0"
                  aria-hidden="true"
                >
                  {nodes.slice(0, -1).map((fromNode, idx) => {
                    const toNode = nodes[idx + 1];
                    const dy = toNode.y - fromNode.y;
                    const d = `M ${fromNode.x} ${fromNode.y} C ${fromNode.x} ${
                      fromNode.y + dy * 0.48
                    }, ${toNode.x} ${toNode.y - dy * 0.48}, ${toNode.x} ${toNode.y}`;
                    const isSolvedSegment = fromNode.solved;

                    return (
                      <g key={`seg-${fromNode.caseItem.id}-${toNode.caseItem.id}`}>
                        <path
                          d={d}
                          stroke={isSolvedSegment ? '#0F3D3C' : '#162033'}
                          strokeWidth="6"
                          strokeLinecap="round"
                        />
                        <path
                          d={d}
                          stroke={isSolvedSegment ? '#14B8A6' : '#2D3D5A'}
                          strokeWidth="4"
                          strokeDasharray="10 10"
                          strokeLinecap="round"
                          className={isSolvedSegment ? 'animate-dash-march' : undefined}
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* LAYER 1: EXACT-COORDINATE STAGE NODES & UNDERNEATH ACTIVE CALLOUT CARD */}
                {nodes.map((node) => {
                  const { caseItem: c, displayNum, idx, x, y, solved, unlocked, isActive, stars } =
                    node;
                  // Clamp non-active title pill X inward so single-line Persian titles stay cleanly inside the 320px playfield
                  const safePillX = Math.max(94, Math.min(PLAYFIELD_WIDTH - 94, x));

                  const caseTier = c.tier ?? getAssignedDifficultyTier(displayNum);
                  const tierMeta = TIER_CONFIG[caseTier];

                  return (
                    <React.Fragment key={c.id}>
                      {/* Node Anchor centered at exact (x, y) */}
                      <motion.div
                        ref={isActive ? activeNodeRef : undefined}
                        initial={{ opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          delay: Math.min(idx * 0.03, 0.35),
                          type: 'spring',
                          stiffness: 420,
                          damping: 24,
                        }}
                        style={{ left: `${x}px`, top: `${y}px` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 z-10"
                      >
                        {isActive ? (
                          /* ACTIVE 78px WARM-AMBER CIRCLE ON EXACT S-CURVE COORDINATE */
                          <div className="relative flex items-center justify-center">
                            {/* Floating "در جریان" Mint-Teal badge dead-center horizontally directly above circle */}
                            <span
                              dir="rtl"
                              className="absolute bottom-[calc(100%+12px)] left-1/2 -translate-x-1/2 whitespace-nowrap px-3.5 py-1 rounded-full bg-[#14B8A6] text-[#0B101B] text-[11px] font-black leading-none shadow-[0_3px_10px_rgba(3,6,14,0.6)]"
                            >
                              در جریان
                            </span>

                            {/* Soft Pulsing Radar Ripple Ring strictly behind the 78px circle */}
                            <motion.span
                              aria-hidden="true"
                              animate={{ scale: [1, 1.48], opacity: [0.46, 0] }}
                              transition={{
                                duration: 2.1,
                                repeat: Infinity,
                                ease: 'easeOut',
                              }}
                              className="pointer-events-none absolute w-[78px] h-[78px] rounded-full border-2 border-[#F59E0B] bg-[#F59E0B]/12"
                            />

                            <motion.button
                              type="button"
                              dir="rtl"
                              animate={{ scale: [1, 1.035, 1] }}
                              transition={{ duration: 2.3, repeat: Infinity, ease: 'easeInOut' }}
                              whileTap={{ scale: 0.94 }}
                              onClick={() => {
                                soundEngine.playClick();
                                setBriefCase(c);
                              }}
                              aria-label={`پرونده ${toPersianDigits(displayNum)}: ${c.title} — در جریان`}
                              className="btn-3d btn-3d-amber relative w-[78px] h-[78px] rounded-full flex flex-col items-center justify-center border-2 border-[#FEF3C7]/75 cursor-pointer"
                            >
                              <span className="text-[10px] font-extrabold text-[#0B101B]/80 leading-none">
                                پرونده
                              </span>
                              <span className="text-2xl font-black text-[#0B101B] tabular-nums leading-tight">
                                {toPersianDigits(displayNum)}
                              </span>
                            </motion.button>
                          </div>
                        ) : solved ? (
                          /* SOLVED 64px MINT-TEAL CIRCLE */
                          <button
                            type="button"
                            dir="rtl"
                            onClick={() => {
                              soundEngine.playClick();
                              setBriefCase(c);
                            }}
                            aria-label={`پرونده ${toPersianDigits(displayNum)}: ${c.title} — حل شده`}
                            className="btn-3d btn-3d-mint w-[64px] h-[64px] rounded-full flex items-center justify-center border-2 border-[#99F6E4]/70 cursor-pointer"
                          >
                            <CheckIcon size={28} className="text-[#0B101B]" />
                          </button>
                        ) : unlocked ? (
                          /* UNLOCKED SECONDARY NODE */
                          <button
                            type="button"
                            dir="rtl"
                            onClick={() => {
                              soundEngine.playClick();
                              setBriefCase(c);
                            }}
                            aria-label={`پرونده ${toPersianDigits(displayNum)}: ${c.title}`}
                            className="btn-3d btn-3d-navy w-[64px] h-[64px] rounded-full flex items-center justify-center border-2 border-[#3B527A] cursor-pointer text-lg font-black text-[#F8FAFC] tabular-nums"
                          >
                            {toPersianDigits(displayNum)}
                          </button>
                        ) : (
                          /* UPCOMING LOCKED 58px DARK SLATE CIRCLE */
                          <div
                            dir="rtl"
                            aria-label={`پرونده ${toPersianDigits(displayNum)}: قفل شده`}
                            className="w-[58px] h-[58px] rounded-full bg-[#1D273D] border border-[#2C3C5B] shadow-[0_4px_0_#0D1422] flex flex-col items-center justify-center"
                          >
                            <PadlockIcon size={20} tone="slate" />
                            <span className="text-[10px] font-black text-[#94A3B8] tabular-nums leading-none mt-0.5">
                              {toPersianDigits(displayNum)}
                            </span>
                          </div>
                        )}
                      </motion.div>

                      {/* UNCLIPPED STARS & TITLE PILLS BELOW NON-ACTIVE NODES */}
                      {!isActive && solved && (
                        <div
                          dir="rtl"
                          style={{ left: `${safePillX}px`, top: `${y + 46}px` }}
                          className="absolute -translate-x-1/2 z-10 flex flex-col items-center pointer-events-none"
                        >
                          <div className="px-3 py-1 rounded-full bg-[#151D2E] border border-[#263450] flex items-center gap-1 shadow-[0_4px_12px_rgba(3,6,14,0.55)]">
                            {[1, 2, 3].map((st) => (
                              <StarIcon key={st} size={13} filled={stars >= st} />
                            ))}
                          </div>
                          <span
                            data-testid={`stage-pill-${c.id}`}
                            className="mt-[6px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#151D2E] border border-[#263450] text-[11px] font-extrabold text-[#F8FAFC] leading-none whitespace-nowrap shadow-[0_4px_10px_rgba(3,6,14,0.45)]"
                          >
                            <span className={`w-2 h-2 rounded-full shrink-0 ${tierMeta.dotClass}`} aria-hidden="true" />
                            <span>
                              {toPersianDigits(displayNum)}. {c.title}
                            </span>
                          </span>
                        </div>
                      )}

                      {!isActive && !solved && (
                        <div
                          dir="rtl"
                          style={{ left: `${safePillX}px`, top: `${y + (unlocked ? 46 : 42)}px` }}
                          className="absolute -translate-x-1/2 z-10 pointer-events-none"
                        >
                          <span
                            data-testid={`stage-pill-${c.id}`}
                            data-status={unlocked ? 'open' : 'locked'}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-[11px] leading-none whitespace-nowrap ${
                              unlocked
                                ? 'bg-[#151D2E] border-[#3B527A] font-extrabold text-[#F8FAFC] shadow-[0_4px_10px_rgba(3,6,14,0.45)]'
                                : 'bg-[#121a2a]/95 border-[#223049] font-bold text-[#8391A7]'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${tierMeta.dotClass} ${unlocked ? '' : 'opacity-60'}`}
                              aria-hidden="true"
                            />
                            <span>
                              {toPersianDigits(displayNum)}. {c.title}
                            </span>
                          </span>
                        </div>
                      )}

                      {/* FULL-WIDTH 320px ACTIVE CASE CALLOUT CARD DIRECTLY UNDERNEATH ACTIVE NODE */}
                      {isActive && (
                        <motion.div
                          ref={calloutCardRef}
                          dir="rtl"
                          initial={{ opacity: 0, y: 14 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            delay: Math.min(idx * 0.03, 0.3) + 0.08,
                            type: 'spring',
                            stiffness: 340,
                            damping: 26,
                          }}
                          style={{ top: `${y + 62}px`, left: '0px', width: `${PLAYFIELD_WIDTH}px` }}
                          className="absolute z-20"
                        >
                          {/* Upward Pointer Notch aimed directly at active node's exact horizontal coordinate */}
                          <span
                            aria-hidden="true"
                            style={{ left: `${x - 8}px` }}
                            className="absolute -top-2 w-4 h-4 rotate-45 bg-[#151D2E] border-t border-l border-[#F59E0B]/60 rounded-[2px]"
                          />

                          <div
                            data-testid="active-case-callout-card"
                            className="game-card relative rounded-[22px] p-[18px] border-[#F59E0B]/55 space-y-3 shadow-[0_14px_30px_rgba(3,6,14,0.72)]"
                          >
                            {/* Top Header Row ONLY: Bold Case Title + Color-Coded Difficulty Pill on Right, Compact 40px Illustrated Icon on Left */}
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <span
                                  data-testid="callout-difficulty-badge"
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[10.5px] font-black leading-none ${tierMeta.badgeClass}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${tierMeta.dotClass}`} aria-hidden="true" />
                                  <span>درجه: {tierMeta.label}</span>
                                </span>
                                <h3 className="text-[16px] font-black text-[#F8FAFC] leading-[1.45] break-words">
                                  {toPersianDigits(displayNum)}. {c.title}
                                </h3>
                              </div>
                              <div className="w-[40px] h-[40px] rounded-[12px] bg-[#1D273D] border border-[#263450] flex items-center justify-center shrink-0">
                                <CaseThemeIllustration slug={c.slug} size={28} />
                              </div>
                            </div>

                            {/* Status chip + progress so far (consistent with the brief sheet) */}
                            <div className="flex flex-wrap items-center gap-2">
                              <CaseStatusBadge
                                status={getCaseListStatus(true, state.cases[c.id])}
                                testId="callout-status-badge"
                              />
                              {progressLine(c, state.cases[c.id]) && (
                                <span className="text-[11px] font-bold text-[#94A3B8] tabular-nums leading-snug">
                                  {progressLine(c, state.cases[c.id])}
                                </span>
                              )}
                            </div>

                            {/* Full 100% Inner-Width Mystery Hook Paragraph — ZERO line-clamp, ZERO "..." truncation */}
                            <p className="w-full text-[13px] leading-[1.8] text-[#94A3B8] break-words">
                              {c.preview}
                            </p>

                            {/* Bottom Reward Pill & Primary CTA Row */}
                            <div className="flex items-center justify-between gap-2.5 pt-1">
                              <span className="h-[38px] px-3 rounded-full bg-[#241E14] border border-[#F59E0B]/40 inline-flex items-center gap-1.5 text-xs font-black text-[#FBBF24] tabular-nums shrink-0 leading-none">
                                <GoldMedallionCoinIcon size={16} animated={false} />
                                <span>تا {toPersianDigits(c.maxCoinReward)} سکه</span>
                              </span>

                              <button
                                type="button"
                                onClick={() => {
                                  soundEngine.playPaperRustle();
                                  onOpenCase(c.id);
                                }}
                                className="btn-3d btn-3d-amber sheen-sweep flex-1 h-[46px] px-3.5 rounded-[15px] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <span>
                                  {getCaseListStatus(true, state.cases[c.id]) === 'in_progress'
                                    ? 'ادامه پرونده'
                                    : 'شروع پرونده'}
                                </span>
                                <ChevronLeftIcon size={17} />
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* SLIDE-UP CASE BRIEF BOTTOM SHEET (when tapping an unlocked map node) */}
      <AnimatePresence>
        {briefCase && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end bg-[#05080F]/75 backdrop-blur-[2px]">
            <div className="flex-1" onClick={() => setBriefCase(null)} aria-hidden="true" />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              role="dialog"
              aria-modal="true"
              aria-label={`خلاصه پرونده ${briefCase.title}`}
              className="rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] p-5 pb-7 space-y-4 shadow-[0_-16px_36px_rgba(3,6,14,0.8)]"
            >
              <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto -mt-1" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-14 h-14 rounded-2xl bg-[#1D273D] border border-[#263450] flex items-center justify-center shrink-0">
                    <CaseThemeIllustration slug={briefCase.slug} size={40} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-testid="brief-difficulty-badge"
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10px] font-black leading-none ${
                          TIER_CONFIG[briefCase.tier ?? getAssignedDifficultyTier(briefCase.id)].badgeClass
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            TIER_CONFIG[briefCase.tier ?? getAssignedDifficultyTier(briefCase.id)].dotClass
                          }`}
                          aria-hidden="true"
                        />
                        <span>{TIER_CONFIG[briefCase.tier ?? getAssignedDifficultyTier(briefCase.id)].label}</span>
                      </span>
                      <span className="text-[11px] font-extrabold text-[#94A3B8] tabular-nums">
                        {briefCase.season === 2
                          ? `${seasonTwoTitle} • پرونده ${toPersianDigits(briefCase.tierIndex)}`
                          : `پرونده ${toPersianDigits(briefCase.id)}`}
                      </span>
                    </div>
                    <h3 className="text-lg font-black text-[#F8FAFC] leading-snug break-words">
                      {briefCase.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBriefCase(null)}
                  aria-label="بستن جزئیات پرونده"
                  className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
                >
                  <CloseIcon size={16} />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 px-1" data-testid="brief-status-row">
                <CaseStatusBadge
                  status={getCaseListStatus(
                    isCaseUnlocked(briefCase, state, allCases),
                    state.cases[briefCase.id]
                  )}
                  testId="brief-status-badge"
                />
                {state.cases[briefCase.id]?.solved && (
                  <span className="inline-flex items-center gap-0.5" aria-label={`${toPersianDigits(state.cases[briefCase.id]?.stars ?? 0)} ستاره`}>
                    {[1, 2, 3].map((st) => (
                      <StarIcon key={st} size={14} filled={(state.cases[briefCase.id]?.stars ?? 0) >= st} />
                    ))}
                  </span>
                )}
                {progressLine(briefCase, state.cases[briefCase.id]) && (
                  <span className="text-[11px] font-bold text-[#94A3B8] tabular-nums leading-snug">
                    {progressLine(briefCase, state.cases[briefCase.id])}
                  </span>
                )}
              </div>

              <p className="text-[13.5px] leading-[1.85] text-[#CBD5E1] rounded-[16px] bg-[#1D273D] p-4 border border-[#263450] break-words">
                {briefCase.preview}
              </p>

              <div className="flex items-center justify-between text-xs font-extrabold px-1 gap-2">
                <span className="flex items-center gap-1.5 text-[#FBBF24] tabular-nums">
                  <GoldMedallionCoinIcon size={18} animated={false} />
                  پاداش تا {toPersianDigits(briefCase.maxCoinReward)} سکه
                </span>
                <span className="text-[#94A3B8] tabular-nums">
                  حداکثر {toPersianDigits(briefCase.maxQuestions)} سؤال
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  const id = briefCase.id;
                  setBriefCase(null);
                  soundEngine.playPaperRustle();
                  onOpenCase(id);
                }}
                className="btn-3d btn-3d-amber sheen-sweep w-full h-[54px] px-4 rounded-[18px] text-[15px] font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>
                  {state.cases[briefCase.id]?.solved
                    ? 'مرور و بازی مجدد پرونده'
                    : getCaseListStatus(true, state.cases[briefCase.id]) === 'in_progress'
                    ? 'ادامه بازجویی'
                    : 'ورود به بازجویی'}
                </span>
                <ChevronLeftIcon size={19} />
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

