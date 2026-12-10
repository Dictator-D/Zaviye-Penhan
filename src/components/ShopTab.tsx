import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { DETECTIVE_GEAR_ITEMS, type DetectiveGearItem } from '../data/cases';
import {
  MAX_DAILY_VIDEOS,
  formatCountdown,
  getDailyChestReward,
  toPersianDigits,
} from '../logic/gameRules';
import {
  getLuckyWheelRemainingMs,
  isLuckyWheelReady,
} from '../logic/luckyWheel';
import type { AdPlacementKey } from '../services/adManager';
import {
  MYKET_COIN_BUNDLES,
  type MyketProductKey,
} from '../services/myketBilling';
import type { PlayerState } from '../types/game';
import {
  CheckIcon,
  ClapperboardIcon,
  ClueVoucherIcon,
  CoinBundleTierIcon,
  CoinStackIcon,
  CopyIcon,
  FocusBulbIcon,
  GiftBoxIcon,
  GoldMedallionCoinIcon,
  LuckyWheelEmblemIcon,
  MyketShieldIcon,
  TreasureChestIcon,
  WheelTicketIcon,
} from './icons/DetectiveIcons';
import { RollingNumber } from './RollingNumber';
import { soundEngine } from '../audio/soundEngine';

interface ShopTabProps {
  state: PlayerState;
  adLoadingPlacement: AdPlacementKey | null;
  purchasingBundleKey: MyketProductKey | null;
  /** true while the server confirms a paid purchase's receipt */
  purchaseVerifying?: boolean;
  /** 1.3.3: packs with a paid purchase still waiting for the server */
  pendingSkus?: string[];
  onStartRewardVideo: (kind: 'double_chest' | 'daily_ad') => void;
  inviteCode: string;
  onRedeemReferralCode: (code: string) => Promise<{ ok: boolean; message: string }>;
  onSimulateInviteShare: () => void;
  onOpenLuckyWheel: () => void;
  onPurchaseGear: (itemId: DetectiveGearItem['id']) => void;
  onPurchaseCoinBundle: (productKey: MyketProductKey) => void;
  /** v1.3.0: gift code + Telegram reward cards, rendered after the referral card */
  rewardsSlot?: React.ReactNode;
}

