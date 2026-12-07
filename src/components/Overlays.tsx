import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DAILY_CHEST_REWARDS } from '../data/cases';
import {
  formatCountdown,
  getDailyChestReward,
  getDetectiveRank,
  toPersianDigits,
} from '../logic/gameRules';
import type {
  AiMode,
  AudioSettings,
  MysteryCase,
  PlayerSegmentSnapshot,
  PlayerState,
} from '../types/game';
import {
  CheckIcon,
  ChevronDownIcon,
  ClapperboardIcon,
  CloseIcon,
  CloudShieldIcon,
  DetectiveAvatarIcon,
  FocusBulbIcon,
  GoldMedallionCoinIcon,
  HeroMagnifierIcon,
  SettingsGearIcon,
  SoundIcon,
  StarIcon,
  SyncArrowsIcon,
  TreasureChestIcon,
} from './icons/DetectiveIcons';
import { FocusBulbCapsule } from './TactileUI';
import { soundEngine } from '../audio/soundEngine';
import { testAiConnection } from '../services/aiClient';
import {
  ACCOUNT_LINK_BONUS_COINS,
  maskIranianMobile,
  type CloudAccountSession,
} from '../services/cloudAccount';

/* ==================== 7-DAY DAILY STREAK MODAL ==================== */

interface DailyStreakModalProps {
  state: PlayerState;
  onClaimDailyChest: () => void;
  onOpenDoubleChestVideo: () => void;
  onClose: () => void;
}

