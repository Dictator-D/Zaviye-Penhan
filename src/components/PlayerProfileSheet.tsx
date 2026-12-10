/**
 * 1.3.3 part 3: another player's profile by numeric id — name, avatar, id, level, solved cases, stars and the
 * friendship state, with «دعوت به دوستی» when it makes sense. Opens over the social hub; a skeleton shows while
 * it loads (no layout jump), every network problem ends in a calm message, Back closes it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { getDetectiveRank, toPersianDigits } from '../logic/gameRules';
import { FRIEND_RELATION_FA, avatarChoiceFor, cardLabel, formatPlayerNo, parsePlayerView, socialMessage, type PlayerView } from '../logic/social';
import { viewPlayer } from '../services/socialApi';
import { photoUrlFor } from '../services/profileStore';
import { soundEngine } from '../audio/soundEngine';
import { PlayerAvatar } from './avatars/PlayerAvatar';
import { CloseIcon } from './icons/DetectiveIcons';
import { useAndroidBack } from './useAndroidBack';

interface PlayerProfileSheetProps {
  playerNo: string;
  onClose: () => void;
  /** sends a friend invite; resolves to the message to show */
  onInvite?: (playerNo: string) => Promise<{ ok: boolean; text: string }>;
}

const Stat: React.FC<{ value: React.ReactNode; label: string; tone: string }> = ({ value, label, tone }) => (
  <div className="rounded-[16px] bg-[#151D2E] border border-[#263450] py-2.5 px-1 text-center">
    <div className={`text-base font-black tabular-nums ${tone}`}>{value}</div>
    <div className="text-[10.5px] font-bold text-[#94A3B8] mt-0.5">{label}</div>
  </div>
);

export const PlayerProfileSheet: React.FC<PlayerProfileSheetProps> = ({ playerNo, onClose, onInvite }) => {
  useAndroidBack(onClose);
  const [view, setView] = useState<PlayerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    setView(null);
    setError(null);
    viewPlayer(playerNo)
      .then((r) => {
        if (!alive.current) return;
        const v = r.ok ? parsePlayerView(r.data) : null;
        if (v) setView(v);
        else setError(socialMessage(r.ok ? 'unavailable' : r.error));
      })
      .catch(() => alive.current && setError(socialMessage('offline')));
    return () => {
      alive.current = false;
    };
  }, [playerNo]);

  const rank = view ? getDetectiveRank(view.stats.xp) : null;
  const canInvite = view && !view.me && (view.friend === 'none' || view.friend === 'pending_in') && onInvite;

  const invite = async () => {
    if (!view || !onInvite || busy.current) return;
    busy.current = true;
    setInviting(true);
    try {
      const r = await onInvite(String(view.card.no));
      if (!alive.current) return;
      setMsg(r);
      if (r.ok) setView((v) => (v ? { ...v, friend: v.friend === 'pending_in' ? 'friends' : 'pending_out' } : v));
    } finally {
      busy.current = false;
      if (alive.current) setInviting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-[55] flex items-center justify-center bg-[#05080F]/80 backdrop-blur-[2px] p-4" onClick={onClose}>
      <motion.div
        initial={{ scale: 0.92, opacity: 0, y: 14 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 30 }}
        role="dialog"
        aria-modal="true"
        aria-label="پروفایل بازیکن"
        data-testid="player-profile-sheet"
        onClick={(e) => e.stopPropagation()}
        className="game-card w-full max-w-[340px] rounded-[26px] p-5 space-y-4 border-[#14B8A6]/45"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {view ? (
              <span className="w-[56px] h-[56px] rounded-full overflow-hidden border-2 border-[#14B8A6] bg-[#151D2E] shrink-0">
                <PlayerAvatar avatar={avatarChoiceFor(view.card, photoUrlFor)} size={52} />
              </span>
            ) : (
              <span className="w-[56px] h-[56px] rounded-full bg-[#1D273D] animate-pulse shrink-0" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              {view ? (
                <>
                  <h2 dir="auto" className="text-base font-black text-[#F8FAFC] leading-snug truncate">{cardLabel(view.card)}</h2>
                  <div dir="ltr" className="text-xs font-black text-[#FBBF24] tabular-nums tracking-wider text-right">
                    {toPersianDigits(formatPlayerNo(view.card.no))}
                  </div>
                </>
              ) : (
                <>
                  <span className="block h-4 w-28 rounded-full bg-[#1D273D] animate-pulse" aria-hidden="true" />
                  <span className="block h-3 w-20 rounded-full bg-[#1D273D] animate-pulse" aria-hidden="true" />
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن پروفایل بازیکن"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {error ? (
          <p role="alert" className="text-[11.5px] font-bold text-[#FDA4AF] leading-[1.7] text-center">{error}</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {view && rank ? (
              <>
                <Stat value={toPersianDigits(rank.level)} label={rank.rankName} tone="text-[#14B8A6]" />
                <Stat value={toPersianDigits(view.stats.solved)} label="پرونده حل‌شده" tone="text-[#F8FAFC]" />
                <Stat value={toPersianDigits(view.stats.stars)} label="ستاره" tone="text-[#FBBF24]" />
              </>
            ) : (
              [0, 1, 2].map((i) => <span key={i} className="h-[58px] rounded-[16px] bg-[#1D273D] animate-pulse" aria-hidden="true" />)
            )}
          </div>
        )}

        {view && !view.me && view.friend !== 'none' && (
          <p className="text-[11px] font-black text-[#2DD4BF] text-center">{FRIEND_RELATION_FA[view.friend]}</p>
        )}
        {view?.me && <p className="text-[11px] font-black text-[#94A3B8] text-center">این پروفایل خودته.</p>}
        {msg && (
          <p role="status" className={`text-[11px] font-bold leading-[1.7] text-center ${msg.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
            {msg.text}
          </p>
        )}
        {canInvite && (
          <button
            type="button"
            data-testid="player-profile-invite"
            disabled={inviting}
            onClick={() => void invite()}
            className="btn-3d btn-3d-mint w-full h-[44px] rounded-[14px] text-xs font-black cursor-pointer disabled:opacity-65"
          >
            {inviting ? 'در حال ارسال…' : view?.friend === 'pending_in' ? 'قبول دوستی' : 'دعوت به دوستی'}
          </button>
        )}
      </motion.div>
    </div>
  );
};
