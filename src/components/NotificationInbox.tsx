/**
 * Notification inbox UI: bell + unread badge, compact preview toast, full inbox panel.
 *
 * Visual language is the game's own (sapphire navy cards, amber accent, Vazirmatn, 3D buttons).
 * Performance rules: every animation is transform/opacity only (GPU-composited), no
 * backdrop-filter, no per-item springs in the list, will-change only on the moving panel,
 * and `prefers-reduced-motion` turns movement into plain fades (MotionConfig reducedMotion="user").
 */
import React, { useEffect, useMemo } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { toPersianDigits } from '../logic/gameRules';
import type { InboxNotification } from '../services/notificationInbox';
import {
  BellIcon,
  CloseIcon,
  GoldMedallionCoinIcon,
  HeroMagnifierIcon,
  SparkleBadgeIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';
import { useReducedMotionMode } from './MotionPreference';

/* ------------------------------------------------------------------ helpers */

export function formatRelativeFa(iso: string, nowMs = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, nowMs - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'همین حالا';
  if (min < 60) return `${toPersianDigits(min)} دقیقه پیش`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${toPersianDigits(hours)} ساعت پیش`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'دیروز';
  if (days < 7) return `${toPersianDigits(days)} روز پیش`;
  try {
    return new Date(t).toLocaleDateString('fa-IR', { month: 'long', day: 'numeric' });
  } catch {
    return `${toPersianDigits(days)} روز پیش`;
  }
}

function badgeLabel(count: number): string {
  return count > 9 ? '۹+' : toPersianDigits(count);
}

const KindIcon: React.FC<{ kind: InboxNotification['kind']; size?: number }> = ({ kind, size = 18 }) => {
  if (kind === 'coin') return <GoldMedallionCoinIcon size={size + 2} animated={false} />;
  if (kind === 'case') return <HeroMagnifierIcon size={size} />;
  if (kind === 'event') return <SparkleBadgeIcon size={size} />;
  return <BellIcon size={size} className="text-[#FBBF24]" />;
};

/** Small arrow pointing down-left (↙), drawn like the game's other stroke icons. */
const ArrowDownLeftIcon: React.FC<{ size?: number; className?: string }> = ({ size = 14, className = '' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M17 7L7.5 16.5M7 9.5V17H14.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/* ------------------------------------------------------------------ bell */

interface InboxBellProps {
  unread: number;
  onOpen: () => void;
}

export const InboxBell: React.FC<InboxBellProps> = React.memo(({ unread, onOpen }) => (
  <motion.button
    type="button"
    whileTap={{ scale: 0.9 }}
    onClick={() => {
      soundEngine.playClick();
      onOpen();
    }}
    data-testid="inbox-bell"
    aria-label={unread > 0 ? `صندوق پیام‌ها: ${toPersianDigits(unread)} پیام خوانده‌نشده` : 'صندوق پیام‌ها'}
    className="relative w-[26px] h-[26px] rounded-full bg-[#151D2E] border-2 border-[#0B101B] flex items-center justify-center text-[#FBBF24] shadow-[0_2px_6px_rgba(4,7,15,0.55)] cursor-pointer"
  >
    {/* invisible 42px touch target */}
    <span className="absolute -inset-2 rounded-full" aria-hidden="true" />
    <BellIcon size={14} />
    <AnimatePresence>
      {unread > 0 && (
        <motion.span
          key="badge"
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.4, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 520, damping: 26 }}
          data-testid="inbox-badge"
          className="absolute -top-2 -left-2 min-w-[17px] h-[17px] px-[3px] rounded-full bg-[#F43F5E] text-[#F8FAFC] text-[9.5px] font-black leading-[13px] text-center tabular-nums border-2 border-[#0B101B]"
        >
          {badgeLabel(unread)}
        </motion.span>
      )}
    </AnimatePresence>
  </motion.button>
));
InboxBell.displayName = 'InboxBell';

/* ------------------------------------------------------------------ preview toast */

interface InboxPreviewProps {
  item: InboxNotification | null;
  onOpen: () => void;
  onDismiss: () => void;
  /** ms before the preview hides itself */
  durationMs?: number;
}

export const InboxPreview: React.FC<InboxPreviewProps> = ({ item, onOpen, onDismiss, durationMs = 5200 }) => {
  useEffect(() => {
    if (!item) return;
    const t = window.setTimeout(onDismiss, durationMs);
    return () => clearTimeout(t);
  }, [item, onDismiss, durationMs]);
  const reducedMotion = useReducedMotionMode();

  return (
    <MotionConfig reducedMotion={reducedMotion}>
      <AnimatePresence>
        {item && (
          <motion.button
            key={item.id}
            type="button"
            role="status"
            aria-live="polite"
            data-testid="inbox-preview"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => {
              soundEngine.playPaperRustle();
              onOpen();
            }}
            style={{ transformOrigin: 'top right' }}
            className="absolute top-[70px] right-3 z-40 w-[min(300px,calc(100%-24px))] text-right rounded-[18px] bg-[#151D2E] border border-[#F59E0B]/45 px-3 py-2.5 flex items-center gap-2.5 shadow-[0_10px_26px_rgba(3,6,14,0.6)] cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-[#1D273D] border border-[#263450] flex items-center justify-center shrink-0">
              <KindIcon kind={item.kind} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-black text-[#F8FAFC] leading-snug truncate">{item.title}</span>
              {item.body && (
                <span className="block text-[11px] font-bold text-[#94A3B8] leading-[1.7] line-clamp-1 break-words">
                  {item.body}
                </span>
              )}
            </span>
            {/* subtle arrow pointing down-left: "tap to open the inbox" */}
            <motion.span
              aria-hidden="true"
              className="text-[#FBBF24] shrink-0"
              animate={{ x: [0, -2, 0], y: [0, 2, 0] }}
              transition={{ duration: 1.1, repeat: 2, ease: 'easeInOut', delay: 0.35 }}
            >
              <ArrowDownLeftIcon size={15} />
            </motion.span>
          </motion.button>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
};

/* ------------------------------------------------------------------ panel */

interface InboxPanelProps {
  open: boolean;
  items: InboxNotification[];
  unread: number;
  onClose: () => void;
  onMarkAllRead: () => void;
  onItemTap: (item: InboxNotification) => void;
}

const InboxRow: React.FC<{ item: InboxNotification; now: number; onTap: (i: InboxNotification) => void }> = React.memo(
  ({ item, now, onTap }) => (
    <li>
      <button
        type="button"
        onClick={() => onTap(item)}
        data-testid="inbox-item"
        className={`w-full text-right rounded-[18px] border px-3.5 py-3 flex items-start gap-3 cursor-pointer transition-colors ${
          item.read ? 'bg-[#151D2E] border-[#263450]' : 'bg-[#1A2236] border-[#F59E0B]/40'
        }`}
      >
        <span className="w-9 h-9 rounded-full bg-[#1D273D] border border-[#263450] flex items-center justify-center shrink-0">
          <KindIcon kind={item.kind} />
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-black text-[#F8FAFC] leading-snug break-words min-w-0">{item.title}</span>
            {!item.read && <span className="w-2 h-2 rounded-full bg-[#F59E0B] shrink-0" aria-label="خوانده‌نشده" />}
          </span>
          {item.body && (
            <span className="block text-[11.5px] leading-[1.8] text-[#94A3B8] break-words [overflow-wrap:anywhere]">
              {item.body}
            </span>
          )}
          <span className="block text-[10px] font-bold text-[#64748B] tabular-nums">{formatRelativeFa(item.createdAt, now)}</span>
        </span>
      </button>
    </li>
  )
);
InboxRow.displayName = 'InboxRow';

export const InboxPanel: React.FC<InboxPanelProps> = ({ open, items, unread, onClose, onMarkAllRead, onItemTap }) => {
  const now = useMemo(() => Date.now(), [open, items]); // eslint-disable-line react-hooks/exhaustive-deps
  const reducedMotion = useReducedMotionMode();

  return (
    <MotionConfig reducedMotion={reducedMotion}>
      <AnimatePresence>
        {open && (
          <motion.div
            key="inbox-backdrop"
            className="absolute inset-0 z-50 flex flex-col justify-end bg-[#05080F]/80"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
          >
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-label="صندوق پیام‌ها"
              data-testid="inbox-panel"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 38, mass: 0.9 }}
              style={{ willChange: 'transform' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[82%] flex flex-col bg-[#0F1624] rounded-t-[26px] border-t border-[#2A3A59] shadow-[0_-12px_28px_rgba(3,6,14,0.72)]"
            >
              <div className="shrink-0 pt-2 flex justify-center" aria-hidden="true">
                <span className="w-10 h-1 rounded-full bg-[#263450]" />
              </div>
              <header className="shrink-0 px-4 pt-2 pb-3 flex items-center justify-between gap-2 border-b border-[#263450]/60">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-9 h-9 rounded-full bg-[#241E14] border border-[#F59E0B]/45 flex items-center justify-center text-[#FBBF24] shrink-0">
                    <BellIcon size={18} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-[14px] font-black text-[#F8FAFC] leading-snug">صندوق پیام‌ها</h2>
                    <p className="text-[10.5px] font-bold text-[#94A3B8] tabular-nums">
                      {unread > 0 ? `${toPersianDigits(unread)} پیام تازه` : 'همه پیام‌ها خوانده شده'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {unread > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onMarkAllRead();
                      }}
                      className="btn-3d btn-3d-navy h-[34px] px-3 rounded-[12px] text-[11px] font-extrabold cursor-pointer"
                    >
                      خواندن همه
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onClose();
                    }}
                    aria-label="بستن صندوق پیام‌ها"
                    className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <CloseIcon size={16} />
                  </button>
                </div>
              </header>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain noir-scroll px-4 py-3">
                {items.length === 0 ? (
                  <div className="py-10 text-center space-y-2.5" data-testid="inbox-empty">
                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#1D273D] border border-[#263450] text-[#94A3B8]">
                      <BellIcon size={22} />
                    </div>
                    <div className="text-xs font-black text-[#F8FAFC]">هنوز پیامی نرسیده</div>
                    <p className="text-[11.5px] leading-[1.8] text-[#94A3B8] max-w-[260px] mx-auto">
                      سکه‌های هدیه، پرونده‌های تازه و خبرهای بازی اینجا جمع می‌شوند.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {items.map((item) => (
                      <InboxRow key={item.id} item={item} now={now} onTap={onItemTap} />
                    ))}
                  </ul>
                )}
              </div>
              <div className="shrink-0 h-[max(12px,env(safe-area-inset-bottom))]" aria-hidden="true" />
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
};