export const ShopTab: React.FC<ShopTabProps> = ({
  state,
  adLoadingPlacement,
  purchasingBundleKey,
  purchaseVerifying = false,
  pendingSkus = [],
  onStartRewardVideo,
  inviteCode,
  onRedeemReferralCode,
  onSimulateInviteShare,
  onOpenLuckyWheel,
  onPurchaseGear,
  onPurchaseCoinBundle,
  rewardsSlot,
}) => {
  const [codeInput, setCodeInput] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const todayChestReward = getDailyChestReward(state.dailyChest.currentDay);
  const videosRemaining = Math.max(0, MAX_DAILY_VIDEOS - state.dailyVideoWatched);
  const wheelReady = isLuckyWheelReady(state.luckyWheelNextSpinAt, nowMs);
  const wheelCountdown = formatCountdown(
    getLuckyWheelRemainingMs(state.luckyWheelNextSpinAt, nowMs)
  );

  const handleCopyCode = () => {
    soundEngine.playClick();
    if (navigator.clipboard) {
      if (!inviteCode) return;
      navigator.clipboard.writeText(inviteCode).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (redeeming) return;
    setRedeeming(true);
    const res = await onRedeemReferralCode(codeInput);
    setRedeeming(false);
    if (res.ok) {
      setCodeInput('');
    } else {
      soundEngine.playWrongBuzz();
    }
    setFeedback({ ok: res.ok, text: res.message });
  };

  const renderGearIcon = (item: DetectiveGearItem) => {
    if (item.id === 'focus-refill-5') return <FocusBulbIcon size={30} active />;
    if (item.id === 'clue-pack-3') return <ClueVoucherIcon size={32} />;
    if (item.id === 'wheel-ticket-1') return <WheelTicketIcon size={32} />;
    return (
      <div className="flex items-center -space-x-2">
        <ClueVoucherIcon size={26} />
        <FocusBulbIcon size={26} active />
      </div>
    );
  };

  const isDailyAdLoading = adLoadingPlacement === 'rewarded_shop_coins';
  const isDoubleChestLoading = adLoadingPlacement === 'rewarded_double_chest';

  return (
    <div className="flex-1 overflow-y-auto noir-scroll px-4 pt-4 pb-[135px] space-y-4">
      {/* 1. TOP HERO GOLD VAULT CARD + OWNED GEAR INVENTORY STRIP */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.26 }}
        className="game-card rounded-[24px] p-5 bg-gradient-to-l from-[#241E14] via-[#1A1C26] to-[#151D2E] border-[#F59E0B]/40 space-y-3.5"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <CoinStackIcon size={60} />
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-[#FBBF24]">خزانه سکه‌های کارآگاه</div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <RollingNumber
                value={state.coins}
                className="text-4xl font-black text-[#F8FAFC] leading-none"
              />
              <span className="text-xs font-extrabold text-[#94A3B8]">سکه</span>
            </div>
            <div className="text-[11px] text-[#94A3B8] mt-1.5">
              برای خرید تجهیزات کارآگاهی، سرنخ‌ها و گردونه شانس
            </div>
          </div>
        </div>

        {/* Owned Vouchers & Tickets Strip */}
        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#263450]/80">
          <div className="rounded-[14px] bg-[#151D2E]/90 border border-[#263450] px-3 py-2 flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#94A3B8]">سرنخ رایگان</span>
            <span className="flex items-center gap-1 text-xs font-black text-[#2DD4BF] tabular-nums">
              <ClueVoucherIcon size={18} />
              {toPersianDigits(state.freeClueVouchers)}
            </span>
          </div>
          <div className="rounded-[14px] bg-[#151D2E]/90 border border-[#263450] px-3 py-2 flex items-center justify-between">
            <span className="text-[11px] font-bold text-[#94A3B8]">بلیت گردونه</span>
            <span className="flex items-center gap-1 text-xs font-black text-[#FBBF24] tabular-nums">
              <WheelTicketIcon size={18} />
              {toPersianDigits(state.bonusWheelTickets)}
            </span>
          </div>
        </div>
      </motion.section>

      {/* 2. COMPACT TACTILE LUCKY WHEEL BANNER ("گردونه شانس کارآگاهی") */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, delay: 0.04 }}
        className={`game-card rounded-[22px] p-4 flex items-center justify-between gap-3 ${
          wheelReady
            ? 'border-[#F59E0B]/55 bg-gradient-to-l from-[#241E14]/90 via-[#151D2E] to-[#151D2E]'
            : ''
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <LuckyWheelEmblemIcon size={46} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-[13px] font-black text-[#F8FAFC] leading-snug">
                گردونه شانس کارآگاهی
              </h2>
              {wheelReady && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#14B8A6] text-[#0B101B] text-[9.5px] font-black shrink-0 leading-none">
                  آماده!
                </span>
              )}
            </div>
            <p className="text-[11px] font-bold text-[#94A3B8] mt-1 tabular-nums leading-[1.6] break-words">
              {wheelReady
                ? 'چرخش رایگان برای سکه، سرنخ و جک‌پات'
                : `چرخش رایگان بعدی: ${wheelCountdown}`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            soundEngine.playClick();
            onOpenLuckyWheel();
          }}
          className="btn-3d btn-3d-amber h-[40px] px-3.5 rounded-[13px] text-[11px] font-black whitespace-nowrap cursor-pointer shrink-0"
        >
          ورود به گردونه
        </button>
      </motion.section>

      {/* 3. 2-COLUMN FREE COINS ROW (Rewarded Video + Double Chest — routed via Unified Ad Manager) */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-black text-[#F8FAFC] px-1">سکه رایگان</h2>
        <div className="grid grid-cols-2 gap-3">
          {/* Card 1: Rewarded Video (+30 coins, 5/day) */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            disabled={videosRemaining <= 0 || isDailyAdLoading}
            onClick={() => {
              soundEngine.playClick();
              onStartRewardVideo('daily_ad');
            }}
            className="game-card min-h-[150px] rounded-[20px] p-3.5 flex flex-col items-center justify-between gap-2.5 text-center cursor-pointer disabled:opacity-55"
          >
            <ClapperboardIcon size={38} />
            <div>
              <div className="text-xs font-black text-[#F8FAFC] leading-snug">ویدیوی جایزه‌دار</div>
              <div className="flex items-center justify-center gap-1 mt-1.5">
                {Array.from({ length: MAX_DAILY_VIDEOS }).map((_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 w-4 rounded-full ${
                      i < state.dailyVideoWatched ? 'bg-[#14B8A6]' : 'bg-[#263450]'
                    }`}
                  />
                ))}
              </div>
            </div>
            <span className="btn-3d btn-3d-amber w-full min-h-[34px] px-3 py-1 rounded-[11px] flex items-center justify-center gap-1 text-[10.5px] font-black tabular-nums leading-snug">
              {isDailyAdLoading ? (
                <span>در حال آماده‌سازی...</span>
              ) : (
                <>
                  <GoldMedallionCoinIcon size={14} animated={false} />
                  <span>{videosRemaining > 0 ? '+۳۰ سکه' : 'تکمیل شد'}</span>
                </>
              )}
            </span>
          </motion.button>

          {/* Card 2: Double Daily Chest */}
          <motion.button
            type="button"
            whileTap={state.dailyChest.doubledToday ? undefined : { scale: 0.97 }}
            disabled={state.dailyChest.doubledToday || isDoubleChestLoading}
            onClick={() => {
              soundEngine.playClick();
              onStartRewardVideo('double_chest');
            }}
            className={`game-card min-h-[150px] rounded-[20px] p-3.5 flex flex-col items-center justify-between gap-2.5 text-center ${
              state.dailyChest.doubledToday ? 'cursor-default opacity-80' : 'cursor-pointer'
            }`}
          >
            <TreasureChestIcon size={40} open={state.dailyChest.doubledToday} />
            <div>
              <div className="text-xs font-black text-[#F8FAFC] leading-snug">دو برابر صندوق</div>
              <div className="text-[10.5px] font-bold text-[#94A3B8] mt-0.5 leading-snug">
                {state.dailyChest.doubledToday ? 'امروز استفاده شد' : 'پاداش سریع روزانه'}
              </div>
            </div>
            {state.dailyChest.doubledToday ? (
              <span className="w-full min-h-[34px] px-3 py-1 rounded-[11px] bg-[#1A2336] border border-[#263450] text-[#64748B] flex items-center justify-center gap-1 text-[11px] font-extrabold">
                <CheckIcon size={13} className="text-[#64748B]" />
                <span>دریافت شد</span>
              </span>
            ) : (
              <span className="btn-3d btn-3d-mint w-full min-h-[34px] px-3 py-1 rounded-[11px] flex items-center justify-center gap-1 text-[10.5px] font-black tabular-nums leading-snug">
                {isDoubleChestLoading ? (
                  <span>در حال آماده‌سازی...</span>
                ) : (
                  <>
                    <GoldMedallionCoinIcon size={14} animated={false} />
                    <span>+{toPersianDigits(todayChestReward)} سکه</span>
                  </>
                )}
              </span>
            )}
          </motion.button>
        </div>
      </section>

      {/* 4. REAL IN-GAME COIN SHOP: تجهیزات کارآگاهی (MYKET-SAFE, ZERO TOMAN / ZERO DEMO) */}
      <section className="space-y-2.5" aria-label="تجهیزات کارآگاهی">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-black text-[#F8FAFC]">تجهیزات کارآگاهی</h2>
          <span className="text-[10px] font-extrabold text-[#14B8A6]">خرید با سکه بازی</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {DETECTIVE_GEAR_ITEMS.map((item) => {
            const canAfford = state.coins >= item.coinPrice;
            return (
              <div
                key={item.id}
                className="game-card rounded-[20px] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="px-3 py-1 rounded-full bg-[#241E14] border border-[#F59E0B]/40 text-[10px] font-black text-[#FBBF24] leading-none">
                      {item.badge}
                    </span>
                    {renderGearIcon(item)}
                  </div>

                  <div>
                    <h3 className="text-xs font-black text-[#F8FAFC] leading-[1.45] break-words">
                      {item.title}
                    </h3>
                    <p className="mt-1 text-[11px] leading-[1.7] text-[#94A3B8] break-words">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    onPurchaseGear(item.id);
                  }}
                  className={`btn-3d w-full h-[40px] px-3 rounded-[12px] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer tabular-nums whitespace-nowrap ${
                    item.accent === 'mint' ? 'btn-3d-mint' : 'btn-3d-amber'
                  } ${!canAfford ? 'opacity-70' : ''}`}
                >
                  <GoldMedallionCoinIcon size={15} animated={false} />
                  <span>{toPersianDigits(item.coinPrice)} سکه</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4B. REAL-MONEY COIN BUNDLES (UNIFIED MYKET IN-APP BILLING BRIDGE) */}
      <section className="space-y-2.5" aria-label="بسته‌های سکه (پرداخت امن مایکت)">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <MyketShieldIcon size={18} />
            <h2 className="text-sm font-black text-[#F8FAFC] leading-snug">
              بسته‌های سکه (پرداخت امن مایکت)
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {MYKET_COIN_BUNDLES.map((bundle) => {
            const isLoading = purchasingBundleKey === bundle.productKey;
            const anyLoading = purchasingBundleKey !== null;
            const badgeStyle =
              bundle.badge === 'پرفروش'
                ? 'bg-[#F59E0B] text-[#0B101B]'
                : bundle.badge === 'ارزشمند'
                ? 'bg-[#14B8A6] text-[#0B101B]'
                : 'bg-[#241E14] border border-[#F59E0B]/45 text-[#FBBF24]';

            return (
              <div
                key={bundle.productKey}
                data-testid={`myket-bundle-${bundle.productKey}`}
                className={`game-card rounded-[20px] p-3.5 flex flex-col justify-between gap-3 ${
                  bundle.badge === 'پرفروش'
                    ? 'border-[#F59E0B]/55 bg-gradient-to-b from-[#231E15]/80 to-[#151D2E]'
                    : bundle.badge === 'ارزشمند'
                    ? 'border-[#14B8A6]/45 bg-gradient-to-b from-[#112429]/75 to-[#151D2E]'
                    : ''
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-1.5 min-h-[24px]">
                    {bundle.badge ? (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-black leading-none shrink-0 ${badgeStyle}`}
                      >
                        {bundle.badge}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-[#1D273D] border border-[#263450] text-[10px] font-extrabold text-[#94A3B8] leading-none shrink-0">
                        اقتصادی
                      </span>
                    )}
                    <CoinBundleTierIcon tier={bundle.tier} size={42} />
                  </div>

                  <div>
                    <h3 className="text-xs font-black text-[#F8FAFC] leading-snug break-words">
                      {bundle.title}
                    </h3>
                    <div className="mt-1 inline-flex items-center gap-1 text-[13px] font-black text-[#FBBF24] tabular-nums">
                      <GoldMedallionCoinIcon size={15} animated={false} />
                      <span>{bundle.coinsLabelFa}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={anyLoading}
                  onClick={() => {
                    soundEngine.playClick();
                    onPurchaseCoinBundle(bundle.productKey);
                  }}
                  className={`btn-3d w-full min-h-[40px] px-2.5 py-1.5 rounded-[12px] text-[11px] font-black flex items-center justify-center text-center cursor-pointer tabular-nums disabled:opacity-65 ${
                    bundle.badge === 'ارزشمند' ? 'btn-3d-mint' : 'btn-3d-amber'
                  }`}
                >
                  {isLoading ? (
                    <span className="text-[10px] leading-tight">
                      {purchaseVerifying ? 'در حال بررسی…' : 'در حال اتصال به درگاه مایکت...'}
                    </span>
                  ) : pendingSkus.includes(bundle.productKey) ? (
                    <span className="text-[10px] leading-tight">در حال بررسی…</span>
                  ) : (
                    <span className="whitespace-nowrap">{bundle.priceLabelFa}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. COMPACT REFERRAL CARD (radius 22px, padding 18px) */}
      <section className="game-card rounded-[22px] p-[18px] space-y-3.5">
        <div className="flex items-start gap-3">
          <GiftBoxIcon size={44} />
          <div className="min-w-0">
            <h2 className="text-sm font-black text-[#F8FAFC]">دعوت از دوستان</h2>
            <p className="text-[11px] leading-5 text-[#94A3B8] mt-0.5">
              کد دعوتت را بفرست؛ دوستت با ثبت کدت ۸۰ سکه می‌گیرد و وقتی اولین پرونده‌اش را حل کرد، تو هم ۸۰ سکه می‌گیری!
            </p>
          </div>
        </div>

        {/* Copyable Code (FSB3TQ) + Chunky Amber "ارسال دعوت" Button */}
        <div className="flex items-center gap-2">
          <div className="flex-1 h-[44px] rounded-[14px] bg-[#1D273D] border border-[#263450] px-3 flex items-center justify-between">
            <span className="text-[10px] font-bold text-[#94A3B8]">کد تو:</span>
            <span className="font-mono text-sm font-black tracking-widest text-[#FBBF24]" dir="ltr">
              {inviteCode || '------'}
            </span>
            <button
              type="button"
              onClick={handleCopyCode}
              aria-label="کپی کد دعوت"
              className="w-7 h-7 rounded-lg bg-[#151D2E] hover:bg-[#263450] flex items-center justify-center text-[#F8FAFC] cursor-pointer"
            >
              {copied ? <CheckIcon size={13} className="text-[#14B8A6]" /> : <CopyIcon size={13} />}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onSimulateInviteShare();
            }}
            className="btn-3d btn-3d-amber h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer"
          >
            ارسال دعوت
          </button>
        </div>

        {/* 3 Clean Counter Pills */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] py-2 px-1 text-center">
            <div className="text-sm font-black text-[#F8FAFC] tabular-nums">
              {toPersianDigits(state.referrals.friendsJoined)}
            </div>
            <div className="text-[10px] font-bold text-[#94A3B8]">دوست آمد</div>
          </div>
          <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] py-2 px-1 text-center">
            <div className="text-sm font-black text-[#14B8A6] tabular-nums">
              {toPersianDigits(state.referrals.friendsSolved)}
            </div>
            <div className="text-[10px] font-bold text-[#94A3B8]">معما حل کرد</div>
          </div>
          <div className="rounded-[14px] bg-[#1D273D] border border-[#263450] py-2 px-1 text-center">
            <div className="text-sm font-black text-[#FBBF24] tabular-nums">
              {toPersianDigits(state.referrals.coinsEarned)}
            </div>
            <div className="text-[10px] font-bold text-[#94A3B8]">سکه گرفتی</div>
          </div>
        </div>

        {/* Gift / Referral Code Input */}
        <form onSubmit={handleRedeem} className="pt-2.5 border-t border-[#263450] space-y-2">
          <label htmlFor="gift-code-input" className="block text-[11px] font-extrabold text-[#F8FAFC]">
            کد هدیه یا دعوت داری؟ (+۸۰ سکه)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="gift-code-input"
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="مثلاً K7M2QX"
              className="flex-1 h-[44px] rounded-[14px] bg-[#1D273D] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70"
            />
            <button
              type="submit"
              className="btn-3d btn-3d-mint h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer"
            >
              ثبت کد
            </button>
          </div>
          {feedback && (
            <p
              role="status"
              className={`text-[11px] font-bold ${
                feedback.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'
              }`}
            >
              {feedback.text}
            </p>
          )}
        </form>
      </section>

      {rewardsSlot}
    </div>
  );
};
