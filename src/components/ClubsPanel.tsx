/**
 * 1.3.3 part 3: «باشگاه» section of the social hub — my club page (members, roles, invite by player id, owner
 * tools, leave), club invites, join / view a club by its 6-digit id, create a club.
 * Same cards, buttons and colours as the friends / room sections. One action at a time (ref + state), every
 * call has a timeout and ends in a calm message, a skeleton shows while the first answer loads.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toPersianDigits } from '../logic/gameRules';
import { avatarChoiceFor, cardLabel, formatPlayerNo, parsePlayerNoInput } from '../logic/social';
import {
  CLUB_DESC_MAX,
  CLUB_NAME_MAX,
  EMPTY_CLUBS,
  clubMessage,
  clubNameProblem,
  formatClubNo,
  parseClubNoInput,
  type ClubState,
  type ClubView,
} from '../logic/clubs';
import {
  createClub,
  fetchClubState,
  inviteToClub,
  joinClub,
  kickFromClub,
  leaveClub,
  readCachedClubs,
  respondClubInvite,
  updateClub,
  viewClub,
} from '../services/clubsApi';
import { photoUrlFor } from '../services/profileStore';
import { soundEngine } from '../audio/soundEngine';
import { PlayerAvatar } from './avatars/PlayerAvatar';
import { CheckIcon, CloseIcon, CopyIcon } from './icons/DetectiveIcons';

interface ClubsPanelProps {
  onOpenProfile: (playerNo: number) => void;
  copyText: (text: string) => Promise<boolean>;
}

type Msg = { ok: boolean; text: string } | null;

const NoteLine: React.FC<{ msg: Msg }> = ({ msg }) =>
  msg ? (
    <p role="status" className={`text-[11px] font-bold leading-[1.7] ${msg.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
      {msg.text}
    </p>
  ) : null;

const inputCls =
  'w-full h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70';

export const ClubsPanel: React.FC<ClubsPanelProps> = ({ onOpenProfile, copyText }) => {
  const [clubs, setClubs] = useState<ClubState>(() => readCachedClubs());
  const [loaded, setLoaded] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const alive = useRef(true);
  const [msg, setMsg] = useState<Msg>(null);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  // forms
  const [inviteInput, setInviteInput] = useState('');
  const [clubNoInput, setClubNoInput] = useState('');
  const [view, setView] = useState<ClubView | null>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [open, setOpen] = useState(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const r = await fetchClubState();
    if (!alive.current) return;
    setLoaded(true);
    if ('state' in r) {
      setClubs(r.state);
      setBanner(null);
    } else if (r.error !== 'rate_limited') {
      setBanner(clubMessage(r.error));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('online', onOnline);
    };
  }, [refresh]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = key;
    setBusy(key);
    try {
      await fn();
    } catch {
      if (alive.current) setMsg({ ok: false, text: clubMessage('unavailable') });
    } finally {
      busyRef.current = null;
      if (alive.current) setBusy(null);
    }
  };

  const applyState = (r: { state: ClubState } | { error: string }, okText?: string): boolean => {
    if (!alive.current) return false;
    if ('state' in r) {
      setClubs(r.state);
      setMsg(okText ? { ok: true, text: okText } : null);
      return true;
    }
    soundEngine.playWrongBuzz();
    setMsg({ ok: false, text: clubMessage(r.error) });
    return false;
  };

  const club = clubs.club;
  const isOwner = club?.role === 'owner';
  const label = (key: string, idle: string, working: string) => (busy === key ? working : idle);

  /* ---------------------------------------------------------------- actions */
  const handleCreate = () =>
    run('create', async () => {
      const prob = clubNameProblem(name);
      if (prob) {
        soundEngine.playWrongBuzz();
        setMsg({ ok: false, text: clubMessage('club_name_invalid') });
        return;
      }
      if (applyState(await createClub(name.trim(), desc.trim(), open), 'باشگاهت ساخته شد! شناسه‌اش رو برای بقیه بفرست.')) {
        soundEngine.playCoinClink();
        setName('');
        setDesc('');
      }
    });

  const handleView = () =>
    run('view', async () => {
      const no = parseClubNoInput(clubNoInput);
      if (!no) {
        soundEngine.playWrongBuzz();
        setMsg({ ok: false, text: clubMessage('invalid_club') });
        return;
      }
      const r = await viewClub(no);
      if (!alive.current) return;
      if ('view' in r) {
        setView(r.view);
        setMsg(null);
      } else {
        soundEngine.playWrongBuzz();
        setMsg({ ok: false, text: clubMessage(r.error) });
      }
    });

  const handleJoin = (no: number) =>
    run(`join:${no}`, async () => {
      if (applyState(await joinClub(String(no)), 'به باشگاه پیوستی!')) {
        soundEngine.playCoinClink();
        setView(null);
        setClubNoInput('');
      }
    });

  const handleRespond = (id: number, accept: boolean) =>
    run(`resp:${id}`, async () => {
      if (applyState(await respondClubInvite(id, accept), accept ? 'به باشگاه پیوستی!' : undefined) && accept) soundEngine.playCoinClink();
    });

  const handleInvite = () =>
    run('invite', async () => {
      const no = parsePlayerNoInput(inviteInput);
      if (!no) {
        soundEngine.playWrongBuzz();
        setMsg({ ok: false, text: clubMessage('invalid_id') });
        return;
      }
      const r = await inviteToClub(no);
      if (!alive.current) return;
      if ('ok' in r) {
        soundEngine.playClick();
        setInviteInput('');
        setMsg({ ok: true, text: 'دعوت باشگاه فرستاده شد.' });
      } else {
        soundEngine.playWrongBuzz();
        setMsg({ ok: false, text: clubMessage(r.error) });
      }
    });

  const handleKick = (no: number) => run(`kick:${no}`, async () => void applyState(await kickFromClub(String(no)), 'عضو از باشگاه خارج شد.'));

  const handleToggleOpen = () => run('open', async () => void applyState(await updateClub(null, !club?.open)));

  const handleLeave = () => {
    if (!confirmLeave) {
      soundEngine.playClick();
      setConfirmLeave(true);
      return;
    }
    void run('leave', async () => {
      if (applyState(await leaveClub(), 'از باشگاه خارج شدی.')) setConfirmLeave(false);
    });
  };

  const handleCopy = async () => {
    if (!club) return;
    soundEngine.playClick();
    if (await copyText(String(club.no))) {
      setCopied(true);
      window.setTimeout(() => alive.current && setCopied(false), 1600);
    }
  };

  /* ---------------------------------------------------------------- render */
  if (!loaded && !club && clubs === EMPTY_CLUBS) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="در حال بارگذاری باشگاه">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
            <span className="block h-4 w-32 rounded-full bg-[#263450] animate-pulse" />
            <span className="block h-3 w-full rounded-full bg-[#263450]/70 animate-pulse" />
            <span className="block h-[40px] w-full rounded-[14px] bg-[#263450]/60 animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  const memberRow = (m: ClubState['members'][number]) => (
    <div key={m.no} className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => onOpenProfile(m.no)}
        aria-label={`پروفایل ${cardLabel(m)}`}
        className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
      >
        <span className="w-8 h-8 rounded-full overflow-hidden shrink-0">
          <PlayerAvatar avatar={avatarChoiceFor(m, photoUrlFor)} size={32} />
        </span>
        <span className="flex-1 min-w-0">
          <span dir="auto" className="block text-xs font-black text-[#F8FAFC] truncate">
            {cardLabel(m)}
            {m.me && <span className="text-[#94A3B8] font-bold"> (تو)</span>}
          </span>
          <span dir="ltr" className="block text-[10px] font-bold text-[#94A3B8] tabular-nums text-right">
            {toPersianDigits(formatPlayerNo(m.no))}
          </span>
        </span>
      </button>
      {m.role === 'owner' ? (
        <span className="px-2 py-0.5 rounded-full bg-[#241E14] text-[#FBBF24] text-[10px] font-black shrink-0">مدیر</span>
      ) : (
        isOwner &&
        !m.me && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleKick(m.no)}
            aria-label={`خارج کردن ${cardLabel(m)}`}
            className="w-8 h-8 rounded-full bg-[#28151D] border border-[#9F1239]/50 flex items-center justify-center text-[#FB7185] cursor-pointer disabled:opacity-60 shrink-0"
          >
            <CloseIcon size={12} />
          </button>
        )
      )}
    </div>
  );

  return (
    <div className="space-y-4" data-testid="clubs-panel">
      {banner && <p role="status" className="text-[11px] font-bold text-[#FBBF24] leading-[1.7] text-center">{banner}</p>}

      {club ? (
        <>
          {/* my club page */}
          <div className="rounded-[20px] bg-[#1D273D] border border-[#14B8A6]/45 p-4 space-y-3" data-testid="club-page">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 dir="auto" className="text-base font-black text-[#F8FAFC] leading-snug break-words">{club.name}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${club.open ? 'bg-[#102428] text-[#2DD4BF]' : 'bg-[#241E14] text-[#FBBF24]'}`}>
                    {club.open ? 'عضویت آزاد' : 'فقط با دعوت'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#151D2E] text-[#94A3B8] text-[10px] font-black">
                    {toPersianDigits(club.members)} عضو
                  </span>
                </div>
              </div>
              <button
                type="button"
                data-testid="club-copy-id"
                onClick={() => void handleCopy()}
                className="btn-3d btn-3d-navy h-[38px] px-3 rounded-[13px] text-[11px] font-black flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span dir="ltr" className="tabular-nums">{toPersianDigits(formatClubNo(club.no))}</span>
              </button>
            </div>
            {club.desc && <p dir="auto" className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.8] break-words">{club.desc}</p>}
            <div className="space-y-2 pt-1">{clubs.members.map(memberRow)}</div>
            {isOwner && (
              <button
                type="button"
                data-testid="club-toggle-open"
                disabled={busy !== null}
                onClick={() => void handleToggleOpen()}
                className="btn-3d btn-3d-navy w-full h-[38px] rounded-[13px] text-[11px] font-black text-[#F8FAFC] cursor-pointer disabled:opacity-60"
              >
                {label('open', club.open ? 'تغییر به «فقط با دعوت»' : 'تغییر به «عضویت آزاد»', 'در حال ذخیره…')}
              </button>
            )}
          </div>

          {/* invite by player id */}
          <form
            className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleInvite();
            }}
          >
            <h3 className="text-sm font-black text-[#F8FAFC]">دعوت به باشگاه با شناسه بازیکن</h3>
            <div className="flex gap-2">
              <input
                data-testid="club-invite-input"
                type="text"
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                maxLength={12}
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder="۱۲۳۴ ۵۶۷۸"
                aria-label="شناسه ۸ رقمی بازیکن"
                className={`${inputCls} flex-1 min-w-0 text-sm text-center tabular-nums tracking-wider`}
              />
              <button
                type="submit"
                disabled={busy !== null || !inviteInput.trim()}
                className="btn-3d btn-3d-mint h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
              >
                {label('invite', 'دعوت', 'در حال ارسال…')}
              </button>
            </div>
          </form>

          <NoteLine msg={msg} />
          <button
            type="button"
            data-testid="club-leave"
            disabled={busy !== null}
            onClick={handleLeave}
            className={`btn-3d ${confirmLeave ? 'btn-3d-coral' : 'btn-3d-navy'} w-full h-[44px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65`}
          >
            {label('leave', confirmLeave ? 'مطمئنی؟ دوباره بزن تا خارج شی' : 'خروج از باشگاه', 'در حال خروج…')}
          </button>
        </>
      ) : (
        <>
          {/* invites */}
          {clubs.invites.length > 0 && (
            <div className="rounded-[20px] bg-[#102428] border border-[#14B8A6]/55 p-4 space-y-2.5">
              <h3 className="text-sm font-black text-[#F8FAFC]">دعوت به باشگاه</h3>
              {clubs.invites.map((i) => (
                <div key={i.id} className="flex items-center gap-2">
                  <div className="flex-1 min-w-0 text-[11px] font-bold text-[#94A3B8] leading-[1.7]">
                    <span dir="auto" className="text-[#F8FAFC] font-black">{i.club.name}</span>
                    {i.from && <> — از طرف {cardLabel(i.from)}</>}
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleRespond(i.id, true)}
                    className="btn-3d btn-3d-mint h-[34px] px-3 rounded-[11px] text-[11px] font-black cursor-pointer disabled:opacity-65 shrink-0"
                  >
                    قبول
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleRespond(i.id, false)}
                    className="btn-3d btn-3d-navy h-[34px] px-3 rounded-[11px] text-[11px] font-black cursor-pointer disabled:opacity-65 shrink-0"
                  >
                    رد
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* find a club by id */}
          <form
            className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleView();
            }}
          >
            <h3 className="text-sm font-black text-[#F8FAFC]">پیوستن با شناسه باشگاه</h3>
            <div className="flex gap-2">
              <input
                data-testid="club-no-input"
                type="text"
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                maxLength={9}
                value={clubNoInput}
                onChange={(e) => {
                  setClubNoInput(e.target.value);
                  setView(null);
                }}
                placeholder="۱۲۳ ۴۵۶"
                aria-label="شناسه ۶ رقمی باشگاه"
                className={`${inputCls} flex-1 min-w-0 text-sm text-center tabular-nums tracking-wider`}
              />
              <button
                type="submit"
                data-testid="club-view"
                disabled={busy !== null || !clubNoInput.trim()}
                className="btn-3d btn-3d-mint h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
              >
                {label('view', 'مشاهده', 'در حال جستجو…')}
              </button>
            </div>
            {view && (
              <div className="rounded-[16px] bg-[#151D2E] border border-[#263450] p-3 space-y-2" data-testid="club-view-card">
                <div className="flex items-center justify-between gap-2">
                  <span dir="auto" className="text-sm font-black text-[#F8FAFC] truncate">{view.club.name}</span>
                  <span className="text-[10px] font-black text-[#94A3B8] shrink-0">
                    {toPersianDigits(view.club.members)} عضو • {view.club.open ? 'آزاد' : 'با دعوت'}
                  </span>
                </div>
                {view.club.desc && <p dir="auto" className="text-[11px] font-bold text-[#94A3B8] leading-[1.7] break-words">{view.club.desc}</p>}
                <div className="space-y-2">{view.members.slice(0, 6).map(memberRow)}</div>
                <button
                  type="button"
                  data-testid="club-join"
                  disabled={busy !== null || view.inOtherClub || (!view.club.open && !view.invited)}
                  onClick={() => void handleJoin(view.club.no)}
                  className="btn-3d btn-3d-amber w-full h-[42px] rounded-[14px] text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {label(
                    `join:${view.club.no}`,
                    !view.club.open && !view.invited ? 'فقط با دعوت' : 'پیوستن به باشگاه',
                    'در حال پیوستن…'
                  )}
                </button>
              </div>
            )}
          </form>

          {/* create */}
          <form
            className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreate();
            }}
          >
            <h3 className="text-sm font-black text-[#F8FAFC]">ساخت باشگاه کارآگاه‌ها</h3>
            <input
              data-testid="club-name-input"
              type="text"
              dir="auto"
              autoComplete="off"
              maxLength={CLUB_NAME_MAX + 4}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="نام باشگاه (۳ تا ۲۴ حرف)"
              aria-label="نام باشگاه"
              className={`${inputCls} text-center`}
            />
            <input
              type="text"
              dir="auto"
              autoComplete="off"
              maxLength={CLUB_DESC_MAX}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="یک جمله درباره باشگاه (اختیاری)"
              aria-label="توضیح باشگاه"
              className={`${inputCls} text-center`}
            />
            <div className="grid grid-cols-2 gap-2 rounded-[14px] bg-[#0B101B] border border-[#263450] p-1">
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  onClick={() => setOpen(v)}
                  className={`h-[34px] rounded-[11px] text-[11px] font-black cursor-pointer transition-colors ${
                    open === v ? 'bg-[#1D273D] text-[#FBBF24]' : 'text-[#94A3B8]'
                  }`}
                >
                  {v ? 'عضویت آزاد' : 'فقط با دعوت'}
                </button>
              ))}
            </div>
            <button
              type="submit"
              data-testid="club-create"
              disabled={busy !== null || !name.trim()}
              className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65"
            >
              {label('create', 'ساخت باشگاه', 'در حال ساخت…')}
            </button>
          </form>
          <NoteLine msg={msg} />
        </>
      )}
    </div>
  );
};
