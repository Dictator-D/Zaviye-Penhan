import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { toPersianDigits } from '../logic/gameRules';
import { RollingNumber } from './RollingNumber';
import {
  ClueVoucherIcon,
  FocusBulbIcon,
  GiftBoxIcon,
  GoldMedallionCoinIcon,
  ShruggingMagnifierIcon,
  TreasureChestIcon,
  WheelTicketIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

export type CelebrationRewardType =
  | 'coins'
  | 'focus'
  | 'clue_voucher'
  | 'wheel_ticket'
  | 'pro_pack'
  | 'pooch';

export interface CelebrationModalConfig {
  mode: 'reward' | 'purchase' | 'pooch';
  rewardType: CelebrationRewardType;
  amount: number;
  unitLabel: string;
  secondaryLabel?: string;
  sourceLabel?: string; // e.g. 'از صندوق روزانه' or 'از گردونه شانس'
  customTitle?: string;
  customBadge?: string;
  boxKind?: 'gift' | 'chest';
  flyCoinsOnClaim?: boolean;
}

interface CelebrationModalProps {
  config: CelebrationModalConfig;
  onClaimAndClose: () => void;
}

// Left & right lower-edge firework fountain bursts (فشفشه) + central celebration ribbons
const LEFT_FOUNTAIN = [
  { id: 'l1', dx: 68, dy: -210, c: '#F59E0B', w: 9, h: 5, r: 50, delay: 0.02 },
  { id: 'l2', dx: 108, dy: -260, c: '#14B8A6', w: 8, h: 8, r: -45, delay: 0.05 },
  { id: 'l3', dx: 42, dy: -280, c: '#F43F5E', w: 10, h: 5, r: 72, delay: 0.08 },
  { id: 'l4', dx: 132, dy: -195, c: '#FBBF24', w: 7, h: 7, r: -60, delay: 0.1 },
  { id: 'l5', dx: 82, dy: -310, c: '#2DD4BF', w: 9, h: 5, r: 35, delay: 0.14 },
  { id: 'l6', dx: 54, dy: -170, c: '#F8FAFC', w: 6, h: 6, r: 90, delay: 0.06 },
];

const RIGHT_FOUNTAIN = [
  { id: 'r1', dx: -68, dy: -210, c: '#14B8A6', w: 9, h: 5, r: -50, delay: 0.02 },
  { id: 'r2', dx: -108, dy: -260, c: '#F59E0B', w: 8, h: 8, r: 45, delay: 0.05 },
  { id: 'r3', dx: -42, dy: -280, c: '#FBBF24', w: 10, h: 5, r: -72, delay: 0.08 },
  { id: 'r4', dx: -132, dy: -195, c: '#F43F5E', w: 7, h: 7, r: 60, delay: 0.1 },
  { id: 'r5', dx: -82, dy: -310, c: '#F59E0B', w: 9, h: 5, r: -35, delay: 0.14 },
  { id: 'r6', dx: -54, dy: -170, c: '#F8FAFC', w: 6, h: 6, r: -90, delay: 0.06 },
];

const CENTER_FIREWORK_SPARKS = [
  { id: 'c1', x: -110, y: -90, c: '#FBBF24', w: 10, h: 5, r: 35 },
  { id: 'c2', x: -62, y: -125, c: '#14B8A6', w: 8, h: 8, r: -42 },
  { id: 'c3', x: 0, y: -138, c: '#F43F5E', w: 10, h: 5, r: 15 },
  { id: 'c4', x: 65, y: -124, c: '#F59E0B', w: 8, h: 8, r: 58 },
  { id: 'c5', x: 112, y: -88, c: '#2DD4BF', w: 10, h: 5, r: -32 },
  { id: 'c6', x: -124, y: -18, c: '#F43F5E', w: 8, h: 6, r: 85 },
  { id: 'c7', x: 126, y: -16, c: '#FBBF24', w: 8, h: 6, r: -85 },
  { id: 'c8', x: -85, y: 45, c: '#14B8A6', w: 9, h: 5, r: 44 },
  { id: 'c9', x: 88, y: 46, c: '#F59E0B', w: 9, h: 5, r: -44 },
  { id: 'c10', x: -38, y: -74, c: '#FFFBEB', w: 6, h: 6, r: 110 },
  { id: 'c11', x: 40, y: -72, c: '#FFFBEB', w: 6, h: 6, r: -110 },
];

export const CelebrationModal: React.FC<CelebrationModalProps> = ({
  config,
  onClaimAndClose,
}) => {
  // Dramatic 0.35s anticipation wobble phase before gift/treasure pops open!
  const [revealed, setRevealed] = useState(config.mode === 'pooch');

  useEffect(() => {
    if (config.mode === 'pooch') {
      soundEngine.playComedicPoof();
      return;
    }

    const timer = window.setTimeout(() => {
      setRevealed(true);
      soundEngine.playCelebrationFanfare();
    }, 350);

    return () => clearTimeout(timer);
  }, [config.mode]);

  // ==================== PLAYFUL "پوچ" MODAL (LUCKY WHEEL ONLY) ====================
  if (config.mode === 'pooch') {
    return (
      <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-5">
        <motion.div
          initial={{ scale: 0.88, opacity: 0, y: 18 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.92, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 26 }}
          role="dialog"
          aria-modal="true"
          aria-label="این دفعه پوچ درومد!"
          className="game-card w-full max-w-[342px] rounded-[26px] p-5 text-center space-y-4 border-[#334155]"
        >
          <motion.div
            animate={{ rotate: [-4, 4, -3, 0] }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
            className="flex justify-center pt-1"
          >
            <ShruggingMagnifierIcon size={88} />
          </motion.div>

          <div className="space-y-2">
            <h2 className="text-[21px] font-black text-[#F8FAFC]">این دفعه پوچ درومد!</h2>
            <p className="text-[13px] leading-7 text-[#94A3B8]">
              اشکالی نداره کارآگاه، ۶ ساعت دیگه یا با بلیت اضافه دوباره شانس‌ت رو امتحان کن!
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClaimAndClose();
            }}
            className="btn-3d btn-3d-navy w-full h-[52px] rounded-[18px] text-sm font-black cursor-pointer"
          >
            باشه، دفعه بعد!
          </button>
        </motion.div>
      </div>
    );
  }

  // ==================== SURPRISE CELEBRATION, THANK-YOU & FIREWORKS MODAL ====================
  const isPurchase = config.mode === 'purchase';

  const renderRewardVisual = () => {
    switch (config.rewardType) {
      case 'focus':
        return <FocusBulbIcon size={64} active />;
      case 'clue_voucher':
        return <ClueVoucherIcon size={64} />;
      case 'wheel_ticket':
        return <WheelTicketIcon size={64} />;
      case 'pro_pack':
        return (
          <div className="flex items-center justify-center gap-2">
            <ClueVoucherIcon size={50} />
            <FocusBulbIcon size={52} active />
          </div>
        );
      default:
        return <GoldMedallionCoinIcon size={66} animated />;
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/86 backdrop-blur-[4px] p-4 overflow-hidden">
      {/* Phase 1 (0.00s - 0.35s): Wobbling Gift / Treasure Box Anticipation */}
      {!revealed ? (
        <motion.div
          key="anticipation-box"
          initial={{ scale: 0.65, opacity: 0 }}
          animate={{
            scale: [0.88, 1.12, 0.96, 1.18],
            rotate: [0, -10, 10, -8, 8, 0],
            opacity: 1,
          }}
          transition={{ duration: 0.35, ease: 'easeInOut' }}
          className="flex flex-col items-center justify-center"
          aria-label="در حال باز کردن جایزه"
        >
          {config.boxKind === 'chest' ? (
            <TreasureChestIcon size={116} open={false} />
          ) : (
            <GiftBoxIcon size={116} />
          )}
        </motion.div>
      ) : (
        <>
          {/* Tactile Pop Flash */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.65, scale: 0.5 }}
            animate={{ opacity: 0, scale: 2.2 }}
            transition={{ duration: 0.42, ease: 'easeOut' }}
            className="pointer-events-none absolute w-48 h-48 rounded-full bg-[#FEF3C7]/35"
          />

          {/* Lower-Left Matte Firework Fountain (فشفشه چپ) */}
          <div
            className="pointer-events-none absolute bottom-10 left-8"
            aria-hidden="true"
          >
            {LEFT_FOUNTAIN.map((p) => (
              <motion.span
                key={p.id}
                initial={{ x: 0, y: 0, opacity: 1, scale: 0.5, rotate: 0 }}
                animate={{
                  x: [0, p.dx * 0.65, p.dx],
                  y: [0, p.dy, p.dy + 65],
                  opacity: [1, 1, 0],
                  scale: [0.5, 1.2, 0.8],
                  rotate: p.r * 3,
                }}
                transition={{
                  duration: 1.25,
                  delay: p.delay,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="absolute rounded-[2px]"
                style={{ width: p.w, height: p.h, backgroundColor: p.c }}
              />
            ))}
          </div>

          {/* Lower-Right Matte Firework Fountain (فشفشه راست) */}
          <div
            className="pointer-events-none absolute bottom-10 right-8"
            aria-hidden="true"
          >
            {RIGHT_FOUNTAIN.map((p) => (
              <motion.span
                key={p.id}
                initial={{ x: 0, y: 0, opacity: 1, scale: 0.5, rotate: 0 }}
                animate={{
                  x: [0, p.dx * 0.65, p.dx],
                  y: [0, p.dy, p.dy + 65],
                  opacity: [1, 1, 0],
                  scale: [0.5, 1.2, 0.8],
                  rotate: p.r * 3,
                }}
                transition={{
                  duration: 1.25,
                  delay: p.delay,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="absolute rounded-[2px]"
                style={{ width: p.w, height: p.h, backgroundColor: p.c }}
              />
            ))}
          </div>

          {/* Central Radial Burst Behind Reward */}
          <div
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            aria-hidden="true"
          >
            {CENTER_FIREWORK_SPARKS.map((p) => (
              <motion.span
                key={p.id}
                initial={{ x: 0, y: -30, opacity: 1, rotate: 0, scale: 0.4 }}
                animate={{
                  x: p.x,
                  y: p.y - 25,
                  opacity: 0,
                  rotate: p.r * 3,
                  scale: 1.2,
                }}
                transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }}
                className="absolute rounded-[2px]"
                style={{ width: p.w, height: p.h, backgroundColor: p.c }}
              />
            ))}
          </div>

          {/* Celebration Dialog Card */}
          <motion.div
            key="revealed-celebration"
            initial={{ scale: 0.78, opacity: 0, y: 24 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 24 }}
            role="dialog"
            aria-modal="true"
            aria-label={
              config.customTitle ||
              (isPurchase ? 'ممنون از خریدت کارآگاه!' : 'سورپرایز! جایزه‌ت رو گرفتی!')
            }
            className={`game-card relative w-full max-w-[356px] rounded-[26px] p-5 text-center space-y-4 overflow-hidden ${
              isPurchase ? 'border-[#14B8A6]/60' : 'border-[#F59E0B]/60'
            }`}
          >
            {/* Top Badge */}
            <div className="flex justify-center relative z-10">
              <span
                className={`inline-flex items-center px-4 py-1.5 rounded-full text-xs font-black ${
                  isPurchase
                    ? 'bg-[#14B8A6] text-[#0B101B] shadow-[0_3px_0_#0F766E]'
                    : 'bg-[#F59E0B] text-[#0B101B] shadow-[0_3px_0_#B45309]'
                }`}
              >
                {config.customBadge || (isPurchase ? 'خرید موفق' : 'جایزه ویژه')}
              </span>
            </div>

            {/* Prize Emblem with Slowly Rotating Soft Warm-Gold Radial Sunburst Halo */}
            <div className="relative flex items-center justify-center py-2">
              <motion.svg
                animate={{ rotate: 360 }}
                transition={{ duration: 18, repeat: Infinity, ease: 'linear' }}
                width="146"
                height="146"
                viewBox="0 0 146 146"
                fill="none"
                aria-hidden="true"
                className="pointer-events-none absolute opacity-28"
              >
                {Array.from({ length: 12 }).map((_, i) => (
                  <path
                    key={i}
                    d="M73 73L65 6H81L73 73Z"
                    fill="#FBBF24"
                    transform={`rotate(${i * 30} 73 73)`}
                  />
                ))}
              </motion.svg>

              <motion.div
                initial={{ scale: 0.4, rotate: -14 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                className="relative z-10 w-[104px] h-[104px] rounded-full bg-[#1D273D] border-2 border-[#F59E0B]/60 shadow-[0_12px_28px_rgba(3,6,14,0.7)] flex items-center justify-center"
              >
                {renderRewardVisual()}
              </motion.div>
            </div>

            {/* Dynamic Hype & Appreciation Copy */}
            <div className="relative z-10 space-y-1.5">
              <h2 className="text-[20px] font-black text-[#F8FAFC] leading-snug break-words">
                {config.customTitle ||
                  (isPurchase ? 'ممنون از خریدت کارآگاه!' : 'سورپرایز! جایزه‌ت رو گرفتی!')}
              </h2>
              <p className="text-[13px] leading-6 text-[#94A3B8] break-words">
                {config.sourceLabel ||
                  (isPurchase
                    ? 'تجهیزات جدیدت همین الان آماده استفاده هستن.'
                    : 'پاداش ویژه به حساب کارآگاهی تو اضافه شد.')}
              </p>
            </div>

            {/* Rolling Reward Amount Box */}
            <div className="relative z-10 rounded-[18px] bg-[#1D273D] border border-[#263450] px-4 py-3 flex flex-col items-center justify-center gap-1">
              <div className="flex items-center justify-center gap-1.5 text-[24px] font-black text-[#FBBF24] tabular-nums">
                {config.amount > 0 ? (
                  <>
                    <RollingNumber value={config.amount} prefix="+" />
                    <span className="text-base font-black text-[#F8FAFC]">{config.unitLabel}</span>
                  </>
                ) : (
                  <span className="text-lg font-black text-[#2DD4BF]">{config.unitLabel}</span>
                )}
              </div>
              {config.secondaryLabel && (
                <div className="text-xs font-extrabold text-[#2DD4BF]">
                  {config.secondaryLabel}
                </div>
              )}
            </div>

            {/* Primary Claim Action Button */}
            <button
              type="button"
              onClick={() => {
                soundEngine.playCoinClink();
                onClaimAndClose();
              }}
              className="relative z-10 btn-3d btn-3d-amber sheen-sweep w-full h-[54px] rounded-[18px] text-[15px] font-black cursor-pointer"
            >
              دریافت و ادامه
            </button>
          </motion.div>
        </>
      )}
    </div>
  );
};
