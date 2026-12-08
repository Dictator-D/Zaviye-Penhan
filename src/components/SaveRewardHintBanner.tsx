import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ACCOUNT_LINK_BONUS_COINS } from '../services/cloudAccount';
import { toPersianDigits } from '../logic/gameRules';
import { CloseIcon, GoldMedallionCoinIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

/**
 * Small hint above the bottom dock: points the player to Settings → Account
 * to save the game and earn the one-time +100 coin bonus. Reuses the existing
 * amber reward-strip styling; hidden for the session once closed.
 */
export const SaveRewardHintBanner: React.FC<{ onOpenSettings: () => void }> = ({
  onOpenSettings,
}) => {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      data-testid="save-reward-hint-banner"
      className="absolute bottom-[88px] left-[20px] right-[20px] z-30 rounded-[16px] bg-[#241E14]/95 border border-[#F59E0B]/45 px-3 py-2 flex items-center gap-2 shadow-[0_8px_20px_rgba(3,6,14,0.55)]"
    >
      <button
        type="button"
        onClick={() => {
          soundEngine.playClick();
          onOpenSettings();
        }}
        className="flex items-center gap-2 min-w-0 flex-1 text-right cursor-pointer"
      >
        <GoldMedallionCoinIcon size={20} animated={false} />
        <span className="text-[11px] font-extrabold text-[#FDE68A] leading-[1.6] break-words">
          برای ذخیره بازی به تنظیمات ← حساب کاربری برو و{' '}
          <span className="text-[#FBBF24] font-black">
            {toPersianDigits(ACCOUNT_LINK_BONUS_COINS)} سکه
          </span>{' '}
          جایزه بگیر!
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          soundEngine.playClick();
          setHidden(true);
        }}
        aria-label="بستن پیام ذخیره بازی"
        className="w-6 h-6 rounded-full bg-[#151D2E]/85 flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
      >
        <CloseIcon size={11} />
      </button>
    </motion.div>
  );
};
