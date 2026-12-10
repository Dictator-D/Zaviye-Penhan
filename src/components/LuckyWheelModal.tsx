import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  LUCKY_WHEEL_INSTANT_SPIN_COST,
  LUCKY_WHEEL_SLICES,
  SLICE_ARC_DEG,
  computeTargetWheelRotation,
  getLuckyWheelRemainingMs,
  isLuckyWheelReady,
  pickWeightedWheelSlice,
  type WheelSlice,
} from '../logic/luckyWheel';
import { formatCountdown, toPersianDigits } from '../logic/gameRules';
import type { PlayerState } from '../types/game';
import {
  ClapperboardIcon,
  CloseIcon,
  GoldMedallionCoinIcon,
  WheelTicketIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

export type WheelSpinMode = 'free' | 'ticket' | 'coins' | 'video_bonus';

/** 1.3.2: the spin may be decided by the server (sliceIndex = server-picked prize). */
export type WheelSpinStartResult = boolean | { allowed: boolean; sliceIndex?: number };

interface LuckyWheelModalProps {
  state: PlayerState;
  adLoading: boolean;
  /** External trigger counter incremented when a rewarded video bonus spin completes */
  videoSpinTriggerKey: number;
  onSpinStart: (mode: WheelSpinMode) => WheelSpinStartResult | Promise<WheelSpinStartResult>;
  onSpinComplete: (slice: WheelSlice, mode: WheelSpinMode) => void;
  onRequestVideoBonusSpin: () => void;
  onClose: () => void;
}

const WHEEL_SIZE = 290;
const CX = WHEEL_SIZE / 2;
const CY = WHEEL_SIZE / 2;
const OUTER_RIM_R = 143;
const SLICE_R = 128;
const RIM_LIGHT_R = 135.5;
const SPIN_DURATION_MS = 4800;

function polarToCartesian(cx: number, cy: number, r: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeSlicePath(index: number): string {
  const startDeg = index * SLICE_ARC_DEG;
  const endDeg = (index + 1) * SLICE_ARC_DEG;
  const start = polarToCartesian(CX, CY, SLICE_R, startDeg);
  const end = polarToCartesian(CX, CY, SLICE_R, endDeg);
  return `M ${CX} ${CY} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${SLICE_R} ${SLICE_R} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

export const LuckyWheelModal: React.FC<LuckyWheelModalProps> = ({
  state,
  adLoading,
  videoSpinTriggerKey,
  onSpinStart,
  onSpinComplete,
  onRequestVideoBonusSpin,
  onClose,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [rotationDeg, setRotationDeg] = useState(0);
  const [isSpinning, setIsSpinning] = useState(false);
  const [clapperTilt, setClapperTilt] = useState(0);
  const [lightStep, setLightStep] = useState(0);

  const rotationRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const clapperTimeoutRef = useRef<number | null>(null);
  const prevVideoTriggerRef = useRef(videoSpinTriggerKey);
  const spinPendingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Chasing warm-amber rim lights (faster while spinning, gentle shimmer idle)
  useEffect(() => {
    const interval = window.setInterval(
      () => setLightStep((s) => (s + 1) % 12),
      isSpinning ? 95 : 420
    );
    return () => clearInterval(interval);
  }, [isSpinning]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      if (clapperTimeoutRef.current != null) clearTimeout(clapperTimeoutRef.current);
    };
  }, []);

  const readyForFreeSpin = isLuckyWheelReady(state.luckyWheelNextSpinAt, nowMs);
  const remainingMs = getLuckyWheelRemainingMs(state.luckyWheelNextSpinAt, nowMs);
  const countdownText = formatCountdown(remainingMs);
  const hasBonusTicket = state.bonusWheelTickets > 0;
  const canAffordCoinSpin = state.coins >= LUCKY_WHEEL_INSTANT_SPIN_COST;
  const videoSpinAvailableThisWindow =
    !readyForFreeSpin &&
    state.luckyWheelNextSpinAt > 0 &&
    state.luckyWheelAdUsedForWindowAt !== state.luckyWheelNextSpinAt;

  const startWheelSpin = async (mode: WheelSpinMode) => {
    if (isSpinning || spinPendingRef.current) return;
    spinPendingRef.current = true;
    let started: WheelSpinStartResult = false;
    try {
      started = await Promise.resolve(onSpinStart(mode));
    } catch {
      started = false;
    } finally {
      spinPendingRef.current = false;
    }
    const allowed = typeof started === 'boolean' ? started : started.allowed;
    if (!allowed || !mountedRef.current) return;
    const serverIndex = typeof started === 'object' ? started.sliceIndex : undefined;

    // 1. Choose winning slice FIRST so angle-to-prize sync is 100% exact
    //    (1.3.2: the server-picked prize when signed in and online, else the local weighted pick)
    const winningSlice =
      typeof serverIndex === 'number' && LUCKY_WHEEL_SLICES[serverIndex]
        ? LUCKY_WHEEL_SLICES[serverIndex]
        : pickWeightedWheelSlice();
    const extraSpins = 5 + Math.floor(Math.random() * 3); // 5, 6, or 7 full spins
    const startDeg = rotationRef.current;
    const targetDeg = computeTargetWheelRotation(startDeg, winningSlice.index, extraSpins);
    const totalDelta = targetDeg - startDeg;

    setIsSpinning(true);
    let lastDividerBucket = Math.floor(startDeg / SLICE_ARC_DEG);
    const startedAt = performance.now();

    const step = (now: number) => {
      const elapsed = now - startedAt;
      const t = Math.min(1, elapsed / SPIN_DURATION_MS);
      // Smooth realistic cubic deceleration (easeOutCubic)
      const eased = 1 - Math.pow(1 - t, 3);
      const currentDeg = startDeg + totalDelta * eased;

      rotationRef.current = currentDeg;
      setRotationDeg(currentDeg);

      // Physical clapper flick + crisp tick sound on every 30-degree slice divider pass
      const currentBucket = Math.floor(currentDeg / SLICE_ARC_DEG);
      if (currentBucket !== lastDividerBucket) {
        lastDividerBucket = currentBucket;
        const speedRatio = Math.max(0, 1 - t);
        soundEngine.playWheelTick(speedRatio);
        setClapperTilt(-24 - Math.round(speedRatio * 10));
        if (clapperTimeoutRef.current != null) clearTimeout(clapperTimeoutRef.current);
        clapperTimeoutRef.current = window.setTimeout(() => {
          setClapperTilt(0);
        }, 72);
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rotationRef.current = targetDeg;
        setRotationDeg(targetDeg);
        setClapperTilt(0);
        setIsSpinning(false);
        // Short natural pause on landing before opening Celebration / Pooch modal
        window.setTimeout(() => {
          onSpinComplete(winningSlice, mode);
        }, 280);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  };

  // Trigger an automatic bonus spin when rewarded video finishes completely
  useEffect(() => {
    if (videoSpinTriggerKey !== prevVideoTriggerRef.current) {
      prevVideoTriggerRef.current = videoSpinTriggerKey;
      startWheelSpin('video_bonus');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoSpinTriggerKey]);

  const handlePrimarySpinTap = () => {
    if (isSpinning || spinPendingRef.current) return;
    if (readyForFreeSpin) {
      startWheelSpin('free');
    } else if (hasBonusTicket) {
      startWheelSpin('ticket');
    } else if (canAffordCoinSpin) {
      startWheelSpin('coins');
    } else {
      soundEngine.playWrongBuzz();
    }
  };

  const renderSliceMiniIcon = (slice: WheelSlice) => {
    if (slice.kind === 'empty') {
      // Subtle crossed-out circle mark for پوچ
      return (
        <g transform="translate(0, -104)">
          <circle cx="0" cy="0" r="8" fill="#151D2E" stroke="#64748B" strokeWidth="1.6" />
          <path d="M-4 -4L4 4M4 -4L-4 4" stroke="#94A3B8" strokeWidth="1.7" strokeLinecap="round" />
        </g>
      );
    }
    if (slice.kind === 'hearts') {
      // Mini Focus Bulb icon
      return (
        <g transform="translate(0, -104)">
          <circle cx="0" cy="-1" r="6.5" fill="#FFFBEB" stroke="#0B101B" strokeWidth="1.2" />
          <rect x="-3" y="4.5" width="6" height="3" rx="1" fill="#0B101B" />
        </g>
      );
    }
    if (slice.kind === 'clue') {
      // Mini Magnifier Clue icon
      return (
        <g transform="translate(0, -104)">
          <circle cx="-1.5" cy="-1.5" r="5.5" fill="#FEF3C7" stroke="#0B101B" strokeWidth="1.5" />
          <path d="M2.5 2.5L6.5 6.5" stroke="#FEF3C7" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      );
    }
    if (slice.kind === 'jackpot') {
      // Mini Crown-Star Jackpot Gem
      return (
        <g transform="translate(0, -104)">
          <path
            d="M0 -8.5L2.4 -2.5L8.5 -2L3.8 2L5.3 8L0 4.7L-5.3 8L-3.8 2L-8.5 -2L-2.4 -2.5L0 -8.5Z"
            fill="#FDE68A"
            stroke="#92400E"
            strokeWidth="1"
          />
        </g>
      );
    }
    // Mini Gold Medallion Coin
    return (
      <g transform="translate(0, -104)">
        <circle cx="0" cy="0" r="7" fill="#FBBF24" stroke="#92400E" strokeWidth="1.3" />
        <circle cx="0" cy="0" r="3.6" fill="#FEF3C7" fillOpacity="0.45" />
      </g>
    );
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/86 backdrop-blur-[3px] p-3.5 overflow-y-auto">
      <motion.div
        initial={{ scale: 0.9, opacity: 0, y: 18 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.92, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        role="dialog"
        aria-modal="true"
        aria-label="گردونه شانس کارآگاهی"
        className="game-card w-full max-w-[368px] rounded-[26px] p-4 space-y-3.5 border-[#F59E0B]/55"
      >
        {/* Top Modal Bar */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] font-black text-[#F8FAFC] leading-tight">
              گردونه شانس کارآگاهی
            </h2>
            <p className="text-[11px] font-bold text-[#94A3B8] mt-0.5 tabular-nums">
              {readyForFreeSpin
                ? 'چرخش رایگان ۶ ساعته آماده است!'
                : `چرخش رایگان بعدی: ${countdownText}`}
            </p>
          </div>
          <button
            type="button"
            disabled={isSpinning}
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن گردونه شانس"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer disabled:opacity-40"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Owned Tickets & Coins Mini Strip */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-3 py-1.5 flex items-center justify-between text-[11px] font-extrabold tabular-nums">
            <span className="text-[#94A3B8]">بلیت اضافه</span>
            <span className="flex items-center gap-1 text-[#FBBF24]">
              <WheelTicketIcon size={18} />
              {toPersianDigits(state.bonusWheelTickets)}
            </span>
          </div>
          <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-3 py-1.5 flex items-center justify-between text-[11px] font-extrabold tabular-nums">
            <span className="text-[#94A3B8]">موجودی سکه</span>
            <span className="flex items-center gap-1 text-[#FBBF24]">
              <GoldMedallionCoinIcon size={17} animated={false} />
              {toPersianDigits(state.coins)}
            </span>
          </div>
        </div>

        {/* 290px CENTERED 12-SLICE WHEEL STAGE */}
        <div
          dir="ltr"
          className="relative mx-auto flex items-center justify-center pt-2 pb-1"
          style={{ width: `${WHEEL_SIZE}px`, height: `${WHEEL_SIZE + 14}px` }}
        >
          {/* 12-O'CLOCK PHYSICAL FLICKING METALLIC AMBER CLAPPER POINTER */}
          <div
            aria-hidden="true"
            style={{
              transform: `translateX(-50%) rotate(${clapperTilt}deg)`,
              transformOrigin: '50% 6px',
              transition: 'transform 65ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="absolute top-0 left-1/2 z-30 pointer-events-none drop-shadow-[0_5px_8px_rgba(3,6,14,0.85)]"
          >
            <svg width="36" height="40" viewBox="0 0 36 40" fill="none">
              <circle cx="18" cy="8" r="7" fill="#B45309" stroke="#FEF3C7" strokeWidth="2" />
              <path
                d="M18 38L8 12C8 9.2 12.5 7 18 7C23.5 7 28 9.2 28 12L18 38Z"
                fill="#F59E0B"
                stroke="#FEF3C7"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <circle cx="18" cy="12" r="3" fill="#0B101B" />
            </svg>
          </div>

          {/* Outer Static Beveled Gold Rim + 12 Chasing Rim Lights */}
          <svg
            width={WHEEL_SIZE}
            height={WHEEL_SIZE}
            viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
            className="relative z-10 drop-shadow-[0_14px_28px_rgba(3,6,14,0.8)]"
          >
            <defs>
              <linearGradient id="wheelOuterGold" x1="20" y1="12" x2="270" y2="278" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FDE68A" />
                <stop offset="42%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#92400E" />
              </linearGradient>
            </defs>

            {/* Chunky Beveled Metallic Gold Outer Rim */}
            <circle cx={CX} cy={CY} r={OUTER_RIM_R} fill="#78350F" />
            <circle cx={CX} cy={CY} r={OUTER_RIM_R - 2} fill="url(#wheelOuterGold)" />
            <circle cx={CX} cy={CY} r={SLICE_R + 3} fill="#0B101B" />

            {/* 12 Chasing Warm-Amber Rim Lights */}
            {Array.from({ length: 12 }).map((_, i) => {
              const pos = polarToCartesian(CX, CY, RIM_LIGHT_R, i * 30);
              const lit = isSpinning ? i % 3 === lightStep % 3 : i % 2 === lightStep % 2;
              return (
                <circle
                  key={i}
                  cx={pos.x}
                  cy={pos.y}
                  r={lit ? 4.3 : 3.2}
                  fill={lit ? '#FEF3C7' : '#78350F'}
                  stroke={lit ? '#F59E0B' : '#451A03'}
                  strokeWidth="1.2"
                />
              );
            })}

            {/* Rotating 12-Slice Wheel Disc */}
            <g transform={`rotate(${rotationDeg.toFixed(3)} ${CX} ${CY})`}>
              {LUCKY_WHEEL_SLICES.map((slice) => {
                const midAngle = slice.index * SLICE_ARC_DEG + SLICE_ARC_DEG / 2;
                return (
                  <g key={slice.id}>
                    <path
                      d={describeSlicePath(slice.index)}
                      fill={slice.bgColor}
                      stroke="#263450"
                      strokeWidth="1.35"
                    />
                    {/* Radially Aligned Mini Icon + Crisp Short Persian Label */}
                    <g transform={`translate(${CX} ${CY}) rotate(${midAngle})`}>
                      {renderSliceMiniIcon(slice)}
                      <text
                        x="0"
                        y={slice.subLabel ? '-78' : '-74'}
                        textAnchor="middle"
                        fill={slice.textColor}
                        fontSize={slice.kind === 'jackpot' ? '11.5' : '12'}
                        fontWeight="900"
                        fontFamily="Vazirmatn, sans-serif"
                      >
                        {slice.shortValue}
                      </text>
                      {slice.subLabel && (
                        <text
                          x="0"
                          y="-64"
                          textAnchor="middle"
                          fill={slice.accentColor}
                          fontSize="9.5"
                          fontWeight="800"
                          fontFamily="Vazirmatn, sans-serif"
                        >
                          {slice.subLabel}
                        </text>
                      )}
                    </g>
                  </g>
                );
              })}

              {/* 12 Metallic Rim Divider Pegs */}
              {Array.from({ length: 12 }).map((_, i) => {
                const peg = polarToCartesian(CX, CY, SLICE_R - 2, i * 30);
                return (
                  <circle
                    key={`peg-${i}`}
                    cx={peg.x}
                    cy={peg.y}
                    r="2.6"
                    fill="#FEF3C7"
                    stroke="#78350F"
                    strokeWidth="1"
                  />
                );
              })}
            </g>
          </svg>

          {/* Center 64px Circular Chunky 3D Amber Spin Button */}
          <button
            type="button"
            dir="rtl"
            disabled={isSpinning || (!readyForFreeSpin && !hasBonusTicket && !canAffordCoinSpin)}
            onClick={handlePrimarySpinTap}
            aria-label="بچرخون"
            className="btn-3d btn-3d-amber absolute z-20 w-[64px] h-[64px] rounded-full border-[3px] border-[#FEF3C7] text-[12px] font-black flex items-center justify-center cursor-pointer disabled:opacity-55"
          >
            {isSpinning ? '...' : 'بچرخون'}
          </button>
        </div>

        {/* Bottom Spin Controls */}
        <div className="space-y-2 pt-1">
          {readyForFreeSpin ? (
            <button
              type="button"
              disabled={isSpinning}
              onClick={() => startWheelSpin('free')}
              className="btn-3d btn-3d-amber sheen-sweep w-full h-[54px] rounded-[18px] text-[15px] font-black cursor-pointer disabled:opacity-55"
            >
              {isSpinning ? 'گردونه در حال چرخش...' : 'بچرخون! (رایگان)'}
            </button>
          ) : (
            <>
              {/* Live 6-Hour Cooldown Bar */}
              <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] px-3.5 py-2 flex items-center justify-between text-xs">
                <span className="font-bold text-[#94A3B8]">تا چرخش رایگان بعدی</span>
                <span className="font-black text-[#FBBF24] tabular-nums">{countdownText}</span>
              </div>

              {/* Priority 1: Bonus Wheel Ticket if available */}
              {hasBonusTicket ? (
                <button
                  type="button"
                  disabled={isSpinning}
                  onClick={() => startWheelSpin('ticket')}
                  className="btn-3d btn-3d-mint sheen-sweep w-full h-[54px] rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
                >
                  <WheelTicketIcon size={22} />
                  <span>
                    استفاده از بلیت گردونه ({toPersianDigits(state.bonusWheelTickets)})
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSpinning || !canAffordCoinSpin}
                  onClick={() => startWheelSpin('coins')}
                  className="btn-3d btn-3d-amber w-full h-[54px] rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 tabular-nums"
                >
                  <GoldMedallionCoinIcon size={20} animated={false} />
                  <span>چرخش فوری • ۱۵۰ سکه</span>
                </button>
              )}

              {/* Optional Rewarded Video Extra Spin (Once per 6-hour cooldown window) */}
              {videoSpinAvailableThisWindow && (
                <button
                  type="button"
                  disabled={isSpinning || adLoading}
                  onClick={() => {
                    soundEngine.playClick();
                    onRequestVideoBonusSpin();
                  }}
                  className="btn-3d btn-3d-navy w-full h-[44px] rounded-[14px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
                >
                  <ClapperboardIcon size={20} />
                  <span>
                    {adLoading
                      ? 'در حال آماده‌سازی تبلیغ...'
                      : '۱ چرخش اضافه با ویدیوی جایزه‌دار'}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
