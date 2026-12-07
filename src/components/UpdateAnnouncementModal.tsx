import React from 'react';
import { motion } from 'motion/react';
import { toPersianDigits } from '../logic/gameRules';
import {
  ArchiveCabinetHeaderIcon,
  ChevronLeftIcon,
  UnlockedDossierHeaderIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

export interface UpdateAnnouncementConfig {
  variant: 'completed' | 'midway';
  seasonOrStageName: string;
  addedCount: number;
  activeCaseLabel: string;
  isPreview?: boolean;
}

interface UpdateAnnouncementModalProps {
  config: UpdateAnnouncementConfig;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
}

const MATTE_CONFETTI = [
  { id: 1, x: -95, y: -70, r: 35, c: '#F59E0B', w: 9, h: 5 },
  { id: 2, x: -55, y: -96, r: -40, c: '#14B8A6', w: 7, h: 7 },
  { id: 3, x: 0, y: -108, r: 22, c: '#FBBF24', w: 10, h: 5 },
  { id: 4, x: 58, y: -92, r: -55, c: '#F43F5E', w: 8, h: 6 },
  { id: 5, x: 96, y: -64, r: 48, c: '#14B8A6', w: 9, h: 5 },
  { id: 6, x: -82, y: -15, r: 75, c: '#FBBF24', w: 7, h: 7 },
  { id: 7, x: 86, y: -12, r: -68, c: '#F59E0B', w: 8, h: 5 },
  { id: 8, x: -42, y: -58, r: 110, c: '#F8FAFC', w: 6, h: 6 },
  { id: 9, x: 46, y: -56, r: -95, c: '#F8FAFC', w: 6, h: 6 },
];

export const UpdateAnnouncementModal: React.FC<UpdateAnnouncementModalProps> = ({
  config,
  onPrimaryAction,
  onSecondaryAction,
}) => {
  const isCompleted = config.variant === 'completed';

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-4 overflow-hidden">
      {/* Gentle Matte Confetti Pop for Modal A (Completed Players) */}
      {isCompleted && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
        >
          {MATTE_CONFETTI.map((p) => (
            <motion.span
              key={p.id}
              initial={{ x: 0, y: -40, opacity: 1, rotate: 0, scale: 0.4 }}
              animate={{ x: p.x, y: p.y - 40, opacity: 0, rotate: p.r * 2.5, scale: 1.1 }}
              transition={{ duration: 1.15, ease: [0.16, 1, 0.3, 1] }}
              className="absolute rounded-[2px]"
              style={{ width: p.w, height: p.h, backgroundColor: p.c }}
            />
          ))}
        </div>
      )}

      <motion.div
        initial={{ scale: 0.88, opacity: 0, y: 20 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.92, opacity: 0, y: 12 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        role="dialog"
        aria-modal="true"
        aria-label={isCompleted ? 'قفل پرونده‌های جدید شکست!' : 'پرونده‌های جدید تو راهن!'}
        className={`game-card relative w-full max-w-[356px] rounded-[26px] p-5 text-center space-y-4 ${
          isCompleted ? 'border-[#14B8A6]/55' : 'border-[#F59E0B]/55'
        }`}
      >
        {/* Top Badge */}
        <div className="flex justify-center">
          <span
            className={`inline-flex items-center px-4 py-1.5 rounded-full text-xs font-black tracking-tight ${
              isCompleted
                ? 'bg-[#14B8A6] text-[#0B101B] shadow-[0_3px_0_#0F766E]'
                : 'bg-[#F59E0B] text-[#0B101B] shadow-[0_3px_0_#B45309]'
            }`}
          >
            {isCompleted ? 'آپدیت جدید پرونده‌ها' : 'بایگانی بزرگ‌تر شد'}
          </span>
        </div>

        {/* Visual Illustrated Header */}
        <motion.div
          initial={{ scale: 0.8, rotate: -6 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 20, delay: 0.06 }}
          className="flex justify-center pt-1"
        >
          {isCompleted ? (
            <UnlockedDossierHeaderIcon size={98} />
          ) : (
            <ArchiveCabinetHeaderIcon size={98} />
          )}
        </motion.div>

        {/* Title & Description */}
        <div className="space-y-2">
          <h2 className="text-[22px] font-black text-[#F8FAFC] leading-snug">
            {isCompleted ? 'قفل پرونده‌های جدید شکست!' : 'پرونده‌های جدید تو راهن!'}
          </h2>
          <p className="text-[14px] leading-[1.8] text-[#94A3B8] px-1">
            {isCompleted
              ? 'کارآگاه! پرونده‌های تازه به بایگانی اضافه شدن و مستقیم برای تو آماده‌ان.'
              : 'چند پرونده جدید به بازی اضافه شده؛ اول پرونده فعلیت رو ببند تا کم‌کم برسی بهشون!'}
          </p>
        </div>

        {/* Highlight Strip (Modal A) OR Focus Chip (Modal B) */}
        <div className="rounded-[16px] bg-[#1D273D] border border-[#263450] p-3 flex items-center justify-between gap-2 text-right">
          {isCompleted ? (
            <>
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-[#94A3B8]">بسته جدید آزادشده</div>
                <div className="text-xs font-black text-[#F8FAFC] truncate mt-0.5">
                  {config.seasonOrStageName}
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-[#11262A] border border-[#14B8A6]/45 text-xs font-black text-[#2DD4BF] tabular-nums shrink-0">
                +{toPersianDigits(config.addedCount)} پرونده جدید
              </span>
            </>
          ) : (
            <>
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-[#94A3B8]">پرونده فعلی در مسیر تو</div>
                <div className="text-xs font-black text-[#F8FAFC] truncate mt-0.5">
                  {config.activeCaseLabel}
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-[#241E14] border border-[#F59E0B]/45 text-[11px] font-black text-[#FBBF24] shrink-0">
                در جریان
              </span>
            </>
          )}
        </div>

        {/* Primary & Secondary Action Buttons */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={() => {
              soundEngine.playPaperRustle();
              onPrimaryAction();
            }}
            className={`btn-3d sheen-sweep w-full h-[54px] rounded-[18px] text-[15px] font-black flex items-center justify-center gap-1.5 cursor-pointer ${
              isCompleted ? 'btn-3d-amber' : 'btn-3d-mint'
            }`}
          >
            <span>{isCompleted ? 'ورود مستقیم به پرونده جدید' : 'ادامه پرونده فعلی'}</span>
            <ChevronLeftIcon size={19} />
          </button>

          {isCompleted ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onSecondaryAction();
              }}
              className="w-full py-2 text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              فعلاً نه، بعداً می‌بینم
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onSecondaryAction();
              }}
              className="btn-3d btn-3d-navy w-full h-[44px] rounded-[14px] text-xs font-extrabold cursor-pointer"
            >
              مشاهده نقشه پرونده‌ها
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
};
