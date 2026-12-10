/**
 * 1.3.3 first-launch choice: sign in with Gmail (cloud coins) or continue as a guest.
 * Same frame / colours / buttons as AccountModal. The Gmail button shows a processing state and ignores
 * double taps; Back = guest (never traps the player).
 */
import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { startGoogleSignIn } from '../services/cloudAccount';
import { CloudShieldIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';
import { useAndroidBack } from './useAndroidBack';

interface OnboardingModalProps {
  onGuest: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ onGuest }) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  useAndroidBack(onGuest);

  const handleGoogle = async () => {
    if (busy.current) return;
    busy.current = true;
    soundEngine.playClick();
    setError(null);
    setSubmitting(true);
    try {
      const res = await startGoogleSignIn();
      if (!res.ok) {
        soundEngine.playWrongBuzz();
        setError(res.error);
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-4">
      <motion.div
        initial={{ scale: 0.92, opacity: 0, y: 18 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.94, opacity: 0, y: 12 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        role="dialog"
        aria-modal="true"
        aria-label="شروع بازی"
        data-testid="onboarding-modal"
        className="game-card w-full max-w-[366px] rounded-[26px] p-5 space-y-4 border-[#14B8A6]/45"
      >
        <div className="flex items-center gap-3 min-w-0">
          <CloudShieldIcon size={44} active />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-black text-[#F8FAFC] leading-snug">خوش اومدی کارآگاه!</h2>
            <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.6] mt-0.5 break-words">
              قبل از شروع، نحوه ورودت رو انتخاب کن.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[14px] bg-[#28151D] border border-[#F43F5E]/70 px-3.5 py-2.5 text-[11.5px] font-bold text-[#FDA4AF] leading-[1.7] break-words"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          data-testid="onboarding-gmail"
          disabled={submitting}
          onClick={() => void handleGoogle()}
          className="btn-3d btn-3d-amber sheen-sweep w-full min-h-[54px] px-3 py-2 rounded-[18px] text-[13px] font-black leading-[1.6] flex items-center justify-center text-center cursor-pointer disabled:opacity-60"
        >
          {submitting ? 'در حال باز کردن ورود گوگل...' : 'با جیمیل وارد شو تا سکه‌هایی که در بازی ثبت کردی رو بگیری'}
        </button>
        <button
          type="button"
          data-testid="onboarding-guest"
          disabled={submitting}
          onClick={() => {
            soundEngine.playClick();
            onGuest();
          }}
          className="btn-3d btn-3d-navy w-full h-[48px] rounded-[16px] text-sm font-black text-[#F8FAFC] cursor-pointer disabled:opacity-60"
        >
          ورود به‌صورت مهمان
        </button>
      </motion.div>
    </div>
  );
};
