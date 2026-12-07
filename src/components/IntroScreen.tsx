import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ApertureEmblemSvg, ChevronLeftIcon } from './icons/DetectiveIcons';
import { toPersianDigits } from '../logic/gameRules';
import { soundEngine } from '../audio/soundEngine';

interface IntroScreenProps {
  onComplete: () => void;
}

const LOADING_STAGES = [
  { progress: 24, label: 'آماده‌سازی موتور صوتی...' },
  { progress: 52, label: 'بارگذاری گرافیک و تم‌ها...' },
  { progress: 79, label: 'رمزگشایی پرونده‌های فصل اول...' },
  { progress: 100, label: 'تنظیم هسته هوش مصنوعی...' },
];

const DUST_MOTES = [
  { id: 1, left: '16%', top: '28%', size: 3, dur: '7.2s', delay: '0s' },
  { id: 2, left: '34%', top: '42%', size: 2, dur: '8.4s', delay: '1.1s' },
  { id: 3, left: '62%', top: '22%', size: 3, dur: '6.8s', delay: '0.6s' },
  { id: 4, left: '78%', top: '54%', size: 2, dur: '9.1s', delay: '1.8s' },
  { id: 5, left: '25%', top: '65%', size: 2.5, dur: '7.6s', delay: '0.4s' },
  { id: 6, left: '49%', top: '34%', size: 2, dur: '8.8s', delay: '2.1s' },
  { id: 7, left: '69%', top: '70%', size: 3, dur: '6.5s', delay: '1.4s' },
  { id: 8, left: '41%', top: '58%', size: 2, dur: '7.9s', delay: '2.6s' },
];

