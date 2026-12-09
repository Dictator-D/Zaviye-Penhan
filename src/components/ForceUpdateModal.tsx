import React, { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { toPersianDigits } from '../logic/gameRules';
import type { AppVersionConfig } from '../logic/forceUpdate';
import { useReducedMotionMode } from './MotionPreference';
import { CloseIcon, MyketShieldIcon, SparkleBadgeIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

/**
 * Server-controlled update gate (Stage 6, docs/force-update.md).
 *  - variant "hard": full-screen block, no close button, Android back does not dismiss it.
 *  - variant "soft": same look, dismissible («بعداً»), shown once per version.
 * Only transform / opacity are animated; loops stop when reduced motion is on.
 */
interface ForceUpdateModalProps {
  variant: 'hard' | 'soft';
  config: AppVersionConfig;
  currentVersionName: string;
  onUpdate: () => void;
  onDismiss?: () => void;
}

/** Colour accents cycled over the changelog bullets (app palette + a violet / sky pop). */
const BULLET_TONES = [
  { bg: 'linear-gradient(135deg,#2DD4BF,#0F766E)', glow: 'rgba(45,212,191,0.35)' },
  { bg: 'linear-gradient(135deg,#FBBF24,#D97706)', glow: 'rgba(251,191,36,0.35)' },
  { bg: 'linear-gradient(135deg,#FB7185,#BE123C)', glow: 'rgba(251,113,133,0.35)' },
  { bg: 'linear-gradient(135deg,#A78BFA,#6D28D9)', glow: 'rgba(167,139,250,0.35)' },
  { bg: 'linear-gradient(135deg,#38BDF8,#0369A1)', glow: 'rgba(56,189,248,0.35)' },
];

const BLOBS = [
  { cls: '-top-24 -right-20 w-[300px] h-[300px]', color: 'rgba(245,158,11,0.42)', x: [0, -26, 10, 0], y: [0, 22, 40, 0], d: 14 },
  { cls: 'top-[38%] -left-28 w-[320px] h-[320px]', color: 'rgba(20,184,166,0.40)', x: [0, 30, 8, 0], y: [0, -24, 18, 0], d: 17 },
  { cls: '-bottom-28 right-[-10%] w-[300px] h-[300px]', color: 'rgba(244,63,94,0.30)', x: [0, -20, 14, 0], y: [0, -30, -8, 0], d: 19 },
  { cls: 'top-[12%] left-[18%] w-[180px] h-[180px]', color: 'rgba(139,92,246,0.28)', x: [0, 24, -12, 0], y: [0, 16, -10, 0], d: 12 },
];

const SPARKS = [
  { left: '12%', top: '22%', size: 4, color: '#FBBF24', delay: 0 },
  { left: '84%', top: '16%', size: 3, color: '#2DD4BF', delay: 1.1 },
  { left: '72%', top: '34%', size: 5, color: '#FB7185', delay: 2.2 },
  { left: '22%', top: '46%', size: 3, color: '#A78BFA', delay: 0.6 },
  { left: '90%', top: '58%', size: 4, color: '#FBBF24', delay: 1.7 },
  { left: '8%', top: '70%', size: 4, color: '#38BDF8', delay: 2.8 },
];

/** Phone + arrow emblem inside a rotating rainbow ring. */
const UpdateEmblem: React.FC<{ animate: boolean }> = ({ animate }) => (
  <div className="relative w-[124px] h-[124px] mx-auto" aria-hidden="true">
    <motion.div
      className="absolute inset-0 rounded-full"
      style={{
        background: 'conic-gradient(from 0deg,#F59E0B,#F43F5E,#8B5CF6,#14B8A6,#38BDF8,#F59E0B)',
        willChange: 'transform',
      }}
      animate={animate ? { rotate: 360 } : undefined}
      transition={animate ? { duration: 9, ease: 'linear', repeat: Infinity } : undefined}
    />
    <div className="absolute inset-[5px] rounded-full bg-[#0E1526]" />
    <div
      className="absolute inset-[5px] rounded-full"
      style={{ background: 'radial-gradient(circle at 50% 30%, rgba(251,191,36,0.20), rgba(14,21,38,0) 65%)' }}
    />
    <motion.div
      className="absolute inset-0 flex items-center justify-center"
      animate={animate ? { y: [0, -5, 0] } : undefined}
      transition={animate ? { duration: 2.6, ease: 'easeInOut', repeat: Infinity } : undefined}
    >
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id="zpPhone" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#263450" />
            <stop offset="1" stopColor="#151D2E" />
          </linearGradient>
          <linearGradient id="zpArrow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FDE68A" />
            <stop offset="1" stopColor="#F59E0B" />
          </linearGradient>
        </defs>
        <rect x="16" y="6" width="32" height="52" rx="8" fill="url(#zpPhone)" stroke="#94A3B8" strokeOpacity="0.55" strokeWidth="2" />
        <rect x="27" y="10" width="10" height="2.5" rx="1.25" fill="#94A3B8" fillOpacity="0.6" />
        <rect x="20" y="16" width="24" height="34" rx="4" fill="#0B101B" />
        <path d="M32 20v17" stroke="url(#zpArrow)" strokeWidth="4.5" strokeLinecap="round" />
        <path d="M24.5 31.5L32 39l7.5-7.5" stroke="url(#zpArrow)" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="23" y="43" width="18" height="3.5" rx="1.75" fill="#14B8A6" />
      </svg>
    </motion.div>
    {/* orbiting dots */}
    <motion.div
      className="absolute inset-[-10px]"
      style={{ willChange: 'transform' }}
      animate={animate ? { rotate: -360 } : undefined}
      transition={animate ? { duration: 14, ease: 'linear', repeat: Infinity } : undefined}
    >
      <span className="absolute left-1/2 top-0 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#2DD4BF] shadow-[0_0_10px_#2DD4BF]" />
      <span className="absolute right-[6px] bottom-[22px] w-2 h-2 rounded-full bg-[#FB7185] shadow-[0_0_10px_#FB7185]" />
      <span className="absolute left-[8px] bottom-[18px] w-1.5 h-1.5 rounded-full bg-[#FBBF24] shadow-[0_0_8px_#FBBF24]" />
    </motion.div>
  </div>
);

export const ForceUpdateModal: React.FC<ForceUpdateModalProps> = ({
  variant,
  config,
  currentVersionName,
  onUpdate,
  onDismiss,
}) => {
  const osReduce = useReducedMotion();
  const mode = useReducedMotionMode();
  const loops = !(osReduce || mode === 'always');
  const hard = variant === 'hard';
  const buttonRef = useRef<HTMLButtonElement>(null);

  const title = hard ? config.title : config.softTitle;
  const message = hard ? config.message : config.softMessage;
  const newName = config.latestVersionName ? toPersianDigits(config.latestVersionName) : '';

  // Escape closes only the soft card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hard) onDismiss?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [hard, onDismiss]);

  // Android back button: hard gate -> send the app to the background (never past the modal);
  // soft card -> close it. A registered listener replaces Capacitor's default back behaviour.
  useEffect(() => {
    let remove: (() => void) | null = null;
    let cancelled = false;
    import('@capacitor/core')
      .then(async ({ Capacitor }) => {
        if (!Capacitor.isNativePlatform() || cancelled) return;
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('backButton', () => {
          if (hard) CapApp.minimizeApp().catch(() => {});
          else onDismiss?.();
        });
        if (cancelled) handle.remove();
        else remove = () => handle.remove();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [hard, onDismiss]);

  return (
    <motion.div
      key={`update-gate-${variant}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="zp-update-title"
      data-testid={`update-gate-${variant}`}
      className="absolute inset-0 z-[200] overflow-hidden bg-[#070B15]"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Colour field */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div
          className="absolute inset-0"
          style={{ background: 'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(38,59,98,0.55), rgba(7,11,21,0) 70%)' }}
        />
        {BLOBS.map((b, i) => (
          <motion.div
            key={i}
            className={`absolute rounded-full ${b.cls}`}
            style={{ background: `radial-gradient(circle, ${b.color} 0%, rgba(0,0,0,0) 68%)`, willChange: 'transform' }}
            animate={loops ? { x: b.x, y: b.y } : undefined}
            transition={loops ? { duration: b.d, ease: 'easeInOut', repeat: Infinity } : undefined}
          />
        ))}
        {SPARKS.map((s, i) => (
          <motion.span
            key={i}
            className="absolute rounded-full"
            style={{ left: s.left, top: s.top, width: s.size, height: s.size, background: s.color, boxShadow: `0 0 8px ${s.color}` }}
            initial={{ opacity: 0 }}
            animate={loops ? { opacity: [0, 1, 0], y: [8, -18, -30] } : { opacity: 0.6 }}
            transition={loops ? { duration: 4.2, delay: s.delay, ease: 'easeOut', repeat: Infinity } : { duration: 0.3 }}
          />
        ))}
      </div>

      {/* Content */}
      <div className="relative h-full overflow-y-auto overscroll-contain noir-scroll-hidden" dir="rtl">
        <div
          className="mx-auto w-full max-w-[420px] min-h-full flex flex-col px-5"
          style={{
            paddingTop: 'max(20px, env(safe-area-inset-top))',
            paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
          }}
        >
          {/* Top row: badge (+ close on the soft card) */}
          <div className="flex items-center justify-between gap-2 min-h-[36px]">
            <motion.span
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08, duration: 0.35 }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-black text-[#0B101B] ${
                hard ? 'shadow-[0_3px_0_#BE123C]' : 'shadow-[0_3px_0_#0F766E]'
              }`}
              style={{
                background: hard
                  ? 'linear-gradient(90deg,#FB7185,#F59E0B)'
                  : 'linear-gradient(90deg,#2DD4BF,#38BDF8)',
              }}
            >
              <SparkleBadgeIcon size={14} />
              {hard ? 'آپدیت ضروری' : 'آپدیت تازه'}
            </motion.span>
            {!hard && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onDismiss?.();
                }}
                aria-label="بستن"
                className="w-9 h-9 rounded-full bg-[#151D2E]/80 border border-[#263450] text-[#94A3B8] flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
              >
                <CloseIcon size={16} />
              </button>
            )}
          </div>

          {/* Hero */}
          <motion.div
            initial={{ opacity: 0, scale: 0.82 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20, delay: 0.1 }}
            className="pt-4"
          >
            <UpdateEmblem animate={loops} />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="text-center mt-5 space-y-2.5"
          >
            {newName && (
              <div className="flex justify-center">
                <span className="px-3 py-1 rounded-full bg-[#151D2E]/85 border border-[#F59E0B]/45 text-[12px] font-extrabold text-[#FBBF24] tabular-nums">
                  نسخه {newName}
                </span>
              </div>
            )}
            <h2
              id="zp-update-title"
              className="text-[23px] leading-[1.5] font-black bg-clip-text text-transparent"
              style={{ backgroundImage: 'linear-gradient(90deg,#FDE68A 0%,#F8FAFC 45%,#5EEAD4 100%)' }}
            >
              {title}
            </h2>
            <p className="text-[14.5px] leading-[1.9] text-[#CBD5E1] px-1">{message}</p>
          </motion.div>

          {/* Actions */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.26, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="mt-5 space-y-2"
          >
            <button
              ref={buttonRef}
              type="button"
              data-testid="update-gate-store-button"
              onClick={() => {
                soundEngine.playClick();
                onUpdate();
              }}
              className="btn-3d btn-3d-amber sheen-sweep w-full h-[58px] rounded-[18px] text-[16px] font-black flex items-center justify-center gap-2 cursor-pointer"
            >
              <MyketShieldIcon size={22} />
              <span>دریافت نسخه جدید از مایکت</span>
            </button>
            {!hard && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onDismiss?.();
                }}
                className="w-full py-2.5 text-[13px] font-bold text-[#94A3B8] cursor-pointer"
              >
                بعداً یادم بنداز
              </button>
            )}
            {currentVersionName && (
              <p className="text-center text-[11.5px] text-[#64748B] pt-1 tabular-nums">
                نسخه نصب‌شده روی گوشیت: {toPersianDigits(currentVersionName)}
              </p>
            )}
          </motion.div>

          {/* Changelog */}
          {config.changelog.length > 0 && (
            <motion.section
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.34, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="mt-6 rounded-[22px] p-[1.5px]"
              style={{ background: 'linear-gradient(135deg,rgba(245,158,11,0.55),rgba(139,92,246,0.35),rgba(20,184,166,0.55))' }}
              aria-labelledby="zp-update-changelog"
            >
              <div className="rounded-[20.5px] bg-[#111827]/95 px-4 pt-4 pb-3">
                <h3 id="zp-update-changelog" className="flex items-center gap-2 text-[15px] font-black text-[#F8FAFC]">
                  <span className="w-7 h-7 rounded-[9px] bg-[#241E14] border border-[#F59E0B]/40 flex items-center justify-center">
                    <SparkleBadgeIcon size={15} />
                  </span>
                  تازه‌های این نسخه
                </h3>
                <ol className="mt-3 space-y-1">
                  {config.changelog.map((item, i) => {
                    const tone = BULLET_TONES[i % BULLET_TONES.length];
                    return (
                      <motion.li
                        key={`${i}-${item}`}
                        initial={{ opacity: 0, x: -12 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.42 + i * 0.06, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                        className="flex items-start gap-3 py-2 border-b border-[#1F2A40] last:border-b-0"
                      >
                        <span
                          className="mt-[2px] w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11.5px] font-black text-[#0B101B] tabular-nums"
                          style={{ background: tone.bg, boxShadow: `0 0 0 3px ${tone.glow}` }}
                          aria-hidden="true"
                        >
                          {toPersianDigits(i + 1)}
                        </span>
                        <span className="min-w-0 text-[13.5px] leading-[1.85] text-[#E2E8F0] break-words">{item}</span>
                      </motion.li>
                    );
                  })}
                </ol>
              </div>
            </motion.section>
          )}
        </div>
      </div>
    </motion.div>
  );
};
