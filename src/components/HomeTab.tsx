import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { TIER_CONFIG } from '../data/cases';
import {
  formatCountdown,
  getAssignedDifficultyTier,
  getDailyChestReward,
  toPersianDigits,
} from '../logic/gameRules';
import {
  getLuckyWheelRemainingMs,
  isLuckyWheelReady,
} from '../logic/luckyWheel';
import type { MysteryCase, PlayerState } from '../types/game';
import {
  CaseThemeIllustration,
  CheckIcon,
  ChevronLeftIcon,
  CloseIcon,
  CloudShieldIcon,
  FocusBulbIcon,
  GoldMedallionCoinIcon,
  LuckyWheelEmblemIcon,
  SparkleBadgeIcon,
  TreasureChestIcon, PeopleIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';
import { getCaseMood } from '../logic/caseMood';
import './homeVisuals.css';

/**
 * Pauses the home screen's decorative CSS animations while the page is hidden or the native app is
 * in the background, by flipping a data attribute on the root (no React state, no re-render).
 * The home tab being inactive needs nothing here: HomeTab is unmounted then.
 */
function useDecorPause(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    let nativeActive = true;
    const apply = () => {
      const el = ref.current;
      if (!el) return;
      el.dataset.decor = document.hidden || !nativeActive ? 'paused' : 'run';
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    let removeAppState: (() => void) | null = null;
    let cancelled = false;
    import('@capacitor/core')
      .then(async ({ Capacitor }) => {
        if (!Capacitor.isNativePlatform() || cancelled) return;
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('appStateChange', ({ isActive }) => {
          nativeActive = isActive;
          apply();
        });
        if (cancelled) handle.remove();
        else removeAppState = () => handle.remove();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', apply);
      removeAppState?.();
    };
  }, [ref]);
}

/** Rain case emblem split into composited layers: drifting cloud + three falling drops. */
const RainEmblem: React.FC<{ size: number }> = ({ size }) => (
  <div className="zp-rain" style={{ width: size, height: size }} aria-hidden="true">
    <svg className="zp-rain-layer zp-rain-cloud zp-decor" width={size} height={size} viewBox="0 0 56 56" fill="none">
      <path
        d="M16 30H40C44.4 30 48 26.6 48 22.4C48 18.6 45 15.5 41.3 15.1C39.8 10.4 35.4 7 30.2 7C24 7 18.9 11.8 18.6 18C14.7 18.4 11.6 21.6 11.6 25.5C11.6 28.2 13.6 30 16 30Z"
        fill="#38BDF8"
      />
      <path
        d="M18 28H39C42.5 28 45.2 25.3 45.2 22C45.2 18.9 42.9 16.4 39.8 16.1C38.6 12.2 35 9.5 30.7 9.5C25.5 9.5 21.3 13.5 21 18.5C17.8 18.8 15.2 21.4 15.2 24.5C15.2 26.7 16.5 28 18 28Z"
        fill="#7DD3FC"
      />
    </svg>
    <svg className="zp-rain-layer zp-rain-drop zp-rain-drop-1 zp-decor" width={size} height={size} viewBox="0 0 56 56" fill="none">
      <path d="M18 35C18 35 15 39.5 15 41.5C15 43.2 16.3 44.5 18 44.5C19.7 44.5 21 43.2 21 41.5C21 39.5 18 35 18 35Z" fill="#14B8A6" />
    </svg>
    <svg className="zp-rain-layer zp-rain-drop zp-rain-drop-2 zp-decor" width={size} height={size} viewBox="0 0 56 56" fill="none">
      <path d="M29 37C29 37 26 41.5 26 43.5C26 45.2 27.3 46.5 29 46.5C30.7 46.5 32 45.2 32 43.5C32 41.5 29 37 29 37Z" fill="#F59E0B" />
    </svg>
    <svg className="zp-rain-layer zp-rain-drop zp-rain-drop-3 zp-decor" width={size} height={size} viewBox="0 0 56 56" fill="none">
      <path d="M40 35C40 35 37 39.5 37 41.5C37 43.2 38.3 44.5 40 44.5C41.7 44.5 43 43.2 43 41.5C43 39.5 40 35 40 35Z" fill="#38BDF8" />
    </svg>
  </div>
);

interface HomeTabProps {
  state: PlayerState;
  allCases: MysteryCase[];
  seasonTwoTitle: string;
  isAccountLinked: boolean;
  onOpenCase: (caseId: number) => void;
  /** 1.3.3 part 3: «اتاق بازی» in the middle of the case-start card → social hub, rooms section */
  onOpenGameRoom?: () => void;
  /** 1.3.3 part 3: story mode + challenges tiles (same tile style as the quick actions) */
  onOpenStory?: () => void;
  storyLabel?: string;
  onOpenChallenges?: () => void;
  challengesLabel?: string;
  onGoToStages: (season?: 's1' | 's2') => void;
  onOpenDailyStreakModal: () => void;
  onClaimDailyChest: () => void;
  onOpenDoubleChestVideo: () => void;
  onOpenLuckyWheel: () => void;
  onOpenAccountModal: () => void;
  onDismissCloudPrompt: () => void;
}

export const HomeTab: React.FC<HomeTabProps> = ({
  state,
  allCases,
  seasonTwoTitle,
  isAccountLinked,
  onOpenCase,
  onOpenGameRoom,
  onOpenStory,
  storyLabel,
  onOpenChallenges,
  challengesLabel,
  onGoToStages,
  onOpenDailyStreakModal,
  onClaimDailyChest,
  onOpenDoubleChestVideo,
  onOpenLuckyWheel,
  onOpenAccountModal,
  onDismissCloudPrompt,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [deckPressed, setDeckPressed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useDecorPause(rootRef);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const activeCase =
    allCases.find((c) => c.id === state.activeCaseId) ?? allCases[0];
  const activeProgress = state.cases[activeCase.id];
  const remainingQuestions = Math.max(
    0,
    activeCase.maxQuestions - (activeProgress?.questionsUsed ?? 0)
  );
  const hasStartedCase =
    (activeProgress?.questionsUsed ?? 0) > 0 || (activeProgress?.feed.length ?? 0) > 0;

  const season1Cases = allCases.filter((c) => (c.season ?? 1) === 1);
  const totalSolvedSeason1 = season1Cases.filter((c) => state.cases[c.id]?.solved).length;
  const season1Pct =
    season1Cases.length > 0
      ? Math.round((totalSolvedSeason1 / season1Cases.length) * 100)
      : 0;

  const todayReward = getDailyChestReward(state.dailyChest.currentDay);
  const countdownText = formatCountdown(state.dailyChest.nextResetAt - nowMs);

  const wheelReady = isLuckyWheelReady(state.luckyWheelNextSpinAt, nowMs);
  const wheelCountdown = formatCountdown(
    getLuckyWheelRemainingMs(state.luckyWheelNextSpinAt, nowMs)
  );

  // Small SVG ring metrics for Block 3 right tile
  const miniRadius = 17;
  const miniCirc = 2 * Math.PI * miniRadius;
  const miniOffset = miniCirc - (season1Pct / 100) * miniCirc;

  const activeSeasonLabel =
    activeCase.season === 2 ? seasonTwoTitle : 'فصل ۱: سایه‌های شهر';

  const showCloudSaveInvite =
    Boolean(state.cases[1]?.solved) && !isAccountLinked && !state.cloudPromptDismissed;

  const mood = getCaseMood(activeCase.slug);
  const moodStyle = {
    '--zp-mood-a': mood.borderFrom,
    '--zp-mood-b': mood.borderTo,
    '--zp-mood-glow': mood.glow,
  } as React.CSSProperties;

  return (
    <div ref={rootRef} data-decor="run" className="zp-home relative flex-1 flex flex-col overflow-hidden">
      {/* Background depth: very faint, slowly drifting light glows (transform/opacity only) */}
      <div className="zp-home-bg" aria-hidden="true">
        <div className="zp-glow zp-glow-a zp-decor" />
        <div className="zp-glow zp-glow-b zp-decor" />
        <div className="zp-glow zp-glow-c zp-decor" />
      </div>
    <div className="relative z-[1] flex-1 overflow-y-auto noir-scroll px-4 pt-4 pb-[156px] space-y-4">
      {/* NON-INTRUSIVE POST-STAGE-1 CLOUD SAVE INVITE STRIP */}
      {showCloudSaveInvite && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          data-testid="home-cloud-invite-strip"
          className="rounded-[18px] bg-[#10262A] border border-[#14B8A6]/60 px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-[0_8px_20px_rgba(3,6,14,0.45)]"
        >
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onOpenAccountModal();
            }}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-right cursor-pointer"
          >
            <CloudShieldIcon size={32} active />
            <span className="text-[11.5px] font-extrabold text-[#CCFBF1] leading-[1.6] break-words">
              با حساب گوگل وارد شو تا پیشرفتت نپره (+۱۰۰ سکه هدیه!)
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onDismissCloudPrompt();
            }}
            aria-label="بستن پیشنهاد ذخیره ابری"
            className="w-7 h-7 rounded-full bg-[#151D2E]/85 hover:bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={13} />
          </button>
        </motion.div>
      )}

      {/* BLOCK 1: COMPACT DAILY STREAK BANNER (height 72px, radius 20px, padding 12px 16px) */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28 }}
        onClick={() => {
          soundEngine.playClick();
          onOpenDailyStreakModal();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenDailyStreakModal();
          }
        }}
        aria-label="صندوق روزانه و جدول جوایز ۷ روزه"
        className="game-card zp-tone-chest min-h-[72px] rounded-[20px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:border-[#35496E] transition-colors"
      >
        {/* Right: Chunky Treasure Chest + Badge + Title & Live Countdown */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative shrink-0">
            {!state.dailyChest.claimedToday && (
              <span
                aria-hidden="true"
                className="zp-pulse-halo zp-decor"
                style={{ '--zp-pulse-color': 'rgba(251, 191, 36, 0.42)', '--zp-pulse-delay': '0s' } as React.CSSProperties}
              />
            )}
            <TreasureChestIcon size={42} open={state.dailyChest.claimedToday} className="relative" />
            {state.dailyChest.claimedToday ? (
              <span className="absolute -top-1 -left-1 w-5 h-5 rounded-full bg-[#14B8A6] text-[#0B101B] flex items-center justify-center border-2 border-[#151D2E]">
                <CheckIcon size={11} />
              </span>
            ) : (
              <span className="absolute -top-1.5 -left-1 zp-twinkle zp-decor">
                <SparkleBadgeIcon size={18} />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-black text-[#F8FAFC] leading-snug break-words">
              صندوق روزانه • روز {toPersianDigits(state.dailyChest.currentDay)} از ۷
            </div>
            <div className="text-[11px] font-bold text-[#94A3B8] tabular-nums mt-0.5 leading-snug">
              {state.dailyChest.claimedToday
                ? `صندوق بعدی: ${countdownText}`
                : `جایزه امروز: +${toPersianDigits(todayReward)} سکه`}
            </div>
          </div>
        </div>

        {/* Left: Compact Mint-Teal 3D Push Button */}
        <div className="shrink-0 relative rounded-[12px]" onClick={(e) => e.stopPropagation()}>
          {!state.dailyChest.claimedToday && (
            <span
              aria-hidden="true"
              className="zp-pulse-ring zp-decor"
              style={{ '--zp-pulse-color': 'rgba(45, 212, 191, 0.55)', '--zp-pulse-delay': '0s' } as React.CSSProperties}
            />
          )}
          {!state.dailyChest.claimedToday ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onClaimDailyChest();
              }}
              className="btn-3d btn-3d-mint h-[38px] px-3.5 rounded-[12px] text-xs font-black whitespace-nowrap cursor-pointer"
            >
              باز کردن
            </button>
          ) : !state.dailyChest.doubledToday ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onOpenDoubleChestVideo();
              }}
              className="btn-3d btn-3d-mint h-[38px] px-3 rounded-[12px] text-[11px] font-black whitespace-nowrap cursor-pointer tabular-nums"
            >
              ۲ برابر (+{toPersianDigits(todayReward)})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onOpenDailyStreakModal();
              }}
              className="h-[38px] px-3 rounded-[12px] bg-[#1D273D] border border-[#263450] text-[11px] font-extrabold text-[#14B8A6] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <CheckIcon size={13} />
              <span>دریافت شد</span>
            </button>
          )}
        </div>
      </motion.section>

      {/* BLOCK 2: CENTERPIECE 3D STACKED ACTIVE CASE DECK (padding 22px, radius 26px) */}
      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, delay: 0.05 }}
        aria-label="پرونده فعال"
        onPointerDown={() => setDeckPressed(true)}
        onPointerUp={() => setDeckPressed(false)}
        onPointerLeave={() => setDeckPressed(false)}
        className="relative pb-4"
      >
        {/* Back Deck Card #2 */}
        <motion.div
          aria-hidden="true"
          animate={
            deckPressed
              ? { y: 4, rotate: -3.2, scale: 0.99 }
              : { y: 0, rotate: -2.2, scale: 1 }
          }
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="absolute inset-x-5 bottom-0 h-16 rounded-[24px] bg-[#0D1526] border border-[#243554] shadow-[0_12px_24px_rgba(2,5,12,0.75)]"
        />
        {/* Back Deck Card #1 */}
        <motion.div
          aria-hidden="true"
          animate={
            deckPressed
              ? { y: 2, rotate: 2.8, scale: 0.995 }
              : { y: 0, rotate: 1.8, scale: 1 }
          }
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="absolute inset-x-2.5 bottom-[7px] h-16 rounded-[25px] bg-[#121B30] border border-[#2A3D61] shadow-[0_12px_24px_rgba(2,5,12,0.72)]"
        />

        {/* Foreground Main Active Case Card */}
        <motion.div
          animate={deckPressed ? { y: 1 } : { y: 0 }}
          transition={{ type: 'spring', stiffness: 450, damping: 28 }}
          data-testid="home-active-case-card"
          data-case-mood={mood.idle}
          style={moodStyle}
          className="relative game-card rounded-[26px] p-[22px] space-y-4"
        >
          {/* Case mood: soft breathing edge glow + static gradient border */}
          <span aria-hidden="true" className="zp-case-glow zp-decor" />
          <span aria-hidden="true" className="zp-case-ring" />
          {/* Top Row: Season Pill (Right) + Color-Coded Difficulty & Stage Badge (Left) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1D273D] border border-[#263450] text-[11px] font-extrabold text-[#94A3B8] leading-none">
              <span className="w-2 h-2 rounded-full bg-[#14B8A6] shrink-0" aria-hidden="true" />
              <span>{activeSeasonLabel}</span>
            </span>
            {(() => {
              const tierKey = activeCase.tier ?? getAssignedDifficultyTier(activeCase.id);
              const tCfg = TIER_CONFIG[tierKey];
              return (
                <span
                  data-testid="home-difficulty-badge"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-black tabular-nums shrink-0 leading-none ${tCfg.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${tCfg.dotClass}`} aria-hidden="true" />
                  <span>
                    {tCfg.label} • پرونده{' '}
                    {toPersianDigits(
                      activeCase.season === 2 ? activeCase.tierIndex : activeCase.id
                    )}
                  </span>
                </span>
              );
            })()}
          </div>

          {/* Visual Centerpiece: 76px Circular Soft-Navy Emblem + Bespoke Mystery Illustration */}
          <div className="flex flex-col items-center text-center pt-1">
            <div className="relative mb-3.5">
              <span aria-hidden="true" className="zp-emblem-halo" />
              <div
                data-testid="home-case-emblem"
                className="relative w-[76px] h-[76px] rounded-full bg-[#1D273D] border-2 border-[#2C3E5E] shadow-[inset_0_2px_8px_rgba(255,255,255,0.06),0_10px_20px_rgba(4,7,15,0.55)] flex items-center justify-center"
              >
                {mood.idle === 'rain' ? (
                  <RainEmblem size={50} />
                ) : (
                  <>
                    <div className={`zp-idle-${mood.idle} zp-decor`}>
                      <CaseThemeIllustration slug={activeCase.slug} size={50} />
                    </div>
                    <span aria-hidden="true" className="zp-emblem-shimmer zp-decor">
                      <span />
                    </span>
                  </>
                )}
              </div>
            </div>

            <h1 className="text-[22px] sm:text-[24px] font-black text-[#F8FAFC] leading-[1.35] tracking-tight break-words w-full">
              {activeCase.title}
            </h1>

            <p className="mt-2.5 w-full text-[13.5px] leading-[1.8] text-[#94A3B8] text-center break-words">
              {activeCase.preview}
            </p>
          </div>

          {/* 1.3.3 part 3: «اتاق بازی» in the middle of the case-start card */}
          {onOpenGameRoom && (
            <div className="flex justify-center">
              <button
                type="button"
                data-testid="home-game-room"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenGameRoom();
                }}
                className="btn-3d btn-3d-mint h-[40px] px-5 rounded-[15px] text-[13px] font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <PeopleIcon size={18} />
                <span>اتاق بازی</span>
              </button>
            </div>
          )}
          {/* Compact 3-Stat Horizontal Strip (8px gap, clean padding) */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="min-h-[36px] rounded-full bg-[#1D273D] border border-[#263450] px-2.5 py-1 flex items-center justify-center gap-1 text-[10.5px] font-extrabold text-[#FBBF24] tabular-nums whitespace-nowrap">
              <GoldMedallionCoinIcon size={15} animated={false} />
              <span>تا {toPersianDigits(activeCase.maxCoinReward)} سکه</span>
            </div>

            <div className="min-h-[36px] rounded-full bg-[#1D273D] border border-[#263450] px-2.5 py-1 flex items-center justify-center text-[10.5px] font-extrabold text-[#F8FAFC] tabular-nums whitespace-nowrap">
              {toPersianDigits(remainingQuestions)}/{toPersianDigits(activeCase.maxQuestions)} سؤال
            </div>

            <div className="min-h-[36px] rounded-full bg-[#1D273D] border border-[#263450] px-2.5 py-1 flex items-center justify-center gap-1 text-[10.5px] font-extrabold text-[#F8FAFC] tabular-nums whitespace-nowrap">
              <FocusBulbIcon size={15} active={state.hearts > 0} />
              <span>{toPersianDigits(state.hearts)} تمرکز</span>
            </div>
          </div>

          {/* Full-width Chunky 3D Warm-Amber Button (54px height, 18px radius, 4px bottom lip) */}
          <div className="relative rounded-[18px]">
          <span
            aria-hidden="true"
            className="zp-pulse-ring zp-decor"
            style={{ '--zp-pulse-color': 'rgba(251, 191, 36, 0.45)', '--zp-pulse-delay': '2.3s' } as React.CSSProperties}
          />
          <button
            type="button"
            data-testid="home-start-case"
            onClick={() => {
              soundEngine.playPaperRustle();
              onOpenCase(activeCase.id);
            }}
            className="btn-3d btn-3d-amber sheen-sweep zp-sheen-calm w-full h-[54px] rounded-[18px] text-[15px] font-black flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>{hasStartedCase ? 'ادامه بازجویی' : 'شروع پرونده'}</span>
            <ChevronLeftIcon size={20} />
          </button>
          </div>
        </motion.div>
      </motion.section>

      {/* BLOCK 3: QUICK ACTION DUAL-TILES (Right: مسیر فصل ۱ | Left: گردونه شانس) */}
      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, delay: 0.1 }}
        aria-label="دسترسی سریع"
        className="grid grid-cols-2 gap-3 mb-[26px]"
      >
        {/* Right Tile: مسیر فصل ۱ */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={() => {
            soundEngine.playClick();
            onGoToStages(activeCase.season === 2 ? 's2' : 's1');
          }}
          className="game-card zp-tone-season min-h-[100px] rounded-[20px] p-3.5 flex flex-col justify-between gap-2 text-right cursor-pointer hover:border-[#14B8A6]/60 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-black text-[#F8FAFC] leading-snug">مسیر فصل ۱</div>
              <div className="text-[11px] font-bold text-[#14B8A6] tabular-nums mt-0.5">
                {toPersianDigits(totalSolvedSeason1)} از {toPersianDigits(season1Cases.length)}
              </div>
            </div>

            <div className="relative w-[40px] h-[40px] flex items-center justify-center shrink-0">
              <svg className="w-[40px] h-[40px] -rotate-90" viewBox="0 0 40 40" aria-hidden="true">
                <circle cx="20" cy="20" r={miniRadius} stroke="#1D273D" strokeWidth="3.5" fill="none" />
                <circle
                  cx="20"
                  cy="20"
                  r={miniRadius}
                  stroke="#14B8A6"
                  strokeWidth="3.5"
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={miniCirc}
                  strokeDashoffset={miniOffset}
                />
              </svg>
              <span className="absolute text-[10px] font-black text-[#F8FAFC] tabular-nums">
                {toPersianDigits(season1Pct)}٪
              </span>
            </div>
          </div>

          <div className="w-full h-2 rounded-full bg-[#1D273D] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-l from-[#14B8A6] to-[#2DD4BF] transition-all duration-500"
              style={{ width: `${Math.max(8, season1Pct)}%` }}
            />
          </div>
        </motion.button>

        {/* Left Tile: Vibrant گردونه شانس (Lucky Wheel) */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={() => {
            soundEngine.playClick();
            onOpenLuckyWheel();
          }}
          className={`game-card min-h-[100px] rounded-[20px] p-3.5 flex flex-col justify-between gap-2 text-right cursor-pointer transition-colors ${
            wheelReady
              ? 'border-[#F59E0B]/55 bg-gradient-to-br from-[#1C2338] to-[#151D2E] hover:border-[#F59E0B]'
              : 'zp-tone-wheel hover:border-[#35496E]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-black text-[#F8FAFC] leading-snug">گردونه شانس</div>
              <div className="text-[10.5px] font-bold text-[#94A3B8] mt-0.5 leading-snug">
                شانس‌ت رو امتحان کن
              </div>
            </div>
            <div className="relative shrink-0">
              {wheelReady ? (
                <span
                  aria-hidden="true"
                  className="zp-pulse-halo zp-decor"
                  style={{ '--zp-pulse-color': 'rgba(251, 191, 36, 0.40)', '--zp-pulse-delay': '4.6s' } as React.CSSProperties}
                />
              ) : (
                <span aria-hidden="true" className="zp-icon-halo zp-icon-halo-violet" />
              )}
              <div className={wheelReady ? 'relative zp-wheel-sway zp-decor' : 'relative'}>
                <LuckyWheelEmblemIcon size={38} />
              </div>
            </div>
          </div>

          {wheelReady ? (
            <span className="relative flex self-start rounded-full">
              <span
                aria-hidden="true"
                className="zp-pulse-ring zp-decor"
                style={{ '--zp-pulse-color': 'rgba(45, 212, 191, 0.55)', '--zp-pulse-delay': '4.6s' } as React.CSSProperties}
              />
              <span
                data-testid="home-wheel-ready-pill"
                className="relative inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#14B8A6] text-[#0B101B] text-[10px] font-black leading-none shadow-[0_2px_0_#0F766E]"
              >
                آماده چرخش!
              </span>
            </span>
          ) : (
            <span
              data-testid="home-wheel-cooldown-pill"
              className="inline-flex items-center gap-1 self-start px-3 py-1 rounded-full bg-[#1D273D] border border-[#263450] text-[10px] font-extrabold text-[#FBBF24] tabular-nums leading-none whitespace-nowrap"
            >
              {state.bonusWheelTickets > 0
                ? `${toPersianDigits(state.bonusWheelTickets)} بلیت آماده`
                : wheelCountdown}
            </span>
          )}
        </motion.button>
      </motion.section>

      {/* 1.3.3 part 3: story mode + challenges (same dual-tile language as the quick actions above) */}
      {(onOpenStory || onOpenChallenges) && (
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.34, delay: 0.14 }}
          aria-label="داستان و چالش‌ها"
          className="grid grid-cols-2 gap-3 mb-[26px]"
        >
          {onOpenStory && (
            <motion.button
              type="button"
              data-testid="home-story"
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                soundEngine.playPaperRustle();
                onOpenStory();
              }}
              className="game-card zp-tone-season min-h-[86px] rounded-[20px] p-3.5 flex flex-col justify-between gap-2 text-right cursor-pointer hover:border-[#14B8A6]/60 transition-colors"
            >
              <div className="text-[13px] font-black text-[#F8FAFC] leading-snug">حالت داستانی</div>
              <div className="text-[11px] font-bold text-[#14B8A6] tabular-nums leading-snug">{storyLabel}</div>
            </motion.button>
          )}
          {onOpenChallenges && (
            <motion.button
              type="button"
              data-testid="home-challenges"
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                soundEngine.playClick();
                onOpenChallenges();
              }}
              className="game-card zp-tone-wheel min-h-[86px] rounded-[20px] p-3.5 flex flex-col justify-between gap-2 text-right cursor-pointer hover:border-[#F59E0B]/60 transition-colors"
            >
              <div className="text-[13px] font-black text-[#F8FAFC] leading-snug">چالش‌ها</div>
              <div className="text-[11px] font-bold text-[#FBBF24] tabular-nums leading-snug">{challengesLabel}</div>
            </motion.button>
          )}
        </motion.section>
      )}
    </div>
    </div>
  );
};
