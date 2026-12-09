/**
 * Settings screen («تنظیمات»): sound, music, notifications, motion, account shortcut, about.
 * Bottom sheet in the same visual language as the profile sheet (sapphire navy cards,
 * mint/amber accents, Vazirmatn, RTL). No new colours.
 */
import React from 'react';
import { motion } from 'motion/react';
import type { AudioSettings } from '../types/game';
import type { CloudAccountSession } from '../services/cloudAccount';
import { maskEmail } from '../services/cloudAccount';
import { toPersianDigits } from '../logic/gameRules';
import { type DeviceSettings, clampVolume, volumePercent } from '../logic/settings';
import {
  BellIcon,
  ChevronLeftIcon,
  CloseIcon,
  CloudShieldIcon,
  HeroMagnifierIcon,
  SettingsGearIcon,
  SoundIcon,
  SparkleBadgeIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

export const PRIVACY_URL = 'https://zaviye-penhan-site.hh09981960321.workers.dev/privacy';
export const TERMS_URL = 'https://zaviye-penhan-site.hh09981960321.workers.dev/terms';

async function openExternal(url: string): Promise<void> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      return;
    }
  } catch {
    // fall back to a new tab
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/* ------------------------------------------------------------------ small parts */

const Switch: React.FC<{ on: boolean; disabled?: boolean }> = ({ on, disabled }) => (
  <span
    aria-hidden="true"
    className={`relative inline-flex w-[46px] h-[26px] shrink-0 rounded-full border transition-colors ${
      on ? 'bg-[#14B8A6] border-[#14B8A6]' : 'bg-[#0B101B] border-[#263450]'
    } ${disabled ? 'opacity-45' : ''}`}
  >
    <span
      className={`absolute top-[2px] w-[20px] h-[20px] rounded-full shadow-[0_2px_4px_rgba(3,6,14,0.5)] transition-all ${
        on ? 'right-[22px] bg-[#F8FAFC]' : 'right-[2px] bg-[#94A3B8]'
      }`}
    />
  </span>
);

interface ToggleRowProps {
  label: string;
  hint?: string;
  on: boolean;
  disabled?: boolean;
  testId?: string;
  onToggle: () => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, hint, on, disabled, testId, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    data-testid={testId}
    onClick={() => {
      onToggle();
      soundEngine.playClick();
    }}
    className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-right cursor-pointer disabled:cursor-default"
  >
    <span className="min-w-0 flex-1">
      <span className={`block text-xs font-black leading-snug ${disabled ? 'text-[#64748B]' : 'text-[#F8FAFC]'}`}>
        {label}
      </span>
      {hint && (
        <span className="block text-[10.5px] font-bold text-[#94A3B8] leading-[1.6] mt-0.5 break-words">{hint}</span>
      )}
    </span>
    <Switch on={on} disabled={disabled} />
  </button>
);

const Section: React.FC<{ icon: React.ReactNode; title: string; children: React.ReactNode }> = ({
  icon,
  title,
  children,
}) => (
  <section className="space-y-2">
    <h3 className="flex items-center gap-2 px-1 text-xs font-black text-[#F8FAFC]">
      {icon}
      <span>{title}</span>
    </h3>
    <div className="rounded-[18px] bg-[#1D273D] border border-[#263450] divide-y divide-[#263450] overflow-hidden">
      {children}
    </div>
  </section>
);

const LinkRow: React.FC<{ label: string; value?: string; testId?: string; onClick?: () => void }> = ({
  label,
  value,
  testId,
  onClick,
}) => {
  const content = (
    <>
      <span className="text-xs font-bold text-[#F8FAFC] leading-snug min-w-0 flex-1 text-right">{label}</span>
      {value !== undefined ? (
        <span dir="ltr" className="text-[11px] font-black text-[#94A3B8] tabular-nums shrink-0">
          {value}
        </span>
      ) : (
        <ChevronLeftIcon size={16} className="text-[#64748B]" />
      )}
    </>
  );
  if (!onClick) {
    return (
      <div data-testid={testId} className="min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-3">
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        soundEngine.playClick();
        onClick();
      }}
      className="w-full min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#222E47]"
    >
      {content}
    </button>
  );
};

/* ------------------------------------------------------------------ modal */