export const IntroScreen: React.FC<IntroScreenProps> = ({ onComplete }) => {
  const [stageIdx, setStageIdx] = useState(0);
  const [showSkip, setShowSkip] = useState(false);
  const [ready, setReady] = useState(false);
  const [apertureOpen, setApertureOpen] = useState(0);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    const tAperture = window.setTimeout(() => {
      setApertureOpen(1);
    }, 280);

    const t1 = window.setTimeout(() => setStageIdx(1), 650);
    const t2 = window.setTimeout(() => setStageIdx(2), 1300);
    const tSkip = window.setTimeout(() => setShowSkip(true), 1500);
    const t3 = window.setTimeout(() => {
      setStageIdx(3);
      setReady(true);
    }, 2050);

    return () => {
      clearTimeout(tAperture);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(tSkip);
      clearTimeout(t3);
    };
  }, []);

  const handleEnter = () => {
    soundEngine.unlockAndStartAmbience();
    soundEngine.playShutterFocus();
    onComplete();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleEnter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const currentStage = LOADING_STAGES[stageIdx];

  return (
    <div
      className="relative flex flex-col justify-between w-full h-full min-h-0 bg-[#0B101B] overflow-hidden select-none"
      data-testid="intro-screen"
    >
      {/* Generated dark detective desk backdrop harmonized with Midnight Sapphire */}
      {!imgError ? (
        <img
          src="/src/assets/images/noir_detective_desk_1796671960563.jpg"
          alt="میز کارآگاهی تاریک زاویه پنهان"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="absolute inset-0 w-full h-full object-cover opacity-40 pointer-events-none"
        />
      ) : (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at 50% 25%, #1D273D 0%, #0B101B 68%, #070B14 100%)',
          }}
        />
      )}

      {/* Soft Warm Amber (#F59E0B) spotlight sweep */}
      <div
        className="absolute -top-24 -right-24 w-[140%] h-[78%] pointer-events-none animate-spotlight"
        style={{
          background:
            'linear-gradient(125deg, rgba(245, 158, 11, 0.18) 0%, rgba(20, 184, 166, 0.06) 42%, transparent 68%)',
        }}
      />

      {/* Deep Midnight Sapphire scrim */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, rgba(11,16,27,0.68) 0%, rgba(11,16,27,0.48) 45%, rgba(11,16,27,0.96) 88%)',
        }}
      />

      {/* Floating warm amber dust motes */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {DUST_MOTES.map((mote) => (
          <span
            key={mote.id}
            className="absolute rounded-full bg-[#FBBF24]/55 animate-dust"
            style={
              {
                left: mote.left,
                top: mote.top,
                width: `${mote.size}px`,
                height: `${mote.size}px`,
                '--dur': mote.dur,
                '--delay': mote.delay,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      {/* Top safe bar with rounded pill Skip button after 1.5s */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-5 min-h-[54px]">
        <span className="px-3 py-1.5 rounded-full bg-[#151D2E]/85 border border-[#263450] text-[11px] font-extrabold text-[#94A3B8]">
          فصل ۱ • سایه‌های شهر
        </span>
        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          onClick={handleEnter}
          className={`min-h-[36px] px-4 rounded-full text-xs font-extrabold text-[#F8FAFC] bg-[#151D2E]/90 border border-[#263450] hover:border-[#F59E0B]/55 transition-opacity duration-300 cursor-pointer whitespace-nowrap ${
            showSkip ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          aria-label="رد کردن مقدمه"
        >
          رد کردن
        </motion.button>
      </div>

      {/* Center Mechanical Aperture & Title Lockup */}
      <div className="relative z-10 flex flex-col items-center justify-center px-6 text-center -mt-3">
        <motion.div
          initial={{ scale: 0.72, opacity: 0, rotate: -18 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 150, damping: 18, delay: 0.1 }}
          className="relative w-36 h-36 mb-6 flex items-center justify-center"
        >
          <ApertureEmblemSvg className="w-full h-full" openAmount={apertureOpen} />
        </motion.div>

        <motion.div
          initial={{ y: 18, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.55, delay: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="flex flex-col items-center"
        >
          <h1 className="text-4xl font-black tracking-tight text-[#F8FAFC] mb-2">
            زاویه پنهان
          </h1>
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#151D2E]/90 border border-[#F59E0B]/35 text-xs font-extrabold text-[#FBBF24]">
            <span>با هوش مصنوعی</span>
          </div>
          <p className="mt-4 max-w-[285px] text-xs leading-6 text-[#94A3B8]">
            حقیقت در دید مستقیم نیست؛ از زاویه‌ای پنهان به صحنه نگاه کن و راز هر پرونده را بگشا.
          </p>
        </motion.div>
      </div>

      {/* Bottom Staged Loader & Tactile 3D Start CTA */}
      <div className="relative z-10 px-4 pb-8 pt-4 space-y-4">
        {ready ? (
          <motion.div
            initial={{ y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            className="space-y-3"
          >
            <button
              type="button"
              data-start="true"
              onClick={handleEnter}
              className="btn-3d btn-3d-amber sheen-sweep w-full h-[54px] rounded-[18px] font-black text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>ورود به میز کارآگاه</span>
              <ChevronLeftIcon size={18} />
            </button>
            <p className="text-center text-[11px] font-semibold text-[#94A3B8]">
              برای شروع لمس کن یا کلید Enter را بزن
            </p>
          </motion.div>
        ) : (
          <div className="rounded-[20px] bg-[#151D2E]/90 border border-[#263450] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#F8FAFC] font-bold">{currentStage.label}</span>
              <span className="text-[#FBBF24] font-black tabular-nums">
                {toPersianDigits(currentStage.progress)}٪
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#0B101B] border border-[#263450] overflow-hidden p-0.5">
              <div
                className="h-full rounded-full bg-gradient-to-l from-[#F59E0B] to-[#14B8A6] transition-all duration-500 ease-out"
                style={{ width: `${currentStage.progress}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
              <span>پرونده‌های تفکر جانبی</span>
              <span>بایگانی کارآگاهی فارسی</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
