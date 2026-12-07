import React, { useEffect, useState } from 'react';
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
  TreasureChestIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface HomeTabProps {
  state: PlayerState;
  allCases: MysteryCase[];
  seasonTwoTitle: string;
  isAccountLinked: boolean;
  onOpenCase: (caseId: number) => void;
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

  return (
    <div className="flex-1 overflow-y-auto noir-scroll px-4 pt-4 pb-[156px] space-y-4">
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
              حسابت رو با شماره موبایل ثبت کن تا پیشرفتت نپره (+۵۰ سکه هدیه!)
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
        className="game-card min-h-[72px] rounded-[20px] px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:border-[#35496E] transition-colors"
      >
        {/* Right: Chunky Treasure Chest + Badge + Title & Live Countdown */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative shrink-0">
            <TreasureChestIcon size={42} open={state.dailyChest.claimedToday} />
            {state.dailyChest.claimedToday ? (
              <span className="absolute -top-1 -left-1 w-5 h-5 rounded-full bg-[#14B8A6] text-[#0B101B] flex items-center justify-center border-2 border-[#151D2E]">
                <CheckIcon size={11} />
              </span>
            ) : (
              <motion.span
                animate={{ y: [0, -3, 0], scale: [1, 1.12, 1] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute -top-1.5 -left-1"
              >
                <SparkleBadgeIcon size={18} />
              </motion.span>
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
        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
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
          className="relative game-card rounded-[26px] p-[22px] space-y-4"
        >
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
            <motion.div
              animate={{ y: [0, -3, 0] }}
              transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
              className="w-[76px] h-[76px] rounded-full bg-[#1D273D] border-2 border-[#2C3E5E] shadow-[inset_0_2px_8px_rgba(255,255,255,0.06),0_10px_20px_rgba(4,7,15,0.55)] flex items-center justify-center mb-3.5"
            >
              <CaseThemeIllustration slug={activeCase.slug} size={50} />
            </motion.div>

            <h1 className="text-[22px] sm:text-[24px] font-black text-[#F8FAFC] leading-[1.35] tracking-tight break-words w-full">
              {activeCase.title}
            </h1>

            <p className="mt-2.5 w-full text-[13.5px] leading-[1.8] text-[#94A3B8] text-center break-words">
              {activeCase.preview}
            </p>
          </div>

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
          <button
            type="button"
            onClick={() => {
              soundEngine.playPaperRustle();
              onOpenCase(activeCase.id);
            }}
            className="btn-3d btn-3d-amber sheen-sweep w-full h-[54px] rounded-[18px] text-[15px] font-black flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>{hasStartedCase ? 'ادامه بازجویی' : 'شروع پرونده'}</span>
            <ChevronLeftIcon size={20} />
          </button>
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
          className="game-card min-h-[100px] rounded-[20px] p-3.5 flex flex-col justify-between gap-2 text-right cursor-pointer hover:border-[#14B8A6]/60 transition-colors"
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
              : 'hover:border-[#35496E]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-black text-[#F8FAFC] leading-snug">گردونه شانس</div>
              <div className="text-[10.5px] font-bold text-[#94A3B8] mt-0.5 leading-snug">
                شانس‌ت رو امتحان کن
              </div>
            </div>
            <motion.div
              animate={wheelReady ? { rotate: [0, 14, -10, 0] } : undefined}
              transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
              className="shrink-0"
            >
              <LuckyWheelEmblemIcon size={38} />
            </motion.div>
          </div>

          {wheelReady ? (
            <motion.span
              animate={{ y: [0, -2, 0] }}
              transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
              className="inline-flex items-center gap-1 self-start px-3 py-1 rounded-full bg-[#14B8A6] text-[#0B101B] text-[10px] font-black leading-none shadow-[0_2px_0_#0F766E]"
            >
              آماده چرخش!
            </motion.span>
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
    </div>
  );
};
