/**
 * 1.3.3 part 3 (D): short horror / mystery cut after «ورود به میز کارآگاه».
 *
 *  - Pure vector + CSS (no video, no image): a swinging lamp that flickers, rain streaks, a keyhole whose light
 *    opens into the title, then everything fades. ~2.6 s, transform / opacity only (GPU-composited, cheap on
 *    weak phones), at most ~20 animated nodes.
 *  - Plays once per launch (module flag), never when reduce-motion is on (in-game switch or OS).
 *  - Never blocks: the game is already mounted underneath; tap anywhere / «رد کردن» / Android back skips at once.
 */
import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from './MotionPreference';
import { useAndroidBack } from './useAndroidBack';

import { HORROR_INTRO_MS as DURATION_MS } from '../logic/animations';
export { shouldPlayHorrorIntro } from '../logic/animations';

const RAIN = Array.from({ length: 12 }, (_, i) => ({
  left: `${(i * 37 + 11) % 100}%`,
  delay: `${((i * 0.173) % 0.9).toFixed(2)}s`,
  dur: `${(0.55 + ((i * 7) % 5) * 0.08).toFixed(2)}s`,
  h: 26 + ((i * 13) % 22),
}));

export const HorrorIntro: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const reduce = useReducedMotion();
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone();
  };
  useAndroidBack(finish);

  useEffect(() => {
    if (reduce) {
      finish();
      return;
    }
    const t = window.setTimeout(finish, DURATION_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce]);

  if (reduce) return null;

  return (
    <div
      className="zp-horror absolute inset-0 z-[70] overflow-hidden bg-[#03050A] select-none"
      data-testid="horror-intro"
      role="presentation"
      onPointerDown={finish}
    >
      {/* rain */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        {RAIN.map((r, i) => (
          <span
            key={i}
            className="zp-rain absolute top-0 w-px bg-gradient-to-b from-transparent via-[#94A3B8]/35 to-transparent"
            style={{ left: r.left, height: r.h, animationDelay: r.delay, animationDuration: r.dur }}
          />
        ))}
      </div>

      {/* swinging lamp + light cone */}
      <div className="zp-lamp absolute left-1/2 top-0 origin-top pointer-events-none" aria-hidden="true">
        <svg width="220" height="380" viewBox="0 0 220 380" fill="none">
          <defs>
            <linearGradient id="zpCone" x1="110" y1="70" x2="110" y2="380" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#FBBF24" stopOpacity="0.42" />
              <stop offset="1" stopColor="#FBBF24" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1="110" y1="0" x2="110" y2="52" stroke="#334155" strokeWidth="2" />
          <path className="zp-flicker" d="M86 70 L134 70 L220 380 L0 380 Z" fill="url(#zpCone)" />
          <path d="M84 72 Q110 40 136 72 Z" fill="#1D273D" stroke="#263450" strokeWidth="2" />
          <circle className="zp-flicker" cx="110" cy="74" r="6" fill="#FDE68A" />
        </svg>
      </div>

      {/* keyhole → title */}
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none" aria-hidden="true">
        <svg className="zp-keyhole" width="64" height="96" viewBox="0 0 64 96">
          <circle cx="32" cy="30" r="20" fill="#FBBF24" />
          <path d="M22 42 L42 42 L50 92 L14 92 Z" fill="#FBBF24" />
        </svg>
        <div className="zp-horror-title mt-6 text-center">
          <div className="text-3xl font-black text-[#F8FAFC] tracking-tight">زاویه پنهان</div>
          <div className="mt-2 text-xs font-bold text-[#94A3B8]">هر سایه، شاهدی است که حرف نمی‌زند…</div>
        </div>
      </div>

      {/* vignette */}
      <div
        className="absolute inset-0 pointer-events-none"
        aria-hidden="true"
        style={{ background: 'radial-gradient(ellipse at 50% 45%, transparent 35%, rgba(0,0,0,0.85) 100%)' }}
      />

      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          finish();
        }}
        onClick={finish}
        className="absolute top-5 left-4 min-h-[36px] px-4 rounded-full text-xs font-extrabold text-[#F8FAFC] bg-[#151D2E]/90 border border-[#263450] cursor-pointer"
        aria-label="رد کردن"
      >
        رد کردن
      </button>
    </div>
  );
};
