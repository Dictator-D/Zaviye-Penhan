/**
 * 1.3.3: «دوستان و اتاق بازی» — numeric player id + copy, friends by id (invite / accept / reject / status),
 * and light co-op rooms (5-char code, 2–4 players, ready, one shared case, shared question feed, verdict).
 *
 * Same bottom-sheet, card, button and colour language as ProfileSettingsModal (no new visual style).
 * Robustness: every network call has a timeout and resolves to a calm message; one action at a time per
 * button (refs, not only state, so double taps never send twice); polling is a single setTimeout chain
 * that backs off on errors and is torn down on unmount together with the Realtime channel.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { MysteryCase, PlayerState, VerdictType } from '../types/game';
import { isCaseUnlocked, toPersianDigits } from '../logic/gameRules';
import {
  EMPTY_SOCIAL,
  INVITE_STATUS_FA,
  avatarChoiceFor,
  canStartRoom,
  cardLabel,
  formatPlayerNo,
  isRoomCode,
  mergeRoom,
  nextPollDelay,
  normaliseRoomCode,
  parsePlayerNoInput,
  socialMessage,
  withLocalInvite,
  type PlayerCard,
  type RoomEvent,
  type RoomSnapshot,
  type SocialState,
} from '../logic/social';
import {
  createRoom,
  fetchSocialState,
  inviteFriend,
  inviteToRoom,
  joinRoom,
  leaveRoom,
  openRoomChannel,
  pollRoom,
  postToRoom,
  readCachedSocial,
  respondFriend,
  setRoomReady,
  startRoom,
  writeCachedSocial,
} from '../services/socialApi';
import { photoUrlFor } from '../services/profileStore';
import { askInterrogator, judgeFinalVerdict } from '../services/aiClient';
import { randomId } from '../logic/rewards';
import { soundEngine } from '../audio/soundEngine';
import { PlayerAvatar } from './avatars/PlayerAvatar';
import { CheckIcon, CloseIcon, CopyIcon } from './icons/DetectiveIcons';
import { useAndroidBack } from './useAndroidBack';
import { PlayerProfileSheet } from './PlayerProfileSheet';
import { ClubsPanel } from './ClubsPanel';
import { useReducedMotion } from './MotionPreference';
import { EntryCurtain } from './EntryCurtain';

interface SocialModalProps {
  state: PlayerState;
  allCases: MysteryCase[];
  signedIn: boolean;
  onSignIn: () => void;
  /** a co-op case was solved: collect the server bonus (zp_claim_coin_grants) */
  onCoopSolved: () => void;
  onClose: () => void;
  /** 1.3.3 part 3: which section opens first (home «اتاق بازی» → room) */
  initialTab?: 'friends' | 'room' | 'clubs';
}

const VERDICT_FA: Record<VerdictType, string> = { yes: 'بله', no: 'نه', close: 'نزدیکی', irrelevant: 'بی‌ربط' };

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback (older Android WebView)
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const Avatar: React.FC<{ card: PlayerCard; size?: number; online?: boolean }> = ({ card, size = 36, online }) => (
  <span className="relative shrink-0" style={{ width: size, height: size }}>
    <span className="block rounded-full overflow-hidden" style={{ width: size, height: size }}>
      <PlayerAvatar avatar={avatarChoiceFor(card, photoUrlFor)} size={size} />
    </span>
    {online !== undefined && (
      <span
        aria-label={online ? 'آنلاین' : 'آفلاین'}
        className={`absolute -bottom-0.5 -left-0.5 w-[11px] h-[11px] rounded-full border-2 border-[#1D273D] ${online ? 'bg-[#14B8A6]' : 'bg-[#475569]'}`}
      />
    )}
  </span>
);

