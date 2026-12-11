/**
 * 1.3.3 part 3: «چالش‌ها» — list → short rules before entry → play (time bar, question / verdict counters, strict AI)
 * → end (success / fail / quit). Bottom sheet in the same card / button / colour language as the story sheet.
 *
 *  - Entry conditions, attempts and the reward come from the server (migration 023); the server re-checks every
 *    rule on finish and grants the reward exactly once (coin grant `chal:<attempt>`), which the app collects
 *    like every grant (onReward → collectServerRewards).
 *  - One AI call at a time; a question counts only when it was answered. The run is kept per attempt in
 *    localStorage so a killed app resumes with the same counters; a finish whose answer was lost is resent.
 *  - The clock ticks only while playing (4 Hz, no work besides one state update), nothing runs when closed.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { MysteryCase, PlayerState, VerdictType } from '../types/game';
import { toPersianDigits } from '../logic/gameRules';
import {
  BADGE_FA,
  END_REASON_FA,
  PERIOD_FA,
  afterQuestion,
  afterVerdict,
  canAsk,
  canVerdict,
  challengeMessage,
  checkEnd,
  formatClock,
  newRun,
  timeFraction,
  type ChallengeAttempt,
  type ChallengeDef,
  type ChallengeRun,
} from '../logic/challenges';
import {
  clearRunState,
  fetchChallenges,
  finishChallenge,
  flushPendingFinish,
  readRunState,
  saveRunState,
  startChallenge,
  type ChallengeFeedItem,
} from '../services/challengesApi';
import { askInterrogator, judgeFinalVerdict } from '../services/aiClient';
import { randomId } from '../logic/rewards';
import { soundEngine } from '../audio/soundEngine';
import { CheckIcon, ChevronLeftIcon, CloseIcon, PadlockIcon } from './icons/DetectiveIcons';
import { useAndroidBack } from './useAndroidBack';
import { useReducedMotion } from './MotionPreference';
import { EntryCurtain } from './EntryCurtain';

interface ChallengesModalProps {
  state: PlayerState;
  allCases: MysteryCase[];
  signedIn: boolean;
  onSignIn: () => void;
  /** a server-confirmed success with coins: collect the coin grant (exactly once on the server) */
  onReward: () => void;
  onClose: () => void;
}

const VERDICT_FA: Record<VerdictType, string> = { yes: 'بله', no: 'نه', close: 'نزدیکی', irrelevant: 'بی‌ربط' };
const fa = (n: number) => toPersianDigits(n);
/** m:ss in Persian digits, isolated left-to-right so it never reorders inside a Persian sentence */
const clock = (ms: number) => `\u2066${toPersianDigits(formatClock(ms))}\u2069`;

type View =
  | { kind: 'list' }
  | { kind: 'rules'; id: string }
  | { kind: 'play' }
  | { kind: 'end' };