export const DailyStreakModal: React.FC<DailyStreakModalProps> = ({
  state,
  onClaimDailyChest,
  onOpenDoubleChestVideo,
  onClose,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const todayReward = getDailyChestReward(state.dailyChest.currentDay);
  const countdownText = formatCountdown(state.dailyChest.nextResetAt - nowMs);

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/82 backdrop-blur-[2px] p-4">
      <motion.div
        initial={{ scale: 0.92, opacity: 0, y: 16 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        role="dialog"
        aria-modal="true"
        aria-label="صندوق جایزه ۷ روزه"
        className="game-card w-full max-w-[366px] rounded-[26px] p-5 space-y-4 border-[#F59E0B]/45"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <TreasureChestIcon size={40} open={state.dailyChest.claimedToday} />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-black text-[#F8FAFC] leading-snug">
                صندوق روزانه کارآگاه
              </h2>
              <p className="text-[11px] font-bold text-[#94A3B8] tabular-nums mt-0.5 leading-snug">
                روز {toPersianDigits(state.dailyChest.currentDay)} از ۷ • صندوق بعدی: {countdownText}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن صندوق روزانه"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* 7 Escalating Day Cards */}
        <div className="grid grid-cols-4 gap-2">
          {DAILY_CHEST_REWARDS.map((reward, idx) => {
            const dayNum = idx + 1;
            const isPast = dayNum < state.dailyChest.currentDay;
            const isToday = dayNum === state.dailyChest.currentDay;
            const isDay7 = dayNum === 7;

            return (
              <div
                key={dayNum}
                className={`rounded-[16px] p-2.5 flex flex-col items-center justify-center gap-1 border text-center transition-colors ${
                  isDay7 ? 'col-span-2 flex-row justify-between px-4' : ''
                } ${
                  isToday
                    ? 'bg-[#241E14] border-[#F59E0B] shadow-[0_4px_12px_rgba(245,158,11,0.18)]'
                    : isPast
                    ? 'bg-[#11262A] border-[#14B8A6]/45'
                    : 'bg-[#1D273D] border-[#263450]'
                }`}
              >
                <div className={isDay7 ? 'text-right' : 'text-center'}>
                  <div
                    className={`text-[10px] font-extrabold ${
                      isToday ? 'text-[#FBBF24]' : isPast ? 'text-[#2DD4BF]' : 'text-[#94A3B8]'
                    }`}
                  >
                    روز {toPersianDigits(dayNum)} {isDay7 ? '• ویژه' : ''}
                  </div>
                  <div className="text-xs font-black text-[#F8FAFC] tabular-nums mt-0.5 whitespace-nowrap">
                    +{toPersianDigits(reward)} سکه
                  </div>
                </div>
                {isPast ? (
                  <span className="w-6 h-6 rounded-full bg-[#14B8A6] text-[#0B101B] flex items-center justify-center shrink-0">
                    <CheckIcon size={13} />
                  </span>
                ) : (
                  <GoldMedallionCoinIcon size={isDay7 ? 30 : 22} animated={isToday} />
                )}
              </div>
            );
          })}
        </div>

        {/* Claim / 15-Second Video Doubler Actions */}
        <div className="space-y-2.5 pt-1">
          {!state.dailyChest.claimedToday ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onClose();
                onClaimDailyChest();
              }}
              className="btn-3d btn-3d-amber sheen-sweep w-full min-h-[52px] px-4 py-2 rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer tabular-nums"
            >
              <GoldMedallionCoinIcon size={20} animated={false} />
              <span>
                باز کردن صندوق روز {toPersianDigits(state.dailyChest.currentDay)} (+{toPersianDigits(todayReward)} سکه)
              </span>
            </button>
          ) : !state.dailyChest.doubledToday ? (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onClose();
                onOpenDoubleChestVideo();
              }}
              className="btn-3d btn-3d-mint w-full min-h-[52px] px-4 py-2 rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer tabular-nums"
            >
              <ClapperboardIcon size={22} />
              <span>دو برابر کردن با ویدیوی جایزه‌دار (+{toPersianDigits(todayReward)} سکه)</span>
            </button>
          ) : (
            <div className="rounded-[16px] bg-[#11262A] border border-[#14B8A6]/45 p-3.5 text-center text-xs font-extrabold leading-[1.8] text-[#2DD4BF]">
              صندوق امروز و پاداش دو برابر آن کامل دریافت شد! فردا دوباره سر بزن.
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};

/* ==================== SLIDE-UP DETECTIVE PROFILE, SOUND, AI & CREATOR TEST PANEL MODAL ==================== */

interface ProfileSettingsModalProps {
  state: PlayerState;
  allCases: MysteryCase[];
  contentVersion: number;
  seasonTwoUnlocked: boolean;
  segmentSnapshot: PlayerSegmentSnapshot;
  adStatusLabel: string;
  myketBillingStatusLabel: string;
  simulateAdFailure: boolean;
  simulateMyketPurchase: boolean;
  accountSession: CloudAccountSession | null;
  cloudSyncing: boolean;
  onOpenAccountModal: (mode?: 'register' | 'login') => void;
  onSyncCloudNow: () => void;
  onLogoutAccount: () => void;
  onToggleSimulateAdFailure: () => void;
  onToggleSimulateMyketPurchase: () => void;
  onPreviewModalA: () => void;
  onPreviewModalB: () => void;
  onToggleSeasonTwoSimulation: () => void;
  onChangeAiMode: (mode: AiMode) => void;
  onChangeAudio: (next: AudioSettings) => void;
  onOpenTutorial: () => void;
  onResetProgress: () => void;
  onClose: () => void;
}

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  state,
  allCases,
  contentVersion,
  seasonTwoUnlocked,
  segmentSnapshot,
  adStatusLabel,
  myketBillingStatusLabel,
  simulateAdFailure,
  simulateMyketPurchase,
  accountSession,
  cloudSyncing,
  onOpenAccountModal,
  onSyncCloudNow,
  onLogoutAccount,
  onToggleSimulateAdFailure,
  onToggleSimulateMyketPurchase,
  onPreviewModalA,
  onPreviewModalB,
  onToggleSeasonTwoSimulation,
  onChangeAiMode,
  onChangeAudio,
  onOpenTutorial,
  onResetProgress,
  onClose,
}) => {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [creatorPanelOpen, setCreatorPanelOpen] = useState(false);

  const rank = getDetectiveRank(state.xp);
  const solvedCount = allCases.filter((c) => state.cases[c.id]?.solved).length;
  const totalStars = allCases.reduce((acc, c) => acc + (state.cases[c.id]?.stars ?? 0), 0);

  const handleRunTest = async () => {
    soundEngine.playClick();
    setTesting(true);
    setTestResult(null);
    const res = await testAiConnection();
    setTesting(false);
    setTestResult(res);
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-[#05080F]/78 backdrop-blur-[2px]">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 350, damping: 32 }}
        role="dialog"
        aria-modal="true"
        aria-label="پروفایل کارآگاه و تنظیمات"
        className="max-h-[88%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_40px_rgba(3,6,14,0.88)] overflow-hidden"
      >
        <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto mt-3 shrink-0" aria-hidden="true" />

        {/* Modal Header */}
        <div className="px-5 pt-3 pb-3.5 border-b border-[#263450] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <SettingsGearIcon size={20} className="text-[#F59E0B] shrink-0" />
            <h2 className="text-base font-black text-[#F8FAFC] leading-snug">
              پروفایل کارآگاه و تنظیمات
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن تنظیمات"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto noir-scroll p-5 space-y-5">
          {/* Detective Profile Stats Card */}
          <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3.5">
            <div className="flex items-center gap-3">
              <DetectiveAvatarIcon size={50} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-black text-[#F8FAFC] leading-snug break-words">
                  {rank.title}
                </div>
                <div className="text-[11px] font-bold text-[#94A3B8] tabular-nums mt-0.5 leading-snug">
                  {toPersianDigits(rank.currentXp)} / {toPersianDigits(rank.nextThreshold)} امتیاز تا {rank.nextLabel}
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-[#0B101B] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#14B8A6] to-[#F59E0B] transition-all duration-500"
                    style={{
                      width: `${rank.progressPercent > 0 ? Math.max(6, rank.progressPercent) : 0}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="rounded-[14px] bg-[#151D2E] border border-[#263450] py-2 px-1 text-center">
                <div className="text-sm font-black text-[#14B8A6] tabular-nums">
                  {toPersianDigits(solvedCount)}/{toPersianDigits(allCases.length)}
                </div>
                <div className="text-[10px] font-bold text-[#94A3B8]">پرونده حل‌شده</div>
              </div>
              <div className="rounded-[14px] bg-[#151D2E] border border-[#263450] py-2 px-1 text-center">
                <div className="flex items-center justify-center gap-1 text-sm font-black text-[#FBBF24] tabular-nums">
                  <StarIcon size={14} filled />
                  {toPersianDigits(totalStars)}
                </div>
                <div className="text-[10px] font-bold text-[#94A3B8]">ستاره کل</div>
              </div>
              <div className="rounded-[14px] bg-[#151D2E] border border-[#263450] py-2 px-1 text-center">
                <div className="text-sm font-black text-[#F8FAFC] tabular-nums">
                  {toPersianDigits(state.hearts)}/{toPersianDigits(state.maxHearts)}
                </div>
                <div className="text-[10px] font-bold text-[#94A3B8]">لامپ تمرکز</div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 gap-2">
              <span className="text-[11px] font-bold text-[#94A3B8]">وضعیت لامپ‌های تمرکز</span>
              <FocusBulbCapsule hearts={state.hearts} maxHearts={state.maxHearts} size="sm" />
            </div>
          </div>

          {/* Account & Cloud Save Card ("حساب کاربری و ذخیره ابری") */}
          <div
            data-testid="profile-cloud-account-card"
            className={`rounded-[20px] p-4 border space-y-3 ${
              accountSession
                ? 'bg-[#102428] border-[#14B8A6]/55'
                : 'bg-[#1D273D] border-[#2C3E5E]'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <CloudShieldIcon size={42} active={Boolean(accountSession)} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-black text-[#F8FAFC] leading-snug">
                      حساب کاربری و ذخیره ابری
                    </h3>
                    {accountSession && (
                      <span
                        data-testid="cloud-save-active-badge"
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#14B8A6] text-[#0B101B] text-[10px] font-black leading-none shrink-0"
                      >
                        <CheckIcon size={11} />
                        <span>ذخیره ابری فعال</span>
                      </span>
                    )}
                  </div>
                  {accountSession ? (
                    <div className="mt-1 flex items-center gap-2 text-xs font-extrabold text-[#2DD4BF]">
                      <span className="text-[11px] font-bold text-[#94A3B8]">شماره ثبت‌شده:</span>
                      <span
                        dir="ltr"
                        data-testid="masked-account-phone"
                        className="font-mono tracking-wider tabular-nums"
                      >
                        {maskIranianMobile(accountSession.phone)}
                      </span>
                    </div>
                  ) : (
                    <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.65] mt-0.5 break-words">
                      شماره موبایلت رو ثبت کن تا سکه‌ها و پرونده‌هات همیشه امن بمونه.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {accountSession ? (
              <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => {
                    soundEngine.playClick();
                    onSyncCloudNow();
                  }}
                  className="btn-3d btn-3d-mint h-[42px] px-3 rounded-[13px] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <SyncArrowsIcon size={15} className={cloudSyncing ? 'animate-spin' : ''} />
                  <span>{cloudSyncing ? 'در حال همگام‌سازی...' : 'همگام‌سازی الان'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    onLogoutAccount();
                  }}
                  className="btn-3d btn-3d-navy h-[42px] px-3 rounded-[13px] text-xs font-black text-[#FDA4AF] cursor-pointer whitespace-nowrap"
                >
                  خروج از حساب
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {!state.accountLinkBonusClaimed && (
                  <div className="rounded-[13px] bg-[#241E14] border border-[#F59E0B]/40 px-3 py-2 flex items-center gap-2">
                    <GoldMedallionCoinIcon size={18} animated={false} />
                    <span className="text-[11px] font-extrabold text-[#FBBF24]">
                      +{toPersianDigits(ACCOUNT_LINK_BONUS_COINS)} سکه هدیه برای اولین ثبت شماره موبایل
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    onClose();
                    onOpenAccountModal('register');
                  }}
                  className="btn-3d btn-3d-mint w-full h-[44px] px-4 rounded-[14px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>ثبت‌نام یا ورود با شماره موبایل</span>
                </button>
              </div>
            )}
          </div>

          {/* Tutorial Replay Button */}
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
              onOpenTutorial();
            }}
            className="btn-3d btn-3d-navy w-full h-[46px] px-4 rounded-[16px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
          >
            <HeroMagnifierIcon size={18} />
            <span>مشاهده مجدد راهنمای بازی</span>
          </button>

          {/* Audio Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-black text-[#F8FAFC]">
              <SoundIcon size={16} muted={state.audio.masterMuted} className="text-[#14B8A6]" />
              <span>تنظیمات صوتی</span>
            </div>

            {[
              {
                key: 'musicEnabled' as const,
                label: 'موسیقی اتمسفریک و خش وینیل',
                value: state.audio.musicEnabled && !state.audio.masterMuted,
              },
              {
                key: 'sfxEnabled' as const,
                label: 'افکت‌های صوتی (مهر، سکه، لامپ)',
                value: state.audio.sfxEnabled && !state.audio.masterMuted,
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  const next: AudioSettings = {
                    ...state.audio,
                    masterMuted: false,
                    [item.key]: !state.audio[item.key],
                  };
                  onChangeAudio(next);
                  soundEngine.playClick();
                }}
                className="w-full min-h-[46px] rounded-[16px] bg-[#1D273D] border border-[#263450] px-3.5 py-2 flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-xs font-bold text-[#F8FAFC] text-right leading-snug">
                  {item.label}
                </span>
                <span
                  className={`px-3 py-1 rounded-full text-[11px] font-black shrink-0 leading-none ${
                    item.value
                      ? 'bg-[#14B8A6] text-[#0B101B]'
                      : 'bg-[#151D2E] text-[#94A3B8]'
                  }`}
                >
                  {item.value ? 'روشن' : 'خاموش'}
                </span>
              </button>
            ))}
          </div>

          {/* AI Engine Mode (Intact & Working) */}
          <div className="space-y-2.5 pt-2 border-t border-[#263450]">
            <div className="text-xs font-black text-[#F8FAFC]">هسته هوش مصنوعی بازجویی</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onChangeAiMode('live');
                }}
                className={`rounded-[16px] p-3 border text-right transition-all cursor-pointer ${
                  state.aiMode === 'live'
                    ? 'bg-[#11262A] border-[#14B8A6] text-[#F8FAFC]'
                    : 'bg-[#1D273D] border-[#263450] text-[#94A3B8]'
                }`}
              >
                <div className="text-xs font-black leading-snug">هوش مصنوعی آنلاین</div>
                <div className="text-[10px] opacity-80 mt-0.5">Gemini 3.1 Flash-Lite</div>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onChangeAiMode('offline');
                }}
                className={`rounded-[16px] p-3 border text-right transition-all cursor-pointer ${
                  state.aiMode === 'offline'
                    ? 'bg-[#241E14] border-[#F59E0B] text-[#F8FAFC]'
                    : 'bg-[#1D273D] border-[#263450] text-[#94A3B8]'
                }`}
              >
                <div className="text-xs font-black leading-snug">هوشمند آفلاین</div>
                <div className="text-[10px] opacity-80 mt-0.5">ارزیاب سریع داخلی</div>
              </button>
            </div>

            <button
              type="button"
              disabled={testing}
              onClick={handleRunTest}
              className="btn-3d btn-3d-navy w-full h-[44px] px-4 rounded-[14px] text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {testing ? 'در حال بررسی اتصال...' : 'تست اتصال هوش مصنوعی آنلاین'}
            </button>

            {testResult && (
              <div
                role="status"
                className={`rounded-[14px] p-3 text-[11px] leading-[1.7] border font-bold break-words ${
                  testResult.ok
                    ? 'bg-[#11262A] border-[#14B8A6] text-[#2DD4BF]'
                    : 'bg-[#28151D] border-[#F43F5E] text-[#FB7185]'
                }`}
              >
                {testResult.message}
              </div>
            )}
          </div>

          {/* COLLAPSIBLE CREATOR PREVIEW & TEST PANEL ACCORDION */}
          <div className="pt-2 border-t border-[#263450] space-y-2.5">
            <button
              type="button"
              aria-expanded={creatorPanelOpen}
              onClick={() => {
                soundEngine.playClick();
                setCreatorPanelOpen((o) => !o);
              }}
              className="w-full min-h-[46px] rounded-[16px] bg-[#1D273D] border border-[#2C3E5E] px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="text-xs font-black text-[#FBBF24] text-right leading-snug">
                پنل تست آپدیت و دسته‌بندی (ویژه سازنده)
              </span>
              <motion.span
                animate={{ rotate: creatorPanelOpen ? 180 : 0 }}
                transition={{ duration: 0.2 }}
                className="text-[#94A3B8] shrink-0 flex"
              >
                <ChevronDownIcon size={16} />
              </motion.span>
            </button>

            <AnimatePresence initial={false}>
              {creatorPanelOpen && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.22 }}
                  className="overflow-hidden"
                >
                  <div className="rounded-[18px] bg-[#111827] border border-[#263450] p-3.5 space-y-3">
                    {/* Live Segment, Content Version & Ad Status Badges */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-3 py-1.5 rounded-full bg-[#11262A] border border-[#14B8A6]/45 text-[11px] font-black text-[#2DD4BF] leading-none">
                        دسته فعلی: {segmentSnapshot.labelFa}
                      </span>
                      <span className="px-3 py-1.5 rounded-full bg-[#241E14] border border-[#F59E0B]/45 text-[11px] font-black text-[#FBBF24] tabular-nums leading-none">
                        نسخه محتوا: {toPersianDigits(contentVersion)}
                      </span>
                    </div>

                    <div className="rounded-[12px] bg-[#151D2E] border border-[#263450] px-3 py-2 space-y-1 text-[11px] font-bold text-[#94A3B8] leading-snug">
                      <div>{adStatusLabel}</div>
                      <div className="text-[#2DD4BF]/90">{myketBillingStatusLabel}</div>
                    </div>

                    {/* 3 Clean Preview & Simulation Buttons */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          onClose();
                          onPreviewModalA();
                        }}
                        className="btn-3d btn-3d-amber w-full min-h-[42px] px-3.5 py-2 rounded-[13px] text-xs font-black cursor-pointer"
                      >
                        تست باکس تموم‌کرده‌ها
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          onClose();
                          onPreviewModalB();
                        }}
                        className="btn-3d btn-3d-mint w-full min-h-[42px] px-3.5 py-2 rounded-[13px] text-xs font-black cursor-pointer"
                      >
                        تست باکس وسط‌راهی‌ها
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          onToggleSeasonTwoSimulation();
                        }}
                        className="btn-3d btn-3d-navy w-full min-h-[42px] px-3.5 py-2 rounded-[13px] text-xs font-black cursor-pointer"
                      >
                        {seasonTwoUnlocked
                          ? 'بازگردانی فصل ۲ به حالت قفل'
                          : 'شبیه‌سازی باز شدن فصل ۲'}
                      </button>
                    </div>

                    {/* Simulate Successful Myket Payment Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onToggleSimulateMyketPurchase();
                      }}
                      className="w-full min-h-[42px] rounded-[13px] bg-[#151D2E] border border-[#263450] px-3.5 py-2 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[11px] font-bold text-[#F8FAFC] text-right leading-snug">
                        شبیه‌سازی پرداخت موفق مایکت
                      </span>
                      <span
                        className={`px-3 py-1 rounded-full text-[10px] font-black shrink-0 leading-none ${
                          simulateMyketPurchase
                            ? 'bg-[#14B8A6] text-[#0B101B]'
                            : 'bg-[#1D273D] text-[#94A3B8]'
                        }`}
                      >
                        {simulateMyketPurchase ? 'فعال' : 'غیرفعال'}
                      </span>
                    </button>

                    {/* Simulate Ad-Load Failure Toggle */}
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onToggleSimulateAdFailure();
                      }}
                      className="w-full min-h-[42px] rounded-[13px] bg-[#151D2E] border border-[#263450] px-3.5 py-2 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[11px] font-bold text-[#F8FAFC] text-right leading-snug">
                        شبیه‌سازی خطای بارگذاری تبلیغ
                      </span>
                      <span
                        className={`px-3 py-1 rounded-full text-[10px] font-black shrink-0 leading-none ${
                          simulateAdFailure
                            ? 'bg-[#F43F5E] text-[#F8FAFC]'
                            : 'bg-[#1D273D] text-[#94A3B8]'
                        }`}
                      >
                        {simulateAdFailure ? 'فعال' : 'غیرفعال'}
                      </span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Reset Progress */}
          <div className="pt-2 border-t border-[#263450]">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="w-full py-2 text-xs font-bold text-[#FB7185] hover:text-[#F43F5E] cursor-pointer"
              >
                بازنشانی کامل پیشرفت و پرونده‌ها
              </button>
            ) : (
              <div className="rounded-[18px] bg-[#28151D] border border-[#F43F5E]/70 p-3.5 space-y-3">
                <p className="text-xs text-[#FDA4AF] leading-[1.8]">
                  تمام پرونده‌ها، سکه‌ها و امتیازها به حالت اولیه برمی‌گردد. مطمئنی؟
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onResetProgress();
                      onClose();
                    }}
                    className="btn-3d btn-3d-coral flex-1 h-[40px] px-3 rounded-[12px] text-xs font-black cursor-pointer"
                  >
                    بله، بازنشانی کن
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="btn-3d btn-3d-navy flex-1 h-[40px] px-3 rounded-[12px] text-xs font-bold cursor-pointer"
                  >
                    انصراف
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};