const Note: React.FC<{ msg: { ok: boolean; text: string } | null }> = ({ msg }) =>
  msg ? (
    <p role="status" className={`text-[11px] font-bold leading-[1.7] ${msg.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
      {msg.text}
    </p>
  ) : null;

export const SocialModal: React.FC<SocialModalProps> = ({
  state,
  allCases,
  signedIn,
  onSignIn,
  onCoopSolved,
  onClose,
  initialTab = 'friends',
}) => {
  // Back closes the top-most layer only (an open player profile / club page handles its own Back)
  const overlayOpenRef = useRef(false);
  useAndroidBack(() => {
    if (!overlayOpenRef.current) onClose();
  });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [tab, setTab] = useState<'friends' | 'room' | 'clubs'>(initialTab);
  // 1.3.3 part 3: another player's profile (by id, or tapping a friend / request / member)
  const [viewingNo, setViewingNo] = useState<string | null>(null);
  overlayOpenRef.current = viewingNo !== null;
  const [social, setSocial] = useState<SocialState>(() => (signedIn ? readCachedSocial() : EMPTY_SOCIAL));
  const [loading, setLoading] = useState(false);
  const reduce = useReducedMotion();
  // 1.3.3 part 3 (D): entering a room (lobby, then the shared case) plays the entry curtain once per step
  const [roomCurtainDone, setRoomCurtainDone] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [copied, setCopied] = useState<'id' | 'code' | null>(null);
  const copyTimer = useRef<number | null>(null);
  const busyRef = useRef<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // friends
  const [idInput, setIdInput] = useState('');
  const [inviteMsg, setInviteMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // room
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  roomRef.current = room;
  const [roomMsg, setRoomMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [question, setQuestion] = useState('');
  const [verdictText, setVerdictText] = useState('');
  const pendingNonce = useRef<{ key: string; nonce: string } | null>(null);
  const solvedHandled = useRef<string | null>(null);

  const unlockedCases = useMemo(
    () => allCases.filter((c) => isCaseUnlocked(c, state, allCases)),
    [allCases, state]
  );
  const [caseId, setCaseId] = useState<number>(() => {
    const open = allCases.filter((c) => isCaseUnlocked(c, state, allCases));
    return (open.find((c) => !state.cases[c.id]?.solved) ?? open[0] ?? allCases[0])?.id ?? 1;
  });

  /** Runs one action at a time per key; a second tap while it runs does nothing. */
  const run = useCallback(async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = key;
    setBusy(key);
    try {
      await fn();
    } catch {
      setBanner(socialMessage('unavailable'));
    } finally {
      busyRef.current = null;
      if (mountedRef.current) setBusy(null);
    }
  }, []);

  const flash = (what: 'id' | 'code') => {
    setCopied(what);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => mountedRef.current && setCopied(null), 1600);
  };
  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
  }, []);

  /* ------------------------------------------------------------ social state */
  const refreshSocial = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    const r = await fetchSocialState();
    if (!mountedRef.current) return;
    setLoading(false);
    if ('error' in r) {
      if (r.error !== 'rate_limited') setBanner(socialMessage(r.error));
      return;
    }
    setBanner(null);
    setSocial(r.state);
    // reconnect: still a member of a live room on the server → reopen it
    if (r.state.room && (!roomRef.current || roomRef.current.id !== r.state.room.id) && r.state.room.status !== 'closed') {
      const p = await pollRoom(r.state.room.id, 0);
      if (mountedRef.current && 'room' in p) setRoom((prev) => mergeRoom(prev, p.room));
    }
  }, [signedIn]);

  useEffect(() => {
    void refreshSocial();
    if (!signedIn) return;
    const t = window.setInterval(() => {
      if (!document.hidden && !roomRef.current) void refreshSocial();
    }, 20000);
    const onOnline = () => void refreshSocial();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('online', onOnline);
    };
  }, [refreshSocial, signedIn]);

  /* ------------------------------------------------------------ room sync: poll + realtime nudge */
  const roomId = room?.id ?? null;
  const roomStatus = room?.status ?? null;
  const channelRef = useRef<{ nudge: () => void; close: () => void } | null>(null);
  const pollNow = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!roomId) return;
    let stopped = false;
    let timer: number | null = null;
    let failures = 0;
    let inflight = false;
    const tick = async () => {
      if (stopped || inflight) return;
      inflight = true;
      const since = roomRef.current?.lastEventId ?? 0;
      const r = await pollRoom(roomId, since);
      inflight = false;
      if (stopped || !mountedRef.current) return;
      if ('room' in r) {
        failures = 0;
        setRoom((prev) => mergeRoom(prev, r.room));
        setBanner(null);
      } else if (r.error === 'not_member') {
        setRoom(null);
        setRoomMsg({ ok: false, text: socialMessage('not_member') });
        return;
      } else {
        failures += 1;
        if (failures >= 2) setBanner(socialMessage(r.error === 'rate_limited' ? 'rate_limited' : 'offline'));
      }
      schedule();
    };
    const schedule = () => {
      if (stopped) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), nextPollDelay(roomRef.current?.status ?? null, failures, document.hidden));
    };
    pollNow.current = () => {
      if (timer) window.clearTimeout(timer);
      void tick();
    };
    const ch = openRoomChannel(roomId, () => pollNow.current());
    channelRef.current = ch;
    const onVis = () => {
      if (!document.hidden) pollNow.current();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    schedule();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onVis);
      ch.close();
      channelRef.current = null;
      pollNow.current = () => undefined;
    };
  }, [roomId]);

  // a solved room: collect the co-op bonus once
  useEffect(() => {
    if (room && room.status === 'finished' && room.solved && solvedHandled.current !== room.id) {
      solvedHandled.current = room.id;
      soundEngine.playStampThud();
      onCoopSolved();
    }
  }, [room, onCoopSolved]);

  const applyRoom = (r: { room: RoomSnapshot } | { error: string }, okText?: string): boolean => {
    if (!mountedRef.current) return false;
    if ('room' in r) {
      setRoom((prev) => mergeRoom(prev, r.room));
      setRoomMsg(okText ? { ok: true, text: okText } : null);
      channelRef.current?.nudge();
      return true;
    }
    soundEngine.playWrongBuzz();
    setRoomMsg({ ok: false, text: socialMessage(r.error) });
    return false;
  };

  /* ------------------------------------------------------------ friends actions */
  const handleCopyId = async () => {
    if (!social.meNo) return;
    soundEngine.playClick();
    if (await copyText(String(social.meNo))) flash('id');
  };

  /** invite by id (form or profile sheet): local checks first, then the server; one at a time */
  const inviteByNo = async (no: string): Promise<{ ok: boolean; text: string }> => {
    if (social.meNo && String(social.meNo) === no) return { ok: false, text: socialMessage('self') };
    if (social.friends.some((f) => String(f.no) === no)) return { ok: false, text: socialMessage('already_friends') };
    if (social.outgoing.some((o) => String(o.no) === no && o.status === 'pending')) {
      return { ok: false, text: socialMessage('already_pending') };
    }
    const r = await inviteFriend(no);
    if (!mountedRef.current) return { ok: false, text: '' };
    if (!r.ok) {
      soundEngine.playWrongBuzz();
      return { ok: false, text: socialMessage(r.error) };
    }
    soundEngine.playCoinClink();
    const card = (r.data.friend as PlayerCard | undefined) ?? { no: Number(no), name: null, avatar: null, photo_path: null };
    const accepted = r.data.status === 'accepted';
    setSocial((s) => {
      const next = withLocalInvite(s, card, accepted ? 'accepted' : 'sent');
      writeCachedSocial(next);
      return next;
    });
    void refreshSocial();
    return {
      ok: true,
      text: accepted ? `حالا با ${cardLabel(card)} دوستید!` : `دعوت برای ${cardLabel(card)} فرستاده شد؛ منتظر جوابش باش.`,
    };
  };

  const handleInvite = () =>
    run('invite', async () => {
      const no = parsePlayerNoInput(idInput);
      if (!no) {
        soundEngine.playWrongBuzz();
        setInviteMsg({ ok: false, text: socialMessage('invalid_id') });
        return;
      }
      const res = await inviteByNo(no);
      if (!mountedRef.current) return;
      if (res.ok) setIdInput('');
      if (res.text) setInviteMsg(res);
    });

  const handleView = () => {
    const no = parsePlayerNoInput(idInput);
    if (!no) {
      soundEngine.playWrongBuzz();
      setInviteMsg({ ok: false, text: socialMessage('invalid_id') });
      return;
    }
    soundEngine.playClick();
    setViewingNo(no);
  };

  const openProfile = (no: number | null | undefined) => {
    if (!no) return;
    soundEngine.playClick();
    setViewingNo(String(no));
  };

  const handleRespond = (link: number, accept: boolean) =>
    run(`respond:${link}`, async () => {
      const r = await respondFriend(link, accept);
      if (!mountedRef.current) return;
      if (!r.ok) {
        setBanner(socialMessage(r.error));
        return;
      }
      soundEngine.playClick();
      setSocial((s) => ({ ...s, incoming: s.incoming.filter((i) => i.link !== link) }));
      void refreshSocial();
    });

  /* ------------------------------------------------------------ room actions */
  const handleCreate = () =>
    run('create', async () => {
      const r = await createRoom(caseId);
      if (applyRoom(r, 'اتاق ساخته شد؛ کد رو برای دوستانت بفرست یا از فهرست دعوتشون کن.')) soundEngine.playCoinClink();
    });

  const handleJoin = (code: string) =>
    run('join', async () => {
      const c = normaliseRoomCode(code);
      if (!isRoomCode(c)) {
        soundEngine.playWrongBuzz();
        setRoomMsg({ ok: false, text: socialMessage('bad_code') });
        return;
      }
      const r = await joinRoom(c);
      if (applyRoom(r, 'وارد اتاق شدی!')) {
        setTab('room');
        setCodeInput('');
        setSocial((s) => ({ ...s, roomInvites: s.roomInvites.filter((i) => i.code !== c) }));
      }
    });

  const handleLeave = () =>
    run('leave', async () => {
      const id = roomRef.current?.id ?? null;
      const r = await leaveRoom(id);
      if (!mountedRef.current) return;
      if (!r.ok && r.error !== 'not_member') {
        setRoomMsg({ ok: false, text: socialMessage(r.error) });
        return;
      }
      channelRef.current?.nudge();
      setRoom(null);
      setRoomMsg(null);
      setQuestion('');
      setVerdictText('');
      void refreshSocial();
    });

  const handleReady = () =>
    run('ready', async () => {
      const me = room?.members.find((m) => m.me);
      if (!room || !me) return;
      applyRoom(await setRoomReady(room.id, !me.ready));
    });

  const handleStart = () =>
    run('start', async () => {
      if (!room) return;
      if (applyRoom(await startRoom(room.id))) soundEngine.playPaperRustle();
    });

  const handleRoomInvite = (no: number) =>
    run(`rinv:${no}`, async () => {
      if (!room) return;
      const r = await inviteToRoom(room.id, String(no));
      if (!mountedRef.current) return;
      setRoomMsg(r.ok ? { ok: true, text: 'دعوت اتاق فرستاده شد.' } : { ok: false, text: socialMessage(r.error) });
    });

  /** nonce is kept for the same text until it is accepted, so a retry after a network drop applies once */
  const nonceFor = (key: string) => {
    if (pendingNonce.current?.key !== key) pendingNonce.current = { key, nonce: randomId() };
    return pendingNonce.current.nonce;
  };

  const roomCase = useMemo(() => (room ? allCases.find((c) => c.id === room.caseId) ?? null : null), [room, allCases]);

  const handleAsk = () =>
    run('ask', async () => {
      const q = question.trim();
      if (!room || !roomCase || !q) return;
      if (room.qUsed >= room.qMax) {
        setRoomMsg({ ok: false, text: socialMessage('no_questions') });
        return;
      }
      const key = `q:${room.id}:${q}`;
      const ans = await askInterrogator(roomCase, q, state.aiMode).catch(() => null);
      if (!mountedRef.current) return;
      if (!ans) {
        setRoomMsg({ ok: false, text: socialMessage('offline') });
        return;
      }
      const r = await postToRoom(room.id, 'question', { q, a: ans.verdict, note: ans.hint ?? '' }, nonceFor(key));
      if (applyRoom(r)) {
        pendingNonce.current = null;
        setQuestion('');
        soundEngine.playClick();
      }
    });

  const handleVerdict = () =>
    run('verdict', async () => {
      const t = verdictText.trim();
      if (!room || !roomCase || !t) return;
      const key = `v:${room.id}:${t}`;
      const res = await judgeFinalVerdict(roomCase, t, state.aiMode).catch(() => null);
      if (!mountedRef.current) return;
      if (!res) {
        setRoomMsg({ ok: false, text: socialMessage('offline') });
        return;
      }
      const r = await postToRoom(room.id, 'verdict', { text: t, solved: res.solved, feedback: res.feedback }, nonceFor(key));
      if (applyRoom(r, res.solved ? 'آفرین تیم! حقیقت کشف شد.' : 'هنوز به حقیقت نرسیدید؛ با هم سؤال‌های بیشتری بپرسید.')) {
        pendingNonce.current = null;
        setVerdictText('');
        if (!res.solved) soundEngine.playWrongBuzz();
      }
    });

  const handleCopyCode = async () => {
    if (!room) return;
    soundEngine.playClick();
    if (await copyText(room.code)) flash('code');
  };

  /* ------------------------------------------------------------ render helpers */
  const nameOf = (no: number | null) => {
    if (!no) return 'کارآگاه';
    const m = room?.members.find((x) => x.no === no) ?? social.friends.find((f) => f.no === no);
    return m ? cardLabel(m) : `کارآگاه ${toPersianDigits(formatPlayerNo(no))}`;
  };

  const feedLine = (e: RoomEvent) => {
    switch (e.kind) {
      case 'join':
        return `${nameOf(e.by)} وارد اتاق شد`;
      case 'leave':
        return `${nameOf(e.by)} از اتاق رفت`;
      case 'host':
        return `${nameOf(e.by)} حالا سازنده اتاقه`;
      case 'start':
        return 'بازی شروع شد؛ با هم سؤال بپرسید!';
      case 'solved':
        return 'پرونده با همکاری حل شد!';
      default:
        return null;
    }
  };

  const busyLabel = (key: string, idle: string, working: string) => (busy === key ? working : idle);
  const me = room?.members.find((m) => m.me) ?? null;
  const inviteable = room && room.status === 'lobby' ? social.friends.filter((f) => !room.members.some((m) => m.no === f.no)) : [];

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
        aria-label="دوستان، اتاق بازی و باشگاه"
        className="relative max-h-[88%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_40px_rgba(3,6,14,0.88)] overflow-hidden"
      >
        {tab === 'room' && room && room.status !== 'closed' && roomCurtainDone !== `${room.id}:${room.status === 'lobby' ? 'l' : 'p'}` && (
          <EntryCurtain
            testId="room-entry-curtain"
            label={room.status === 'lobby' ? 'ورود به اتاق…' : 'پرونده مشترک باز می‌شود…'}
            onDone={() => setRoomCurtainDone(`${room.id}:${room.status === 'lobby' ? 'l' : 'p'}`)}
          />
        )}
        <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto mt-3 shrink-0" aria-hidden="true" />
        <div className="px-5 pt-3 pb-3.5 border-b border-[#263450] flex items-center justify-between gap-2">
          <h2 className="text-base font-black text-[#F8FAFC] leading-snug">دوستان، اتاق بازی و باشگاه</h2>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto noir-scroll p-5 space-y-4">
          {!signedIn ? (
            <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3 text-center">
              <p className="text-xs font-bold text-[#94A3B8] leading-[1.8]">
                برای گرفتن شناسه بازیکن، دعوت دوستان و بازی گروهی، اول وارد حساب گوگل شو. پیشرفتت سر جاش می‌مونه.
              </p>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onSignIn();
                }}
                className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
              >
                ورود با گوگل
              </button>
            </div>
          ) : (
            <>
              {/* my numeric id */}
              <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-[#94A3B8]">شناسه بازیکن من</div>
                  <div data-testid="social-my-id" dir="ltr" className="mt-1 text-lg font-black text-[#FBBF24] tabular-nums tracking-wider text-right">
                    {social.meNo ? (
                      toPersianDigits(formatPlayerNo(social.meNo))
                    ) : loading ? (
                      <span className="inline-block h-5 w-28 rounded-full bg-[#263450] animate-pulse align-middle" aria-label="در حال بارگذاری" />
                    ) : (
                      '—'
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="social-copy-id"
                  disabled={!social.meNo}
                  onClick={() => void handleCopyId()}
                  className="btn-3d btn-3d-navy h-[40px] px-3.5 rounded-[13px] text-[11px] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
                >
                  {copied === 'id' ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                  <span>{copied === 'id' ? 'کپی شد' : 'کپی'}</span>
                </button>
              </div>

              {banner && (
                <p role="status" className="text-[11px] font-bold text-[#FBBF24] leading-[1.7] text-center">
                  {banner}
                </p>
              )}

              {/* tabs */}
              <div className="grid grid-cols-3 gap-1.5 rounded-[16px] bg-[#0B101B] border border-[#263450] p-1">
                {(['friends', 'room', 'clubs'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    data-testid={`social-tab-${t}`}
                    onClick={() => {
                      soundEngine.playClick();
                      setTab(t);
                    }}
                    className={`h-[38px] rounded-[12px] text-xs font-black cursor-pointer transition-colors ${
                      tab === t ? 'bg-[#1D273D] text-[#FBBF24]' : 'text-[#94A3B8]'
                    }`}
                  >
                    {t === 'friends'
                      ? `دوستان${social.incoming.length ? ` (${toPersianDigits(social.incoming.length)})` : ''}`
                      : t === 'room'
                        ? `اتاق بازی${room ? ' •' : ''}`
                        : 'باشگاه'}
                  </button>
                ))}
              </div>

              <motion.div
                key={tab}
                data-testid={`social-pane-${tab}`}
                initial={reduce ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-4"
              >
              {tab === 'clubs' ? (
                <ClubsPanel onOpenProfile={openProfile} copyText={copyText} />
              ) : tab === 'friends' ? (
                <>
                  {/* invite by id */}
                  <form
                    className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleInvite();
                    }}
                  >
                    <h3 className="text-sm font-black text-[#F8FAFC]">شناسه بازیکن: دعوت یا دیدن پروفایل</h3>
                    <div className="flex gap-2">
                      <input
                        data-testid="social-invite-input"
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        autoComplete="off"
                        maxLength={12}
                        value={idInput}
                        onChange={(e) => {
                          setIdInput(e.target.value);
                          setInviteMsg(null);
                        }}
                        placeholder="۱۲۳۴ ۵۶۷۸"
                        aria-label="شناسه ۸ رقمی دوست"
                        className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/70 text-center tabular-nums tracking-wider"
                      />
                      <button
                        type="submit"
                        data-testid="social-invite-send"
                        disabled={busy === 'invite' || !idInput.trim()}
                        className="btn-3d btn-3d-mint h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
                      >
                        {busyLabel('invite', 'ارسال دعوت', 'در حال ارسال…')}
                      </button>
                    </div>
                    <button
                      type="button"
                      data-testid="social-view-profile"
                      disabled={!idInput.trim()}
                      onClick={handleView}
                      className="btn-3d btn-3d-navy w-full h-[38px] rounded-[13px] text-[11px] font-black text-[#F8FAFC] cursor-pointer disabled:opacity-60"
                    >
                      مشاهده پروفایل این شناسه
                    </button>
                    <Note msg={inviteMsg} />
                  </form>

                  {/* room invites */}
                  {social.roomInvites.length > 0 && (
                    <div className="rounded-[20px] bg-[#102428] border border-[#14B8A6]/55 p-4 space-y-2.5">
                      <h3 className="text-sm font-black text-[#F8FAFC]">دعوت به اتاق بازی</h3>
                      {social.roomInvites.map((i) => (
                        <div key={i.room} className="flex items-center gap-2.5">
                          <Avatar card={i.from} size={32} />
                          <div className="flex-1 min-w-0 text-[11px] font-bold text-[#94A3B8] leading-[1.7]">
                            <span className="text-[#F8FAFC] font-black">{cardLabel(i.from)}</span> تو رو به اتاق{' '}
                            <span dir="ltr" className="font-mono text-[#FBBF24]">{i.code}</span> دعوت کرد
                          </div>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void handleJoin(i.code)}
                            className="btn-3d btn-3d-amber h-[34px] px-3 rounded-[11px] text-[11px] font-black cursor-pointer disabled:opacity-65 shrink-0"
                          >
                            ورود
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* incoming requests */}
                  {social.incoming.length > 0 && (
                    <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
                      <h3 className="text-sm font-black text-[#F8FAFC]">درخواست‌های دوستی</h3>
                      {social.incoming.map((r) => (
                        <div key={r.link} className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => openProfile(r.no)}
                            aria-label={`پروفایل ${cardLabel(r)}`}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                          >
                            <Avatar card={r} size={34} />
                            <span className="flex-1 min-w-0">
                              <span dir="auto" className="block text-xs font-black text-[#F8FAFC] truncate">{cardLabel(r)}</span>
                              <span dir="ltr" className="block text-[10px] font-bold text-[#94A3B8] tabular-nums text-right">{toPersianDigits(formatPlayerNo(r.no))}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void handleRespond(r.link, true)}
                            className="btn-3d btn-3d-mint h-[34px] px-3 rounded-[11px] text-[11px] font-black cursor-pointer disabled:opacity-65"
                          >
                            قبول
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void handleRespond(r.link, false)}
                            className="btn-3d btn-3d-navy h-[34px] px-3 rounded-[11px] text-[11px] font-black cursor-pointer disabled:opacity-65"
                          >
                            رد
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* friends */}
                  <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
                    <h3 className="text-sm font-black text-[#F8FAFC]">
                      دوستان من {social.friends.length > 0 && <span className="text-[#94A3B8] text-xs">({toPersianDigits(social.friends.length)})</span>}
                    </h3>
                    {social.friends.length === 0 && loading && !social.meNo ? (
                      // first load without a cache: placeholders instead of a confusing "no friends yet"
                      <div className="space-y-2.5" data-testid="friends-skeleton" aria-busy="true" aria-label="در حال بارگذاری دوستان">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="flex items-center gap-2.5" aria-hidden="true">
                            <span className="w-[34px] h-[34px] rounded-full bg-[#263450] animate-pulse shrink-0" />
                            <span className="flex-1 space-y-1.5">
                              <span className="block h-3 w-28 rounded-full bg-[#263450] animate-pulse" />
                              <span className="block h-2.5 w-16 rounded-full bg-[#263450]/70 animate-pulse" />
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : social.friends.length === 0 ? (
                      <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.8]">
                        هنوز دوستی اضافه نکردی؛ شناسه‌ات رو برای دوستت بفرست یا شناسه اون رو بالا وارد کن.
                      </p>
                    ) : (
                      social.friends.map((f) => (
                        <div key={`${f.no}`} className="flex items-center gap-2.5">
                          <button
                            type="button"
                            data-testid={`friend-row-${f.no}`}
                            onClick={() => openProfile(f.no)}
                            aria-label={`پروفایل ${cardLabel(f)}`}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                          >
                            <Avatar card={f} size={34} online={f.online} />
                            <span className="flex-1 min-w-0">
                              <span dir="auto" className="block text-xs font-black text-[#F8FAFC] truncate">{cardLabel(f)}</span>
                              <span dir="ltr" className="block text-[10px] font-bold text-[#94A3B8] tabular-nums text-right">{toPersianDigits(formatPlayerNo(f.no))}</span>
                            </span>
                          </button>
                          {room?.status === 'lobby' && !room.members.some((m) => m.no === f.no) && (
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => void handleRoomInvite(f.no)}
                              className="btn-3d btn-3d-amber h-[32px] px-3 rounded-[11px] text-[10.5px] font-black cursor-pointer disabled:opacity-65"
                            >
                              دعوت به اتاق
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {/* outgoing invites + status */}
                  {social.outgoing.length > 0 && (
                    <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
                      <h3 className="text-sm font-black text-[#F8FAFC]">دعوت‌های فرستاده‌شده</h3>
                      {social.outgoing.map((o) => (
                        <div key={`${o.no}`} className="flex items-center gap-2.5">
                          <Avatar card={o} size={30} />
                          <div dir="auto" className="flex-1 min-w-0 text-xs font-black text-[#F8FAFC] truncate">{cardLabel(o)}</div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-black leading-none ${
                              o.status === 'rejected'
                                ? 'bg-[#28151D] text-[#FB7185] border border-[#9F1239]/60'
                                : 'bg-[#151D2E] text-[#FBBF24] border border-[#263450]'
                            }`}
                          >
                            {INVITE_STATUS_FA[o.status]}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : !room || room.status === 'closed' ? (
                <>
                  {room?.status === 'closed' && (
                    <p role="status" className="text-[11px] font-bold text-[#FBBF24] text-center">این اتاق بسته شد (زمانش تموم شده یا همه رفتن).</p>
                  )}
                  <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
                    <h3 className="text-sm font-black text-[#F8FAFC]">ساخت اتاق تازه</h3>
                    <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.8]">
                      یک پرونده انتخاب کن؛ تا ۴ کارآگاه با هم سؤال می‌پرسن و حقیقت رو کشف می‌کنن.
                    </p>
                    <select
                      data-testid="room-case-select"
                      value={caseId}
                      onChange={(e) => setCaseId(Number(e.target.value))}
                      aria-label="پرونده اتاق"
                      className="w-full h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3 text-xs font-bold text-[#F8FAFC]"
                    >
                      {unlockedCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="room-create"
                      disabled={busy !== null || unlockedCases.length === 0}
                      onClick={() => void handleCreate()}
                      className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65"
                    >
                      {busyLabel('create', 'ساخت اتاق', 'در حال ساخت…')}
                    </button>
                  </div>
                  <form
                    className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleJoin(codeInput);
                    }}
                  >
                    <h3 className="text-sm font-black text-[#F8FAFC]">ورود با کد اتاق</h3>
                    <div className="flex gap-2">
                      <input
                        data-testid="room-code-input"
                        type="text"
                        dir="ltr"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={7}
                        value={codeInput}
                        onChange={(e) => {
                          setCodeInput(normaliseRoomCode(e.target.value));
                          setRoomMsg(null);
                        }}
                        placeholder="ABCDE"
                        aria-label="کد ۵ حرفی اتاق"
                        className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/70 text-center font-mono tracking-[0.3em]"
                      />
                      <button
                        type="submit"
                        disabled={busy !== null || codeInput.length !== 5}
                        className="btn-3d btn-3d-mint h-[44px] px-4 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
                      >
                        {busyLabel('join', 'ورود', 'در حال ورود…')}
                      </button>
                    </div>
                  </form>
                  <Note msg={roomMsg} />
                </>
              ) : (
                <>
                  {/* live room */}
                  <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-[#94A3B8]">کد اتاق</div>
                        <div data-testid="room-code" dir="ltr" className="text-xl font-black text-[#FBBF24] font-mono tracking-[0.3em] text-right">
                          {room.code}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode()}
                        className="btn-3d btn-3d-navy h-[38px] px-3 rounded-[12px] text-[11px] font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copied === 'code' ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                        <span>{copied === 'code' ? 'کپی شد' : 'کپی کد'}</span>
                      </button>
                    </div>
                    <div className="text-xs font-black text-[#F8FAFC] leading-snug">
                      پرونده: <span className="text-[#2DD4BF]">{roomCase?.title ?? `پرونده ${toPersianDigits(room.caseId)}`}</span>
                    </div>
                    <div className="space-y-2">
                      {room.members.map((m) => (
                        <div key={m.no} className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => openProfile(m.no)}
                            aria-label={`پروفایل ${cardLabel(m)}`}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                          >
                            <Avatar card={m} size={32} online={m.online} />
                            <span dir="auto" className="flex-1 min-w-0 text-xs font-black text-[#F8FAFC] truncate">
                              {cardLabel(m)}
                              {m.me && <span className="text-[#94A3B8] font-bold"> (تو)</span>}
                            </span>
                          </button>
                          {m.host && <span className="px-2 py-0.5 rounded-full bg-[#241E14] text-[#FBBF24] text-[10px] font-black">سازنده</span>}
                          {room.status === 'lobby' && !m.host && (
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${m.ready ? 'bg-[#102428] text-[#2DD4BF]' : 'bg-[#151D2E] text-[#94A3B8]'}`}>
                              {m.ready ? 'آماده' : 'در انتظار'}
                            </span>
                          )}
                        </div>
                      ))}
                      {room.status === 'lobby' && (
                        <p className="text-[10.5px] font-bold text-[#94A3B8]">
                          {toPersianDigits(room.members.length)} از ۴ نفر • برای شروع دست‌کم ۲ نفر
                        </p>
                      )}
                    </div>
                  </div>

                  {room.status === 'lobby' && (
                    <div className="space-y-2.5">
                      {me && !me.host && (
                        <button
                          type="button"
                          data-testid="room-ready"
                          disabled={busy !== null}
                          onClick={() => void handleReady()}
                          className={`btn-3d ${me.ready ? 'btn-3d-navy' : 'btn-3d-mint'} w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65`}
                        >
                          {busyLabel('ready', me.ready ? 'هنوز آماده نیستم' : 'آماده‌ام', 'در حال ثبت…')}
                        </button>
                      )}
                      {room.isHost && (
                        <button
                          type="button"
                          data-testid="room-start"
                          disabled={busy !== null || !canStartRoom(room)}
                          onClick={() => void handleStart()}
                          className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65"
                        >
                          {busyLabel('start', canStartRoom(room) ? 'شروع بازی گروهی' : 'منتظر آماده شدن اعضا…', 'در حال شروع…')}
                        </button>
                      )}
                      {inviteable.length > 0 && (
                        <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2">
                          <h3 className="text-xs font-black text-[#F8FAFC]">دعوت دوستان به این اتاق</h3>
                          {inviteable.slice(0, 8).map((f) => (
                            <div key={f.no} className="flex items-center gap-2.5">
                              <Avatar card={f} size={28} online={f.online} />
                              <div dir="auto" className="flex-1 min-w-0 text-[11px] font-black text-[#F8FAFC] truncate">{cardLabel(f)}</div>
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => void handleRoomInvite(f.no)}
                                className="btn-3d btn-3d-amber h-[30px] px-3 rounded-[10px] text-[10.5px] font-black cursor-pointer disabled:opacity-65"
                              >
                                دعوت
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(room.status === 'playing' || room.status === 'finished') && (
                    <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3">
                      {roomCase && (
                        <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.9] whitespace-pre-line">{roomCase.preview}</p>
                      )}
                      <div className="flex items-center justify-between text-[11px] font-black">
                        <span className="text-[#F8FAFC]">سؤال‌های مشترک</span>
                        <span className="text-[#FBBF24] tabular-nums">
                          {toPersianDigits(room.qUsed)} / {toPersianDigits(room.qMax)}
                        </span>
                      </div>
                      <div data-testid="room-feed" className="space-y-2 max-h-[240px] overflow-y-auto noir-scroll">
                        {room.events.map((e) => {
                          if (e.kind === 'question') {
                            const v = (e.body.a ?? '') as VerdictType;
                            return (
                              <div key={e.id} className="rounded-[14px] bg-[#151D2E] border border-[#263450] px-3 py-2 space-y-1">
                                <div className="text-[10px] font-bold text-[#94A3B8]">{nameOf(e.by)}</div>
                                <div dir="auto" className="text-xs font-bold text-[#F8FAFC] leading-[1.7] break-words">{e.body.q}</div>
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                                    v === 'yes' ? 'bg-[#102428] text-[#2DD4BF]' : v === 'no' ? 'bg-[#28151D] text-[#FB7185]' : 'bg-[#241E14] text-[#FBBF24]'
                                  }`}
                                >
                                  {VERDICT_FA[v] ?? '—'}
                                </span>
                              </div>
                            );
                          }
                          if (e.kind === 'verdict') {
                            return (
                              <div key={e.id} className={`rounded-[14px] border px-3 py-2 space-y-1 ${e.body.solved ? 'bg-[#102428] border-[#14B8A6]/55' : 'bg-[#151D2E] border-[#263450]'}`}>
                                <div className="text-[10px] font-bold text-[#94A3B8]">حدس {nameOf(e.by)}</div>
                                <div dir="auto" className="text-xs font-bold text-[#F8FAFC] leading-[1.7] break-words">{e.body.text}</div>
                                {e.body.feedback && <div className="text-[10.5px] font-bold text-[#94A3B8] leading-[1.7] break-words">{e.body.feedback}</div>}
                              </div>
                            );
                          }
                          const line = feedLine(e);
                          return line ? (
                            <div key={e.id} className="text-center text-[10px] font-bold text-[#94A3B8]">
                              {line}
                            </div>
                          ) : null;
                        })}
                      </div>

                      {room.status === 'playing' && !roomCase && (
                        <p className="text-[11px] font-bold text-[#FBBF24] leading-[1.7]">
                          این پرونده هنوز روی گوشیت نیست؛ نسخه بازی رو به‌روز کن تا بتونی سؤال بپرسی.
                        </p>
                      )}

                      {room.status === 'playing' && roomCase && (
                        <>
                          <form
                            className="flex gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAsk();
                            }}
                          >
                            <input
                              data-testid="room-question-input"
                              type="text"
                              dir="auto"
                              maxLength={200}
                              value={question}
                              onChange={(e) => setQuestion(e.target.value)}
                              placeholder="سؤال بله/خیر بپرس…"
                              aria-label="سؤال مشترک"
                              disabled={room.qUsed >= room.qMax}
                              className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70 disabled:opacity-60"
                            />
                            <button
                              type="submit"
                              disabled={busy !== null || !question.trim() || room.qUsed >= room.qMax}
                              className="btn-3d btn-3d-mint h-[44px] px-3.5 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
                            >
                              {busyLabel('ask', 'بپرس', '…')}
                            </button>
                          </form>
                          <form
                            className="flex gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleVerdict();
                            }}
                          >
                            <input
                              data-testid="room-verdict-input"
                              type="text"
                              dir="auto"
                              maxLength={300}
                              value={verdictText}
                              onChange={(e) => setVerdictText(e.target.value)}
                              placeholder="حقیقت پنهان چیه؟"
                              aria-label="اعلام حقیقت"
                              className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#F59E0B] focus:outline-none px-3 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70"
                            />
                            <button
                              type="submit"
                              disabled={busy !== null || !verdictText.trim()}
                              className="btn-3d btn-3d-amber h-[44px] px-3.5 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
                            >
                              {busyLabel('verdict', 'اعلام', '…')}
                            </button>
                          </form>
                        </>
                      )}

                      {room.status === 'finished' && (
                        <div className="rounded-[14px] bg-[#102428] border border-[#14B8A6]/55 p-3 text-center space-y-1">
                          <div className="text-sm font-black text-[#2DD4BF]">پرونده با همکاری حل شد!</div>
                          <div className="text-[10.5px] font-bold text-[#94A3B8] leading-[1.7]">
                            جایزه همکاری (روزی تا ۳ بار) به‌زودی به سکه‌هات اضافه می‌شه.
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <Note msg={roomMsg} />
                  <button
                    type="button"
                    data-testid="room-leave"
                    disabled={busy !== null}
                    onClick={() => void handleLeave()}
                    className="btn-3d btn-3d-navy w-full h-[44px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-65"
                  >
                    {busyLabel('leave', room.status === 'finished' ? 'بستن اتاق' : 'خروج از اتاق', 'در حال خروج…')}
                  </button>
                </>
              )}
              </motion.div>
            </>
          )}
        </div>
      </motion.div>
      {viewingNo && (
        <PlayerProfileSheet playerNo={viewingNo} onClose={() => setViewingNo(null)} onInvite={inviteByNo} />
      )}
    </div>
  );
};

export default SocialModal;