export const ChallengesModal: React.FC<ChallengesModalProps> = ({ state, allCases, signedIn, onSignIn, onReward, onClose }) => {
  const reduce = useReducedMotion();
  const [defs, setDefs] = useState<ChallengeDef[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [attempt, setAttempt] = useState<ChallengeAttempt | null>(null);
  const [run, setRun] = useState<ChallengeRun>(newRun);
  const runRef = useRef(run);
  runRef.current = run;
  const [feed, setFeed] = useState<ChallengeFeedItem[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [question, setQuestion] = useState('');
  const [verdictText, setVerdictText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'start' | 'finish'>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [result, setResult] = useState<ChallengeAttempt | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [resumeOffer, setResumeOffer] = useState<ChallengeAttempt | null>(null);
  const [curtainDoneFor, setCurtainDoneFor] = useState<string | null>(null);

  const mounted = useRef(true);
  const startNonce = useRef<{ id: string; nonce: string } | null>(null);
  const finishing = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const feedEnd = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const caseById = useMemo(() => new Map(allCases.map((c) => [c.id, c])), [allCases]);
  const playCase = attempt ? caseById.get(attempt.caseId) ?? null : null;

  /* ------------------------------------------------------------ list */
  const load = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setListError(null);
    // a finish whose answer was lost: resend first, so the list shows the right status
    const flushed = await flushPendingFinish().catch(() => null);
    if (flushed && flushed.attempt.status === 'success' && flushed.attempt.reward.coins > 0) onReward();
    const r = await fetchChallenges();
    if (!mounted.current) return;
    setLoading(false);
    if ('error' in r) {
      setListError(challengeMessage(r.error));
      return;
    }
    setDefs(r.defs);
    // an attempt still running on the server (the app was closed mid-way)
    if (r.active && r.active.status === 'active' && !attempt) setResumeOffer(r.active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, onReward]);

  useEffect(() => {
    void load();
  }, [load]);

  /* ------------------------------------------------------------ clock (only while playing) */
  useEffect(() => {
    if (view.kind !== 'play') return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [view.kind]);

  useEffect(() => {
    if (view.kind !== 'play' || !attempt) return;
    const next = checkEnd(run, attempt.rules, now, attempt.localDeadline);
    if (next !== run) setRun(next);
  }, [now, run, attempt, view.kind]);

  // persist the run (never reset by a kill / reopen)
  useEffect(() => {
    if (attempt && view.kind === 'play') saveRunState(attempt.id, run, feed);
  }, [attempt, run, feed, view.kind]);

  useEffect(() => {
    feedEnd.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [feed.length, reduce]);

  /* ------------------------------------------------------------ finish (exactly once per attempt) */
  const sendFinish = useCallback(
    async (a: ChallengeAttempt, r: ChallengeRun) => {
      if (!r.end || finishing.current) return;
      finishing.current = true;
      setBusy('finish');
      setFinishError(null);
      const res = await finishChallenge(a.id, r.end.result, r.questions, r.verdicts, r.hints);
      finishing.current = false;
      if (!mounted.current) return;
      setBusy(null);
      if ('error' in res) {
        setFinishError(
          res.error === 'offline'
            ? 'نتیجه روی گوشی نگه داشته شد و با وصل شدن اینترنت ثبت می‌شود.'
            : challengeMessage(res.error)
        );
        return;
      }
      clearRunState();
      setResult(res.attempt);
      if (res.attempt.status === 'success') {
        soundEngine.playCelebrationFanfare();
        if (res.attempt.reward.coins > 0) onReward();
      }
      // refresh attempts / done flags quietly
      fetchChallenges().then((l) => {
        if (mounted.current && !('error' in l)) setDefs(l.defs);
      });
    },
    [onReward]
  );

  useEffect(() => {
    if (view.kind === 'play' && attempt && run.end) {
      if (run.end.result === 'fail') soundEngine.playWrongBuzz();
      setView({ kind: 'end' });
      void sendFinish(attempt, run);
    }
  }, [run, attempt, view.kind, sendFinish]);

  /* ------------------------------------------------------------ start / resume */
  const enterPlay = (a: ChallengeAttempt) => {
    const saved = readRunState(a.id);
    setAttempt(a);
    setRun(saved?.run ?? newRun());
    setFeed(saved?.feed ?? []);
    setResult(null);
    setFinishError(null);
    setMsg(null);
    setQuestion('');
    setVerdictText('');
    setNow(Date.now());
    setView({ kind: 'play' });
  };

  const handleStart = async (d: ChallengeDef) => {
    if (busy) return;
    if (!caseById.get(d.caseId)) {
      setMsg('این پرونده هنوز روی گوشیت نیست؛ بازی را به‌روز کن.');
      return;
    }
    soundEngine.playStampThud();
    setBusy('start');
    setMsg(null);
    // the same tap retried after a network drop reuses its nonce: never two attempts for one tap
    if (!startNonce.current || startNonce.current.id !== d.id) startNonce.current = { id: d.id, nonce: randomId() };
    const r = await startChallenge(d.id, startNonce.current.nonce);
    if (!mounted.current) return;
    setBusy(null);
    if ('error' in r) {
      setMsg(challengeMessage(r.error));
      if (r.error !== 'offline' && r.error !== 'rate_limited') startNonce.current = null;
      return;
    }
    startNonce.current = null;
    clearRunState();
    enterPlay(r.attempt);
  };

  const handleResume = () => {
    if (!resumeOffer) return;
    const saved = readRunState(resumeOffer.id);
    setResumeOffer(null);
    if (!saved) {
      // counters unknown on this phone: the attempt cannot be trusted, it ends as quit
      const r: ChallengeRun = { ...newRun(), end: { result: 'quit', why: 'quit' } };
      setAttempt(resumeOffer);
      setRun(r);
      setView({ kind: 'end' });
      void sendFinish(resumeOffer, r);
      return;
    }
    enterPlay(resumeOffer);
  };

  /* ------------------------------------------------------------ play actions */
  const handleAsk = async () => {
    const q = question.trim();
    if (!attempt || !playCase || !q || !canAsk(run, attempt.rules, Date.now(), attempt.localDeadline)) return;
    setRun((r) => ({ ...r, pending: true }));
    setMsg(null);
    const ac = new AbortController();
    abortRef.current = ac;
    const ans = await askInterrogator(playCase, q, state.aiMode, { signal: ac.signal, clientMsgId: randomId() }).catch(() => null);
    if (!mounted.current || ac.signal.aborted || runRef.current.end) return;
    if (!ans) {
      // network error: the question does not count
      setRun((r) => ({ ...r, pending: false }));
      setMsg(challengeMessage('offline'));
      return;
    }
    soundEngine.playClick();
    setFeed((f) => [...f, { kind: 'q', text: q, verdict: ans.verdict }]);
    setQuestion('');
    setRun((r) => checkEnd(afterQuestion(r), attempt.rules, Date.now(), attempt.localDeadline));
  };

  const handleVerdict = async () => {
    const t = verdictText.trim();
    if (!attempt || !playCase || !t || !canVerdict(run, attempt.rules, Date.now(), attempt.localDeadline)) return;
    setRun((r) => ({ ...r, pending: true }));
    setMsg(null);
    const res = await judgeFinalVerdict(playCase, t, state.aiMode, { clientMsgId: randomId() }).catch(() => null);
    if (!mounted.current) return;
    if (runRef.current.end) return; // quit while the judge was thinking
    if (!res) {
      setRun((r) => ({ ...r, pending: false }));
      setMsg(challengeMessage('offline'));
      return;
    }
    setFeed((f) => [...f, { kind: 'v', text: t, solved: res.solved, feedback: res.solved ? '' : res.feedback }]);
    setVerdictText('');
    if (!res.solved) soundEngine.playWrongBuzz();
    setRun((r) => {
      const next = afterVerdict(r, attempt.rules, res.solved);
      return next.end ? next : checkEnd(next, attempt.rules, Date.now(), attempt.localDeadline);
    });
  };

  const doQuit = () => {
    setConfirmQuit(false);
    abortRef.current?.abort();
    setRun((r) => (r.end ? r : { ...r, pending: false, end: { result: 'quit', why: 'quit' } }));
  };

  /* ------------------------------------------------------------ back / close */
  const back = () => {
    if (confirmQuit) setConfirmQuit(false);
    else if (view.kind === 'play') setConfirmQuit(true);
    else if (view.kind === 'rules') setView({ kind: 'list' });
    else if (view.kind === 'end') {
      if (busy === 'finish') return;
      setView({ kind: 'list' });
      setAttempt(null);
    } else onClose();
  };
  useAndroidBack(back);

  /* ------------------------------------------------------------ render */
  const slide = reduce
    ? { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } }
    : { initial: { opacity: 0, x: -18 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 14 } };

  const ruleLines = (d: Pick<ChallengeDef, 'rules' | 'reward' | 'period' | 'attempts'>) => [
    `سقف سؤال: ${fa(d.rules.maxQuestions)} سؤال بله/خیر`,
    `زمان: ${clock(d.rules.timeS * 1000)} دقیقه`,
    `فرصت اعلام حقیقت: ${fa(d.rules.maxVerdicts)} بار`,
    d.rules.hints === 'banned' ? 'راهنما ممنوع است' : 'راهنما مجاز است',
    d.rules.aiStrict ? 'بازجو فقط بله / نه / بی‌ربط جواب می‌دهد' : '',
    `${PERIOD_FA[d.period]} — ${fa(d.attempts)} فرصت در هر دوره`,
  ].filter(Boolean);

  const rewardLine = (d: { reward: { coins: number; badge: string | null } }) =>
    `${fa(d.reward.coins)} سکه${d.reward.badge ? ` + ${BADGE_FA[d.reward.badge] ?? 'نشان'}` : ''}`;

  const challengeRow = (d: ChallengeDef) => {
    const blocked = Boolean(d.lock) || d.done || d.attemptsLeft <= 0;
    const status = d.lock ? challengeMessage(d.lock) : d.done ? 'این دوره کامل شد ✓' : d.attemptsLeft <= 0 ? challengeMessage('no_attempts') : `${fa(d.attemptsLeft)} فرصت باقی‌مانده`;
    return (
      <button
        key={d.id}
        type="button"
        data-testid={`challenge-${d.id}`}
        onClick={() => {
          soundEngine.playPaperRustle();
          setMsg(null);
          setView({ kind: 'rules', id: d.id });
        }}
        className={`w-full rounded-[20px] border p-4 text-right flex items-center gap-3 transition-colors cursor-pointer ${
          blocked ? 'bg-[#151D2E] border-[#263450]/70' : 'bg-[#1D273D] border-[#263450] hover:border-[#F59E0B]/60'
        }`}
      >
        <span
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[10px] font-black ${
            d.done ? 'bg-[#14B8A6] text-[#0B101B]' : d.lock ? 'bg-[#1D273D] text-[#94A3B8]' : 'bg-[#241E14] text-[#FBBF24] border border-[#F59E0B]/50'
          }`}
        >
          {d.done ? <CheckIcon size={16} /> : d.lock ? <PadlockIcon size={16} /> : PERIOD_FA[d.period]}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center justify-between gap-2">
            <span className="text-sm font-black text-[#F8FAFC] truncate">{d.title}</span>
            <span className="text-[10.5px] font-black text-[#FBBF24] tabular-nums shrink-0">{rewardLine(d)}</span>
          </span>
          <span className="block text-[11px] font-bold text-[#94A3B8] leading-[1.7] mt-0.5">{d.desc}</span>
          <span className={`block text-[10.5px] font-bold mt-1 ${blocked ? 'text-[#94A3B8]' : 'text-[#2DD4BF]'}`}>
            {fa(d.rules.maxQuestions)} سؤال • {clock(d.rules.timeS * 1000)} دقیقه • {status}
          </span>
        </span>
        <ChevronLeftIcon size={16} className="text-[#94A3B8]" />
      </button>
    );
  };

  const renderList = () => (
    <>
      <p className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.85]">
        پرونده‌های آشنا، این بار با قانون سخت: سؤال کم، زمان محدود و بدون راهنما. جایزه فقط بعد از تأیید سرور و یک‌بار در هر دوره
        واریز می‌شود.
      </p>
      {resumeOffer && (
        <div className="rounded-[20px] bg-[#241E14] border border-[#F59E0B]/55 p-4 space-y-2" data-testid="challenge-resume">
          <p className="text-[11.5px] font-bold text-[#F8FAFC] leading-[1.8]">یک چالش نیمه‌کاره داری؛ زمانش هنوز تمام نشده.</p>
          <button type="button" onClick={handleResume} className="btn-3d btn-3d-amber w-full h-[42px] rounded-[14px] text-xs font-black cursor-pointer">
            ادامه چالش
          </button>
        </div>
      )}
      {listError && (
        <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3 text-center">
          <p role="status" className="text-[11.5px] font-bold text-[#FB7185] leading-[1.8]">{listError}</p>
          <button type="button" onClick={() => void load()} className="btn-3d btn-3d-navy w-full h-[42px] rounded-[14px] text-xs font-black cursor-pointer">
            دوباره امتحان کن
          </button>
        </div>
      )}
      {!defs && loading &&
        [0, 1, 2].map((i) => (
          <div key={i} className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2" aria-hidden="true">
            <span className="block h-4 w-32 rounded-full bg-[#263450] animate-pulse" />
            <span className="block h-3 w-full rounded-full bg-[#263450]/70 animate-pulse" />
          </div>
        ))}
      {defs?.map(challengeRow)}
      {defs && defs.length === 0 && <p className="text-center text-[11.5px] font-bold text-[#94A3B8]">فعلاً چالشی فعال نیست.</p>}
    </>
  );

  const renderRules = (d: ChallengeDef) => {
    const blocked = d.lock ?? (d.done ? 'already_done' : d.attemptsLeft <= 0 ? 'no_attempts' : null);
    const c = caseById.get(d.caseId);
    return (
      <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3" data-testid="challenge-rules">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-[#F8FAFC]">{d.title}</h3>
          <span className="text-[10.5px] font-black text-[#94A3B8]">{PERIOD_FA[d.period]}</span>
        </div>
        <p className="text-[12px] font-bold text-[#CBD5E1] leading-[1.9]">{d.desc}</p>
        {c && <p className="text-[11px] font-bold text-[#94A3B8]">پرونده: «{c.title}»</p>}
        <div className="rounded-[16px] bg-[#151D2E] border border-[#263450] p-3 space-y-1.5">
          <div className="text-[11px] font-black text-[#FBBF24]">قوانین</div>
          {ruleLines(d).map((l) => (
            <p key={l} className="text-[11.5px] font-bold text-[#F8FAFC] leading-[1.7]">• {l}</p>
          ))}
          <p className="text-[11.5px] font-bold text-[#2DD4BF] leading-[1.7]">• جایزه: {rewardLine(d)}</p>
          {d.bestMs !== null && (
            <p className="text-[11px] font-bold text-[#94A3B8]">بهترین زمانت: {clock((d.bestMs))}</p>
          )}
        </div>
        <p className="text-[10.5px] font-bold text-[#94A3B8] leading-[1.7]">با شروع، یک فرصت مصرف می‌شود. خروج وسط چالش یعنی شکست.</p>
        {msg && <p role="status" className="text-[11px] font-bold text-[#FB7185] leading-[1.7]">{msg}</p>}
        <button
          type="button"
          data-testid="challenge-start"
          disabled={Boolean(blocked) || busy !== null}
          onClick={() => void handleStart(d)}
          className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-60"
        >
          {busy === 'start' ? 'در حال شروع…' : blocked ? challengeMessage(blocked) : `شروع چالش (${fa(d.attemptsLeft)} فرصت)`}
        </button>
      </div>
    );
  };

  const renderPlay = () => {
    if (!attempt) return null;
    const left = attempt.localDeadline - now;
    const frac = timeFraction(now, attempt.localDeadline, attempt.rules.timeS);
    const low = left < 30000;
    const qLeft = attempt.rules.maxQuestions - run.questions;
    return (
      <div className="space-y-3" data-testid="challenge-play">
        <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-[11px] font-black">
            <span className="text-[#F8FAFC]">زمان باقی‌مانده</span>
            <span data-testid="challenge-clock" className={`tabular-nums ${low ? 'text-[#FB7185]' : 'text-[#FBBF24]'}`}>
              {clock((left))}
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#0B101B] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
            <div
              className={`h-full rounded-full ${low ? 'bg-[#FB7185]' : 'bg-gradient-to-l from-[#F59E0B] to-[#14B8A6]'}`}
              style={{ width: `${frac * 100}%`, transition: reduce ? 'none' : 'width 250ms linear' }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-[12px] bg-[#151D2E] border border-[#263450] px-3 py-2 text-center">
              <div className="text-[10px] font-bold text-[#94A3B8]">سؤال‌ها</div>
              <div data-testid="challenge-q-counter" className="text-sm font-black text-[#F8FAFC] tabular-nums">
                {fa(run.questions)} / {fa(attempt.rules.maxQuestions)}
              </div>
            </div>
            <div className="rounded-[12px] bg-[#151D2E] border border-[#263450] px-3 py-2 text-center">
              <div className="text-[10px] font-bold text-[#94A3B8]">اعلام حقیقت</div>
              <div className="text-sm font-black text-[#F8FAFC] tabular-nums">
                {fa(run.verdicts)} / {fa(attempt.rules.maxVerdicts)}
              </div>
            </div>
          </div>
        </div>

        {playCase && (
          <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-2">
            <h3 className="text-[12.5px] font-black text-[#F8FAFC]">{playCase.title}</h3>
            <p className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.9] whitespace-pre-line">{playCase.preview}</p>
          </div>
        )}

        {feed.length > 0 && (
          <div data-testid="challenge-feed" className="space-y-2 max-h-[220px] overflow-y-auto noir-scroll">
            {feed.map((e, i) =>
              e.kind === 'q' ? (
                <div key={i} className="rounded-[14px] bg-[#151D2E] border border-[#263450] px-3 py-2 flex items-start justify-between gap-2">
                  <div dir="auto" className="text-xs font-bold text-[#F8FAFC] leading-[1.7] break-words min-w-0">{e.text}</div>
                  <span
                    className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                      e.verdict === 'yes' ? 'bg-[#102428] text-[#2DD4BF]' : e.verdict === 'no' ? 'bg-[#28151D] text-[#FB7185]' : 'bg-[#241E14] text-[#FBBF24]'
                    }`}
                  >
                    {VERDICT_FA[e.verdict as VerdictType] ?? '—'}
                  </span>
                </div>
              ) : (
                <div key={i} className={`rounded-[14px] border px-3 py-2 space-y-1 ${e.solved ? 'bg-[#102428] border-[#14B8A6]/55' : 'bg-[#151D2E] border-[#263450]'}`}>
                  <div className="text-[10px] font-bold text-[#94A3B8]">حدس تو</div>
                  <div dir="auto" className="text-xs font-bold text-[#F8FAFC] leading-[1.7] break-words">{e.text}</div>
                  {e.feedback && <div className="text-[10.5px] font-bold text-[#94A3B8] leading-[1.7] break-words">{e.feedback}</div>}
                </div>
              )
            )}
            <div ref={feedEnd} />
          </div>
        )}

        {msg && <p role="status" className="text-[11px] font-bold text-[#FB7185] leading-[1.7] text-center">{msg}</p>}

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void handleAsk();
          }}
        >
          <input
            data-testid="challenge-question-input"
            type="text"
            dir="auto"
            maxLength={200}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={qLeft > 0 ? 'سؤال بله/خیر بپرس…' : 'سؤال‌ها تمام شد؛ حقیقت را اعلام کن'}
            aria-label="سؤال"
            disabled={qLeft <= 0 || run.pending}
            className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70 disabled:opacity-60"
          />
          <button
            type="submit"
            data-testid="challenge-ask"
            disabled={run.pending || !question.trim() || qLeft <= 0}
            className="btn-3d btn-3d-mint h-[44px] px-3.5 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
          >
            {run.pending ? '…' : 'بپرس'}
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
            data-testid="challenge-verdict-input"
            type="text"
            dir="auto"
            maxLength={300}
            value={verdictText}
            onChange={(e) => setVerdictText(e.target.value)}
            placeholder="حقیقت پنهان چیه؟"
            aria-label="اعلام حقیقت"
            disabled={run.pending}
            className="flex-1 min-w-0 h-[44px] rounded-[14px] bg-[#151D2E] border border-[#263450] focus:border-[#F59E0B] focus:outline-none px-3 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70 disabled:opacity-60"
          />
          <button
            type="submit"
            data-testid="challenge-verdict"
            disabled={run.pending || !verdictText.trim()}
            className="btn-3d btn-3d-amber h-[44px] px-3.5 rounded-[14px] text-xs font-black whitespace-nowrap cursor-pointer disabled:opacity-65"
          >
            {run.pending ? '…' : 'اعلام'}
          </button>
        </form>
        <button
          type="button"
          data-testid="challenge-quit"
          onClick={() => setConfirmQuit(true)}
          className="w-full h-[38px] rounded-[13px] text-[11px] font-black text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
        >
          خروج از چالش
        </button>
      </div>
    );
  };

  const renderEnd = () => {
    const local = run.end;
    const final = result;
    const status = final ? final.status : local?.result ?? 'fail';
    const why = final ? (final.status === 'success' ? 'solved' : final.reason ?? local?.why ?? 'quit') : local?.why ?? 'quit';
    const ok = status === 'success';
    return (
      <div
        data-testid={`challenge-end-${status}`}
        className={`rounded-[20px] border p-4 space-y-3 text-center ${ok ? 'bg-[#102428] border-[#14B8A6]/55' : 'bg-[#1D273D] border-[#263450]'}`}
      >
        <div className={`text-base font-black ${ok ? 'text-[#2DD4BF]' : status === 'quit' ? 'text-[#FBBF24]' : 'text-[#FB7185]'}`}>
          {ok ? 'چالش با موفقیت تمام شد!' : status === 'quit' ? 'از چالش خارج شدی' : 'چالش شکست خورد'}
        </div>
        <p className="text-[12px] font-bold text-[#CBD5E1] leading-[1.8]">{END_REASON_FA[why] ?? END_REASON_FA.quit}</p>
        {busy === 'finish' && <p className="text-[11px] font-bold text-[#94A3B8]">در حال ثبت نتیجه روی سرور…</p>}
        {final && ok && (
          <div className="rounded-[16px] bg-[#151D2E] border border-[#263450] p-3 space-y-1">
            {final.reward.coins > 0 ? (
              <p className="text-[12px] font-black text-[#FBBF24]">+{fa(final.reward.coins)} سکه واریز شد</p>
            ) : (
              <p className="text-[11px] font-bold text-[#94A3B8]">جایزه این دوره قبلاً گرفته شده.</p>
            )}
            {final.reward.badge && <p className="text-[11px] font-black text-[#2DD4BF]">{BADGE_FA[final.reward.badge] ?? 'نشان جدید'}</p>}
            {final.timeMs !== null && (
              <p className="text-[11px] font-bold text-[#94A3B8]">
                زمان: {clock((final.timeMs))}
                {final.record ? ' — رکورد تازه!' : ''}
              </p>
            )}
          </div>
        )}
        {final && ok && playCase && (
          <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.8]">حقیقت: {playCase.hiddenTruth}</p>
        )}
        {finishError && (
          <>
            <p role="status" className="text-[11px] font-bold text-[#FB7185] leading-[1.7]">{finishError}</p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => attempt && void sendFinish(attempt, run)}
              className="btn-3d btn-3d-navy w-full h-[42px] rounded-[14px] text-xs font-black cursor-pointer disabled:opacity-60"
            >
              ارسال دوباره نتیجه
            </button>
          </>
        )}
        <button
          type="button"
          data-testid="challenge-back-to-list"
          disabled={busy === 'finish'}
          onClick={() => {
            soundEngine.playClick();
            setAttempt(null);
            setView({ kind: 'list' });
          }}
          className="btn-3d btn-3d-amber w-full h-[44px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-60"
        >
          بازگشت به چالش‌ها
        </button>
      </div>
    );
  };

  const rulesDef = view.kind === 'rules' ? defs?.find((d) => d.id === view.id) ?? null : null;
  const title =
    view.kind === 'rules' && rulesDef ? rulesDef.title : (view.kind === 'play' || view.kind === 'end') && attempt ? defs?.find((d) => d.id === attempt.challenge)?.title ?? 'چالش' : 'چالش‌ها';

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end bg-[#05080F]/78 backdrop-blur-[2px]">
      <div className="flex-1" onClick={() => (view.kind === 'play' ? setConfirmQuit(true) : view.kind === 'end' && busy ? undefined : onClose())} aria-hidden="true" />
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 350, damping: 32 }}
        role="dialog"
        aria-modal="true"
        aria-label="چالش‌ها"
        data-testid="challenges-modal"
        className="max-h-[90%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_40px_rgba(3,6,14,0.88)] overflow-hidden relative"
      >
        {view.kind === 'play' && attempt && curtainDoneFor !== attempt.id && (
          <EntryCurtain testId="challenge-entry-curtain" label="چالش شروع شد…" onDone={() => setCurtainDoneFor(attempt.id)} />
        )}
        <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto mt-3 shrink-0" aria-hidden="true" />
        <div className="px-5 pt-3 pb-3.5 border-b border-[#263450] flex items-center justify-between gap-2">
          <h2 className="text-base font-black text-[#F8FAFC] leading-snug truncate">{title}</h2>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              if (view.kind === 'list') onClose();
              else back();
            }}
            aria-label={view.kind === 'list' ? 'بستن' : 'بازگشت'}
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            {view.kind === 'list' || view.kind === 'play' ? <CloseIcon size={16} /> : <ChevronLeftIcon size={16} className="rotate-180" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto noir-scroll p-5 space-y-3">
          {!signedIn ? (
            <div className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3 text-center">
              <p className="text-xs font-bold text-[#94A3B8] leading-[1.8]">
                نتیجه و جایزه چالش‌ها روی سرور ثبت می‌شود؛ برای شرکت اول وارد حساب گوگل شو. پیشرفتت سر جاش می‌مونه.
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
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={view.kind} {...slide} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }} className="space-y-3">
                {view.kind === 'list' && renderList()}
                {view.kind === 'rules' && (rulesDef ? renderRules(rulesDef) : renderList())}
                {view.kind === 'play' && renderPlay()}
                {view.kind === 'end' && renderEnd()}
              </motion.div>
            </AnimatePresence>
          )}
        </div>

        {confirmQuit && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#05080F]/80 p-6" role="alertdialog" aria-label="خروج از چالش">
            <div className="w-full rounded-[22px] bg-[#1D273D] border border-[#263450] p-5 space-y-3 text-center">
              <div className="text-sm font-black text-[#F8FAFC]">از چالش خارج می‌شوی؟</div>
              <p className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.8]">این فرصت مصرف شده و نتیجه «خروج» ثبت می‌شود.</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="challenge-quit-confirm"
                  onClick={doQuit}
                  className="btn-3d btn-3d-navy h-[42px] rounded-[14px] text-xs font-black cursor-pointer"
                >
                  خروج
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmQuit(false)}
                  className="btn-3d btn-3d-amber h-[42px] rounded-[14px] text-xs font-black cursor-pointer"
                >
                  ادامه می‌دهم
                </button>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
};