interface SettingsModalProps {
  audio: AudioSettings;
  device: DeviceSettings;
  accountSession: CloudAccountSession | null;
  appVersion: string;
  onChangeAudio: (next: AudioSettings) => void;
  onChangeDevice: (patch: Partial<DeviceSettings>) => void;
  onOpenAccount: () => void;
  onOpenProfile: () => void;
  onOpenTutorial: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  audio,
  device,
  accountSession,
  appVersion,
  onChangeAudio,
  onChangeDevice,
  onOpenAccount,
  onOpenProfile,
  onOpenTutorial,
  onClose,
}) => {
  const sfxOn = audio.sfxEnabled && !audio.masterMuted;
  const musicOn = audio.musicEnabled && !audio.masterMuted;
  const pct = volumePercent(device.musicVolume);

  const toggleAudio = (key: 'sfxEnabled' | 'musicEnabled') => {
    const current = key === 'sfxEnabled' ? sfxOn : musicOn;
    onChangeAudio({ ...audio, masterMuted: false, [key]: !current });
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
        aria-label="تنظیمات"
        data-testid="settings-modal"
        className="max-h-[88%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_40px_rgba(3,6,14,0.88)] overflow-hidden"
      >
        <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto mt-3 shrink-0" aria-hidden="true" />

        <div className="px-5 pt-3 pb-3.5 border-b border-[#263450] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SettingsGearIcon size={20} className="text-[#F59E0B] shrink-0" />
            <h2 className="text-base font-black text-[#F8FAFC] leading-snug">تنظیمات</h2>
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
          {/* SOUND & MUSIC */}
          <Section icon={<SoundIcon size={16} muted={!sfxOn && !musicOn} className="text-[#14B8A6]" />} title="صدا و موسیقی">
            <ToggleRow
              label="افکت‌های صوتی"
              hint="مهر، سکه، لامپ و کلیک دکمه‌ها"
              on={sfxOn}
              testId="settings-sfx"
              onToggle={() => toggleAudio('sfxEnabled')}
            />
            <ToggleRow
              label="موسیقی پس‌زمینه"
              hint="آهنگ آرام و رازآلود زیر متن پرونده‌ها"
              on={musicOn}
              testId="settings-music"
              onToggle={() => toggleAudio('musicEnabled')}
            />
            <div className="px-3.5 pt-2.5 pb-2">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="settings-music-volume"
                  className={`text-xs font-black ${musicOn ? 'text-[#F8FAFC]' : 'text-[#64748B]'}`}
                >
                  بلندی موسیقی
                </label>
                <span className="text-[11px] font-black text-[#2DD4BF] tabular-nums">
                  {toPersianDigits(pct)}٪
                </span>
              </div>
              <input
                id="settings-music-volume"
                data-testid="settings-music-volume"
                type="range"
                min={0}
                max={100}
                step={5}
                value={pct}
                disabled={!musicOn}
                aria-valuetext={`${toPersianDigits(pct)} درصد`}
                onChange={(e) => onChangeDevice({ musicVolume: clampVolume(Number(e.target.value) / 100) })}
                className="zp-range w-full mt-1.5"
                style={{ ['--zp-fill' as string]: `${pct}%` }}
              />
            </div>
            <ToggleRow
              label="آرام‌تر هنگام خواندن پرونده"
              hint="موسیقی در صفحه بازجویی کمی پایین می‌آید"
              on={device.duckMusicWhileReading}
              disabled={!musicOn}
              testId="settings-duck"
              onToggle={() => onChangeDevice({ duckMusicWhileReading: !device.duckMusicWhileReading })}
            />
          </Section>

          {/* NOTIFICATIONS */}
          <Section icon={<BellIcon size={16} className="text-[#FBBF24]" />} title="اعلان‌ها">
            <ToggleRow
              label="اعلان‌های گوشی"
              hint="خبر پرونده‌های تازه و یادآوری پرونده نیمه‌کاره"
              on={device.phoneNotifications}
              testId="settings-phone-notifications"
              onToggle={() => onChangeDevice({ phoneNotifications: !device.phoneNotifications })}
            />
            <ToggleRow
              label="پیش‌نمایش پیام‌های تازه"
              hint="نمایش کوتاه پیام جدید صندوق بالای صفحه"
              on={device.inboxPreview}
              testId="settings-inbox-preview"
              onToggle={() => onChangeDevice({ inboxPreview: !device.inboxPreview })}
            />
          </Section>

          {/* DISPLAY */}
          <Section icon={<SparkleBadgeIcon size={16} />} title="نمایش">
            <ToggleRow
              label="کاهش حرکت و انیمیشن"
              hint="حرکت‌ها به محو شدن ساده تبدیل می‌شوند"
              on={device.reduceMotion}
              testId="settings-reduce-motion"
              onToggle={() => onChangeDevice({ reduceMotion: !device.reduceMotion })}
            />
          </Section>

          {/* ACCOUNT */}
          <Section icon={<CloudShieldIcon size={18} active={Boolean(accountSession)} />} title="حساب کاربری">
            {accountSession ? (
              <button
                type="button"
                data-testid="settings-account"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenProfile();
                }}
                className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#222E47]"
              >
                <span className="min-w-0 flex-1 text-right">
                  <span className="block text-xs font-black text-[#2DD4BF] leading-snug">ذخیره ابری فعال است</span>
                  <span dir="ltr" className="block text-[11px] font-bold text-[#94A3B8] font-mono tracking-wider truncate mt-0.5 text-right">
                    {maskEmail(accountSession.email)}
                  </span>
                </span>
                <ChevronLeftIcon size={16} className="text-[#64748B]" />
              </button>
            ) : (
              <div className="px-3.5 py-3 space-y-2.5">
                <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.65] break-words">
                  هنوز وارد نشده‌ای؛ با حساب گوگل، سکه‌ها و پرونده‌هات امن می‌مونه.
                </p>
                <button
                  type="button"
                  data-testid="settings-account"
                  onClick={() => {
                    soundEngine.playClick();
                    onOpenAccount();
                  }}
                  className="btn-3d btn-3d-mint w-full h-[42px] px-4 rounded-[14px] text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
                >
                  ورود با حساب گوگل
                </button>
              </div>
            )}
          </Section>

          {/* ABOUT */}
          <Section icon={<HeroMagnifierIcon size={16} />} title="درباره بازی">
            <LinkRow label="راهنمای بازی" testId="settings-tutorial" onClick={onOpenTutorial} />
            <LinkRow label="حریم خصوصی" testId="settings-privacy" onClick={() => void openExternal(PRIVACY_URL)} />
            <LinkRow label="شرایط استفاده" testId="settings-terms" onClick={() => void openExternal(TERMS_URL)} />
            <LinkRow label="نسخه بازی" testId="settings-version" value={appVersion || '—'} />
          </Section>
        </div>
      </motion.div>
    </div>
  );
};
