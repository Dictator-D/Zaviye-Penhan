import React, { useState } from 'react';
import { toPersianDigits } from '../logic/gameRules';
import { soundEngine } from '../audio/soundEngine';
import { CloudShieldIcon, GiftBoxIcon } from './icons/DetectiveIcons';

const TelegramPlaneIcon: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
    <path d="M21 4.5 2.9 11.4c-.8.3-.8 1.4 0 1.7l4.4 1.5 1.7 5.3c.2.7 1.1.9 1.6.4l2.5-2.4 4.5 3.3c.6.4 1.4.1 1.6-.6L22.2 5.6c.2-.8-.5-1.4-1.2-1.1Z" fill="currentColor" opacity=".9" />
    <path d="m8 14.4 9.3-6.6-7.2 8" stroke="#0F172A" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * Shop «کد هدیه» + «جایزه کانال تلگرام» cards (v1.3.0). Same card language as the referral card
 * in ShopTab (game-card 22px, #1D273D inputs, btn-3d buttons). The Telegram card renders only
 * when the server config enables it.
 */
export interface RewardsCardProps {
  signedIn: boolean;
  telegram: { enabled: boolean; channel?: string; reward?: number };
  telegramClaimed: boolean;
  onSignIn: () => void;
  onRedeemGiftCode: (code: string) => Promise<{ ok: boolean; message: string }>;
  onJoinChannel: () => void;
  onClaimChannelReward: () => Promise<{ ok: boolean; message: string }>;
}

export const RewardsCard: React.FC<RewardsCardProps> = ({
  signedIn,
  telegram,
  telegramClaimed,
  onSignIn,
  onRedeemGiftCode,
  onJoinChannel,
  onClaimChannelReward,
}) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgFeedback, setTgFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!signedIn) {
      onSignIn();
      return;
    }
    setBusy(true);
    const res = await onRedeemGiftCode(code);
    setBusy(false);
    if (res.ok) setCode('');
    else soundEngine.playWrongBuzz();
    setFeedback({ ok: res.ok, text: res.message });
  };

  const claim = async () => {
    if (tgBusy) return;
    soundEngine.playClick();
    if (!signedIn) {
      onSignIn();
      return;
    }
    setTgBusy(true);
    const res = await onClaimChannelReward();
    setTgBusy(false);
    if (!res.ok) soundEngine.playWrongBuzz();
    setTgFeedback({ ok: res.ok, text: res.message });
  };

  return (
    <>
      {/* GIFT CODE CARD */}
      <section className="game-card rounded-[22px] p-[18px] space-y-3" data-testid="gift-code-card">
        <div className="flex items-start gap-3">
          <GiftBoxIcon size={44} />
          <div className="min-w-0">
            <h2 className="text-sm font-black text-[#F8FAFC]">کد هدیه</h2>
            <p className="text-[11px] leading-5 text-[#94A3B8] mt-0.5">
              کدهای هدیه را از کانال و رویدادهای بازی بگیر و این‌جا ثبت کن تا سکه‌اش به حسابت واریز شود.
            </p>
          </div>
        </div>

        {!signedIn && (
          <div className="flex items-start gap-2 rounded-[14px] bg-[#1D273D] border border-[#263450] px-3 py-2.5">
            <CloudShieldIcon size={20} />
            <p className="text-[10.5px] leading-5 font-bold text-[#CBD5E1]">
              کد هدیه فقط با ورود با حساب گوگل ثبت می‌شود تا سکه‌هایت روی سرور امن بمانند و با عوض کردن گوشی از دست نروند.
            </p>
          </div>
        )}

        <form onSubmit={submit} className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              id="server-gift-code-input"
              type="text"
              dir={signedIn ? 'ltr' : 'rtl'}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              disabled={!signedIn}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={signedIn ? 'ZP-XXXX-XXXX-XXXX' : 'اول وارد حساب شو'}
              aria-label="کد هدیه"
              className={`flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#1D273D] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70 text-center disabled:opacity-60 ${signedIn ? 'font-mono tracking-wider' : ''}`}
            />
            <button
              type="submit"
              disabled={busy || (signedIn && !code.trim())}
              className={`btn-3d ${signedIn ? 'btn-3d-mint' : 'btn-3d-amber'} h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65`}
            >
              {signedIn ? (busy ? 'در حال ثبت...' : 'ثبت کد') : 'ورود با گوگل'}
            </button>
          </div>
          {feedback && (
            <p role="status" className={`text-[11px] font-bold ${feedback.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
              {feedback.text}
            </p>
          )}
        </form>
      </section>

      {/* TELEGRAM CHANNEL REWARD (server-enabled only) */}
      {telegram.enabled && (
        <section className="game-card rounded-[22px] p-[18px] space-y-3" data-testid="telegram-reward-card">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 shrink-0 rounded-[14px] bg-[#229ED9]/15 border border-[#229ED9]/40 flex items-center justify-center text-[#38BDF8]">
              <TelegramPlaneIcon size={22} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-[#F8FAFC]">
                عضویت در کانال تلگرام{' '}
                <span className="text-[#FBBF24] tabular-nums">(+{toPersianDigits(telegram.reward ?? 100)} سکه)</span>
              </h2>
              <p className="text-[11px] leading-5 text-[#94A3B8] mt-0.5">
                عضو کانال شو، بعد «دریافت جایزه» را بزن و در ربات «Start» را بزن تا حسابت وصل شود؛ دوباره که برگشتی، جایزه را بگیر. هر حساب فقط یک بار.
              </p>
            </div>
          </div>

          {telegramClaimed ? (
            <p className="text-[11px] font-bold text-[#2DD4BF]" role="status">
              جایزه عضویت کانال را گرفته‌ای؛ ممنون که همراه مایی!
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onJoinChannel();
                }}
                className="btn-3d btn-3d-amber h-[44px] px-3 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer"
              >
                عضویت در کانال
              </button>
              <button
                type="button"
                disabled={tgBusy}
                onClick={claim}
                className="btn-3d btn-3d-mint h-[44px] px-3 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
              >
                {tgBusy ? 'در حال بررسی...' : signedIn ? 'دریافت جایزه' : 'ورود و دریافت'}
              </button>
            </div>
          )}
          {tgFeedback && !telegramClaimed && (
            <p role="status" className={`text-[11px] font-bold leading-5 ${tgFeedback.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
              {tgFeedback.text}
            </p>
          )}
        </section>
      )}
    </>
  );
};