/* ==================== STEP-BY-STEP TUTORIAL MODAL ==================== */

const TUTORIAL_STEPS = [
  {
    title: 'زاویه پنهان چیست؟',
    body: 'در هر پرونده فقط «پایان عجیب ماجرا» را می‌بینی. مأموریت تو کشف حقیقت پنهان پشت صحنه با تفکر جانبی است.',
    accent: 'dossier',
  },
  {
    title: 'سؤال‌های بله و خیر بپرس',
    body: 'در بخش «بازجویی» هر پرسش هوشمندانه‌ای بپرسی، بازپرس هوشمند با برچسب‌های بله، خیر، نزدیک شدی یا بی‌ربط پاسخ می‌دهد.',
    accent: 'qa',
  },
  {
    title: 'سرنخ‌های مرحله‌ای با سکه طلایی',
    body: 'هر پرونده ۵ سرنخ کلیدی دارد. با لمس دکمه «سرنخ‌ها» و خرج کردن سکه یا سرنخ رایگان می‌توانی مدارک را یکی‌یکی باز کنی.',
    accent: 'clue',
  },
  {
    title: 'لامپ‌های تمرکز و مهر پرونده',
    body: 'وقتی به اصل ماجرا رسیدی، در بخش «ثبت جواب» توضیحش بده. هر پاسخ اشتباه یک لامپ تمرکز را خاموش می‌کند؛ با جواب درست، پرونده مهر و موم می‌شود!',
    accent: 'verdict',
  },
];

