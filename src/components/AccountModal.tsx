import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ACCOUNT_LINK_BONUS_COINS, startGoogleSignIn } from '../services/cloudAccount';
import { toPersianDigits } from '../logic/gameRules';
import type { PlayerState } from '../types/game';
import { CloseIcon, CloudShieldIcon, GoldMedallionCoinIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface AccountModalProps {
  state: PlayerState;
  initialMode?: 'register' | 'login';
  onClose: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({ state, onClose }) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogle = async () => {
    if (submitting) return;
    soundEngine.playClick();
    setError(null);
    setSubmitting(true);
    const res = await startGoogleSignIn();
    setSubmitting(false);
    if (!res.ok) {
      soundEngine.playWrongBuzz();
      setError(res.error);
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
        aria-label="حساب کاربری و ذخیره ابری"
        className="game-card w-full max-w-[366px] rounded-[26px] p-5 space-y-4 border-[#14B8A6]/45"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <CloudShieldIcon size={44} active />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-black text-[#F8FAFC] leading-snug">
                حساب کاربری و ذخیره ابری
              </h2>
              <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.6] mt-0.5 break-words">
                ذخیره امن سکه‌ها، مراحل حل‌شده و رتبه کارآگاهی
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن پنجره حساب کاربری"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* First-Time Link Bonus Strip */}
        {!state.accountLinkBonusClaimed && (
          <div className="rounded-[16px] bg-[#241E14] border border-[#F59E0B]/45 px-3.5 py-2.5 flex items-center gap-2.5">
            <GoldMedallionCoinIcon size={24} animated={false} />
            <p className="text-[11px] font-extrabold text-[#FDE68A] leading-[1.6] break-words">
              با اولین ورود با حساب گوگل،{' '}
              <span className="text-[#FBBF24] font-black">
                +{toPersianDigits(ACCOUNT_LINK_BONUS_COINS)} سکه هدیه
              </span>{' '}
              فوری دریافت می‌کنی!
            </p>
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="account-auth-error"
            className="rounded-[14px] bg-[#28151D] border border-[#F43F5E]/70 px-3.5 py-2.5 text-[11.5px] font-bold text-[#FDA4AF] leading-[1.7] break-words"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={submitting}
          onClick={handleGoogle}
          className="btn-3d btn-3d-amber sheen-sweep w-full h-[52px] rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {submitting ? 'در حال باز کردن ورود گوگل...' : 'ادامه با حساب گوگل'}
        </button>
      </motion.div>
    </div>
  );
};
