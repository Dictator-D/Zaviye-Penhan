import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  ACCOUNT_LINK_BONUS_COINS,
  loginCloudAccount,
  registerCloudAccount,
  type AccountAuthResult,
} from '../services/cloudAccount';
import { toPersianDigits } from '../logic/gameRules';
import type { PlayerState } from '../types/game';
import {
  CloseIcon,
  CloudShieldIcon,
  EyeToggleIcon,
  GoldMedallionCoinIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface AccountModalProps {
  state: PlayerState;
  initialMode?: 'register' | 'login';
  onAuthSuccess: (result: Extract<AccountAuthResult, { ok: true }>) => void;
  onClose: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  state,
  initialMode = 'register',
  onAuthSuccess,
  onClose,
}) => {
  const [mode, setMode] = useState<'register' | 'login'>(initialMode);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    soundEngine.playClick();
    setError(null);
    setSubmitting(true);

    const res =
      mode === 'register'
        ? await registerCloudAccount(phone, password, state)
        : await loginCloudAccount(phone, password, state);

    setSubmitting(false);
    if (!res.ok) {
      soundEngine.playWrongBuzz();
      setError(res.error);
      return;
    }

    onAuthSuccess(res);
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

        {/* Two Smooth Segmented Tabs: ساخت حساب جدید | ورود به حساب */}
        <div
          className="relative min-h-[46px] rounded-[16px] bg-[#0B101B] border border-[#263450] p-1 grid grid-cols-2 gap-1"
          role="tablist"
          aria-label="انتخاب نوع ورود"
        >
          {(
            [
              { id: 'register', label: 'ساخت حساب جدید' },
              { id: 'login', label: 'ورود به حساب' },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  soundEngine.playClick();
                  setMode(tab.id);
                  setError(null);
                }}
                className="relative min-h-[38px] rounded-[12px] px-2.5 py-1 text-xs font-black cursor-pointer transition-colors"
              >
                {active && (
                  <motion.div
                    layoutId="accountAuthTabPill"
                    transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                    className="absolute inset-0 rounded-[12px] bg-[#14B8A6] shadow-[0_2px_0_#0F766E]"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    active ? 'text-[#0B101B]' : 'text-[#94A3B8]'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* First-Time Link Bonus Strip */}
        {!state.accountLinkBonusClaimed && (
          <div className="rounded-[16px] bg-[#241E14] border border-[#F59E0B]/45 px-3.5 py-2.5 flex items-center gap-2.5">
            <GoldMedallionCoinIcon size={24} animated={false} />
            <p className="text-[11px] font-extrabold text-[#FDE68A] leading-[1.6] break-words">
              با اولین ثبت شماره موبایل،{' '}
              <span className="text-[#FBBF24] font-black">
                +{toPersianDigits(ACCOUNT_LINK_BONUS_COINS)} سکه هدیه
              </span>{' '}
              فوری دریافت می‌کنی!
            </p>
          </div>
        )}

        {/* Form: Iranian Mobile Number + Password with Show/Hide Eye Toggle */}
        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="account-phone-input"
              className="block text-xs font-extrabold text-[#F8FAFC]"
            >
              شماره موبایل
            </label>
            <input
              id="account-phone-input"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              dir="ltr"
              maxLength={14}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                if (error) setError(null);
              }}
              placeholder="09123456789"
              className="w-full h-[48px] rounded-[16px] bg-[#1D273D] border border-[#2C3E5E] focus:border-[#14B8A6] focus:outline-none px-4 text-left text-sm font-black tracking-wider text-[#F8FAFC] placeholder:text-[#64748B] tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="account-password-input"
              className="block text-xs font-extrabold text-[#F8FAFC]"
            >
              رمز عبور (حداقل ۶ کاراکتر)
            </label>
            <div className="relative">
              <input
                id="account-password-input"
                type={showPassword ? 'text' : 'password'}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                dir="ltr"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="••••••••"
                className="w-full h-[48px] rounded-[16px] bg-[#1D273D] border border-[#2C3E5E] focus:border-[#14B8A6] focus:outline-none pl-4 pr-12 text-left text-sm font-bold text-[#F8FAFC] placeholder:text-[#64748B]"
              />
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  setShowPassword((v) => !v);
                }}
                aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl bg-[#151D2E] hover:bg-[#263450] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
              >
                <EyeToggleIcon size={18} visible={showPassword} />
              </button>
            </div>
          </div>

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
            type="submit"
            disabled={submitting}
            className="btn-3d btn-3d-amber sheen-sweep w-full h-[52px] rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting
              ? 'در حال ارتباط با ذخیره ابری...'
              : mode === 'register'
              ? 'ثبت حساب و فعال‌سازی ذخیره ابری'
              : 'ورود و بازیابی پیشرفت'}
          </button>
        </form>
      </motion.div>
    </div>
  );
};