export const TutorialModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [step, setStep] = useState(0);
  const current = TUTORIAL_STEPS[step];

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/82 backdrop-blur-[2px] p-5">
      <motion.div
        initial={{ scale: 0.92, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        role="dialog"
        aria-modal="true"
        aria-label="راهنمای بازی زاویه پنهان"
        className="game-card w-full max-w-[356px] rounded-[26px] p-5 space-y-4 border-[#F59E0B]/45"
      >
        <div className="flex items-center justify-between">
          <span className="px-3 py-1.5 rounded-full bg-[#241E14] text-xs font-black text-[#FBBF24] tabular-nums leading-none">
            آموزش {toPersianDigits(step + 1)} از {toPersianDigits(TUTORIAL_STEPS.length)}
          </span>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن راهنما"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex flex-col items-center text-center py-2 space-y-3">
          <div className="w-[74px] h-[74px] rounded-full bg-[#1D273D] border-2 border-[#2C3E5E] flex items-center justify-center">
            {current.accent === 'dossier' && <HeroMagnifierIcon size={38} />}
            {current.accent === 'qa' && <DetectiveAvatarIcon size={48} />}
            {current.accent === 'clue' && <GoldMedallionCoinIcon size={40} />}
            {current.accent === 'verdict' && <FocusBulbIcon size={40} active />}
          </div>

          <h2 className="text-lg font-black text-[#F8FAFC] leading-snug">{current.title}</h2>
          <p className="text-[13px] leading-[1.8] text-[#94A3B8] break-words">{current.body}</p>
        </div>

        {/* Rounded Step Dots */}
        <div className="flex items-center justify-center gap-2">
          {TUTORIAL_STEPS.map((_, idx) => (
            <span
              key={idx}
              className={`h-2 rounded-full transition-all ${
                idx === step ? 'w-7 bg-[#F59E0B]' : 'w-2 bg-[#263450]'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          {step > 0 && (
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setStep((s) => s - 1);
              }}
              className="btn-3d btn-3d-navy h-[48px] px-4 rounded-[16px] text-xs font-extrabold cursor-pointer"
            >
              قبلی
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              if (step < TUTORIAL_STEPS.length - 1) {
                setStep((s) => s + 1);
              } else {
                onClose();
              }
            }}
            className="btn-3d btn-3d-amber flex-1 h-[48px] px-4 rounded-[16px] text-sm font-black cursor-pointer"
          >
            {step < TUTORIAL_STEPS.length - 1 ? 'مرحله بعد' : 'بزن بریم کارآگاه'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

/* ==================== 15-SECOND REWARDED VIDEO OVERLAY (BROWSER PREVIEW FALLBACK) ==================== */

export interface RewardVideoConfig {
  kind: 'double_chest' | 'daily_ad' | 'heart_refill' | 'wheel_bonus';
  rewardCoins: number;
  rewardHearts: number;
  title: string;
}

export const RewardVideoOverlay: React.FC<{
  config: RewardVideoConfig;
  onComplete: () => void;
  onCancel: (closedEarly: boolean) => void;
}> = ({ config, onComplete, onCancel }) => {
  const DURATION = 15;
  const [secondsLeft, setSecondsLeft] = useState(DURATION);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const t = window.setTimeout(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft]);

  const progress = ((DURATION - secondsLeft) / DURATION) * 100;
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (progress / 100) * circumference;

  const rewardButtonLabel =
    config.kind === 'wheel_bonus'
      ? 'دریافت ۱ چرخش اضافه گردونه'
      : config.rewardCoins > 0
      ? `دریافت ${toPersianDigits(config.rewardCoins)} سکه`
      : `دریافت ${toPersianDigits(config.rewardHearts)} لامپ تمرکز`;

  return (
    <div
      className="absolute inset-0 z-50 flex flex-col justify-between sapphire-backdrop p-5"
      role="dialog"
      aria-modal="true"
      aria-label="ویدیوی جایزه‌دار"
    >
      {/* Top Countdown Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
            <svg className="w-12 h-12 -rotate-90" viewBox="0 0 52 52" aria-hidden="true">
              <circle cx="26" cy="26" r={radius} stroke="#263450" strokeWidth="4" fill="none" />
              <circle
                cx="26"
                cy="26"
                r={radius}
                stroke="#F59E0B"
                strokeWidth="4"
                fill="none"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                strokeLinecap="round"
              />
            </svg>
            <span className="absolute text-xs font-black text-[#F8FAFC] tabular-nums">
              {toPersianDigits(secondsLeft)}
            </span>
          </div>
          <div className="min-w-0">
            <div className="text-xs font-black text-[#F8FAFC]">ویدیوی جایزه‌دار</div>
            <div className="text-[11px] text-[#94A3B8] leading-snug">
              {secondsLeft > 0
                ? `${toPersianDigits(secondsLeft)} ثانیه تا دریافت جایزه`
                : 'جایزه آماده برداشت است!'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            soundEngine.playClick();
            onCancel(secondsLeft > 0);
          }}
          className="h-[36px] px-3.5 rounded-full bg-[#151D2E] border border-[#263450] text-xs font-bold text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap shrink-0"
        >
          {secondsLeft > 0 ? 'بستن زودهنگام' : 'بستن'}
        </button>
      </div>

      {/* Center Promo Showcase Card */}
      <div className="game-card rounded-[24px] p-6 text-center space-y-4 border-[#14B8A6]/45">
        <div className="flex justify-center">
          <ClapperboardIcon size={64} />
        </div>
        <div className="space-y-2">
          <span className="inline-block px-3.5 py-1 rounded-full bg-[#11262A] text-[11px] font-black text-[#2DD4BF]">
            نمایش ویژه زاویه پنهان
          </span>
          <h3 className="text-lg font-black text-[#F8FAFC] leading-snug break-words">
            {config.title}
          </h3>
          <p className="text-xs leading-[1.8] text-[#94A3B8] break-words">
            با حل پرونده‌های فصل اول «سایه‌های شهر»، سکه طلایی و امتیاز کارآگاهی جمع کن و تجهیزاتت را در فروشگاه ارتقا بده.
          </p>
        </div>

        <div className="w-full h-2.5 rounded-full bg-[#0B101B] border border-[#263450] overflow-hidden p-0.5">
          <div
            className="h-full rounded-full bg-gradient-to-l from-[#F59E0B] to-[#14B8A6] transition-all duration-1000 ease-linear"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Bottom Claim Button */}
      <button
        type="button"
        disabled={secondsLeft > 0}
        onClick={() => {
          soundEngine.playCoinClink();
          onComplete();
        }}
        className={`w-full h-[54px] px-4 rounded-[18px] text-sm font-black flex items-center justify-center gap-2 ${
          secondsLeft <= 0
            ? 'btn-3d btn-3d-amber sheen-sweep cursor-pointer'
            : 'bg-[#151D2E] text-[#64748B] border border-[#263450] cursor-not-allowed'
        }`}
      >
        {secondsLeft <= 0 ? (
          <>
            <CheckIcon size={18} />
            <span>{rewardButtonLabel}</span>
          </>
        ) : (
          <span>لطفاً تا پایان تایمر صبر کن...</span>
        )}
      </button>
    </div>
  );
};

