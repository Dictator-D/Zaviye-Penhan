import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getDetectiveRank, toPersianDigits } from '../logic/gameRules';
import type { PlayerState } from '../types/game';
import {
  DetectiveAvatarIcon,
  FocusBulbIcon,
  GoldMedallionCoinIcon,
  PlusIcon,
  SettingsGearIcon,
} from './icons/DetectiveIcons';
import { RollingNumber } from './RollingNumber';
import { soundEngine } from '../audio/soundEngine';

/* ==================== FOCUS BULB CAPSULE (WITH FLICKER + SPARKS) ==================== */

const SPARK_PARTICLES = [
  { id: 0, dx: -12, dy: 14, color: '#FBBF24' },
  { id: 1, dx: 11, dy: 16, color: '#F59E0B' },
  { id: 2, dx: -6, dy: 20, color: '#F43F5E' },
  { id: 3, dx: 7, dy: 22, color: '#FDE68A' },
  { id: 4, dx: 0, dy: 18, color: '#FB7185' },
];

interface FocusBulbCapsuleProps {
  hearts: number;
  maxHearts?: number;
  size?: 'sm' | 'md';
  className?: string;
}

export const FocusBulbCapsule: React.FC<FocusBulbCapsuleProps> = ({
  hearts,
  maxHearts = 5,
  size = 'md',
  className = '',
}) => {
  const prevHeartsRef = useRef(hearts);
  const [crackingIdx, setCrackingIdx] = useState<number | null>(null);

  useEffect(() => {
    if (hearts < prevHeartsRef.current) {
      setCrackingIdx(hearts);
      const timer = window.setTimeout(() => setCrackingIdx(null), 820);
      prevHeartsRef.current = hearts;
      return () => clearTimeout(timer);
    }
    prevHeartsRef.current = hearts;
  }, [hearts]);

  const iconSize = size === 'sm' ? 20 : 24;

  return (
    <div
      className={`inline-flex items-center gap-1 rounded-full bg-[#0F1624] border border-[#263450] px-2.5 py-1 shadow-inner ${className}`}
      aria-label={`لامپ‌های تمرکز: ${toPersianDigits(hearts)} از ${toPersianDigits(maxHearts)}`}
    >
      {Array.from({ length: maxHearts }).map((_, idx) => {
        const isActive = idx < hearts;
        const isCracking = crackingIdx === idx;

        return (
          <div
            key={idx}
            className="relative flex items-center justify-center"
            style={{ width: iconSize, height: iconSize }}
          >
            <motion.div
              animate={
                isCracking
                  ? {
                      opacity: [1, 0.2, 1, 0.35, 0.9],
                      scale: [1, 1.18, 0.9, 1.08, 0.95],
                      rotate: [0, -8, 9, -5, 0],
                    }
                  : isActive
                  ? { scale: 1, opacity: 1 }
                  : { scale: 0.92, opacity: 0.72 }
              }
              transition={
                isCracking
                  ? { duration: 0.55 }
                  : { type: 'spring', stiffness: 360, damping: 22 }
              }
            >
              <FocusBulbIcon size={iconSize} active={isActive} cracking={isCracking} />
            </motion.div>

            {/* Falling warm amber/coral sparks when bulb cracks */}
            <AnimatePresence>
              {isCracking && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
                  {SPARK_PARTICLES.map((sp) => (
                    <motion.span
                      key={sp.id}
                      initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                      animate={{ x: sp.dx, y: sp.dy, opacity: 0, scale: 0.25 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.62, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: sp.color }}
                    />
                  ))}
                </div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
};

/* ==================== PERSISTENT TOP HUD (HEIGHT: 64px, PADDING: 0 16px) ==================== */

interface TopHudProps {
  state: PlayerState;
  coinImpactKey?: number;
  onOpenProfileModal: () => void;
  onGoToShop: () => void;
  onTapFocusPill?: () => void;
  /** optional notification bell, overlaid on the avatar corner (takes no layout space) */
  inboxSlot?: React.ReactNode;
  /** optional Settings gear chip, overlaid on the avatar's other corner (takes no layout space) */
  onOpenSettings?: () => void;
}

export const TopHud: React.FC<TopHudProps> = ({
  state,
  coinImpactKey = 0,
  onOpenProfileModal,
  onGoToShop,
  onTapFocusPill,
  inboxSlot,
  onOpenSettings,
}) => {
  const rank = getDetectiveRank(state.xp);
  const ringRadius = 21;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (rank.progressPercent / 100) * ringCircumference;

  return (
    <header className="relative shrink-0 h-[64px] px-4 flex items-center justify-between gap-2 border-b border-[#263450]/45 bg-[#0B101B]/85 backdrop-blur-md z-20">
      {/* Right Side: Clickable Detective Profile Pill with Mint-Teal circular XP ring */}
      <motion.button
        type="button"
        whileTap={{ scale: 0.96 }}
        onClick={() => {
          soundEngine.playClick();
          onOpenProfileModal();
        }}
        aria-label="پروفایل کارآگاه و تنظیمات"
        className="flex items-center gap-2.5 min-w-0 max-w-[54%] py-1 pl-2.5 pr-1 rounded-full hover:bg-[#151D2E] transition-colors cursor-pointer text-right"
      >
        <div className="relative w-[46px] h-[46px] flex items-center justify-center shrink-0">
          <svg
            className="absolute inset-0 w-[46px] h-[46px] -rotate-90"
            viewBox="0 0 46 46"
            aria-hidden="true"
          >
            <circle cx="23" cy="23" r={ringRadius} stroke="#1D273D" strokeWidth="3" fill="none" />
            <circle
              cx="23"
              cy="23"
              r={ringRadius}
              stroke="#14B8A6"
              strokeWidth="3"
              fill="none"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
            />
          </svg>
          <div className="w-[38px] h-[38px] rounded-full overflow-hidden flex items-center justify-center bg-[#151D2E]">
            <DetectiveAvatarIcon size={38} />
          </div>
        </div>

        <div className="min-w-0">
          <div className="text-[12px] font-black text-[#F8FAFC] truncate leading-tight flex items-center gap-1">
            <span>سطح {toPersianDigits(rank.level)}</span>
            <span className="text-[#475569] font-normal" aria-hidden="true">|</span>
            <span>{rank.rankName}</span>
          </div>
          <div
            data-testid="hud-xp-ratio"
            className="text-[10px] font-bold text-[#94A3B8] tabular-nums truncate mt-0.5"
          >
            {toPersianDigits(rank.currentXp)} / {toPersianDigits(rank.nextThreshold)} امتیاز
          </div>
        </div>
      </motion.button>

      {/* Left Side: Focus Pill + Coin Pill separated by 8px gap */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Focus Pill (height 36px, radius 18px) */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.95 }}
          onClick={() => {
            soundEngine.playClick();
            if (onTapFocusPill) {
              onTapFocusPill();
            } else {
              onOpenProfileModal();
            }
          }}
          aria-label={`لامپ‌های تمرکز: ${toPersianDigits(state.hearts)} از ${toPersianDigits(state.maxHearts)}`}
          className="h-[36px] px-3 rounded-[18px] bg-[#151D2E] border border-[#263450] flex items-center gap-1.5 shadow-[0_3px_10px_rgba(4,7,15,0.45)] cursor-pointer whitespace-nowrap"
        >
          <FocusBulbIcon size={19} active={state.hearts > 0} />
          <span className="text-xs font-black text-[#F8FAFC] tabular-nums leading-none">
            {toPersianDigits(state.hearts)}/{toPersianDigits(state.maxHearts)}
          </span>
        </motion.button>

        {/* Coin Pill (height 36px, radius 18px, subtle gold tint + 22px Amber '+' button) */}
        <motion.button
          key={`coin-pill-${coinImpactKey}`}
          type="button"
          data-coin-target="true"
          initial={coinImpactKey > 0 ? { scale: 1.18 } : false}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 460, damping: 18 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => {
            soundEngine.playClick();
            onGoToShop();
          }}
          aria-label={`موجودی سکه: ${toPersianDigits(state.coins)} سکه — رفتن به فروشگاه`}
          className="h-[36px] pr-3 pl-1.5 rounded-[18px] bg-[#1E1C1A] border border-[#F59E0B]/45 flex items-center gap-1.5 shadow-[0_3px_10px_rgba(4,7,15,0.45)] cursor-pointer whitespace-nowrap"
        >
          <GoldMedallionCoinIcon size={21} />
          <RollingNumber
            value={state.coins}
            className="text-xs font-black text-[#FBBF24] leading-none"
          />
          <span className="w-[22px] h-[22px] rounded-full bg-[#F59E0B] text-[#0B101B] flex items-center justify-center shadow-[0_2px_0_#B45309] shrink-0">
            <PlusIcon size={12} />
          </span>
        </motion.button>
      </div>

      {/* Notification bell: a small chip on the avatar's corner, so the HUD layout keeps its exact widths */}
      {inboxSlot && <div className="absolute top-[33px] right-[44px] z-10">{inboxSlot}</div>}

      {/* Settings gear: same chip language as the bell, on the avatar's top corner (no layout change) */}
      {onOpenSettings && (
        <div className="absolute top-[5px] right-[45px] z-[11]">
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              soundEngine.playClick();
              onOpenSettings();
            }}
            data-testid="hud-settings-gear"
            aria-label="تنظیمات"
            className="relative w-[24px] h-[24px] rounded-full bg-[#151D2E] border-2 border-[#0B101B] flex items-center justify-center text-[#94A3B8] shadow-[0_2px_6px_rgba(4,7,15,0.55)] cursor-pointer"
          >
            {/* touch target grows up/sideways only, so it never steals taps from the bell below */}
            <span className="absolute -top-[5px] -left-2 -right-2 -bottom-px rounded-full" aria-hidden="true" />
            <SettingsGearIcon size={14} />
          </motion.button>
        </div>
      )}
    </header>
  );
};
