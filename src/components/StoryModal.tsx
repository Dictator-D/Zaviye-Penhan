/**
 * 1.3.3 part 3: «حالت داستانی» — chapter list → chapter view (intro → case → clues → decision → conclusion).
 * Bottom sheet in the same card / button / colour language as the social hub. Each stage card animates in
 * (short fade + slide, nothing when reduce-motion is on); every action is applied to the CURRENT stage only
 * (logic/story.ts), so double taps or a stale screen can never skip a stage. Progress saves locally at once and
 * to the cloud when signed in (services/storyStore.ts).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { MysteryCase, PlayerState } from '../types/game';
import { isCaseUnlocked, toPersianDigits } from '../logic/gameRules';
import { STORY_CHAPTERS, STORY_TITLE, type StoryChapter } from '../data/storyChapters';
import { chapterLock, chapterProgress, currentStage, decisionEvidence, isChapterDone } from '../logic/story';
import { storyAction, useStory } from '../services/storyStore';
import { soundEngine } from '../audio/soundEngine';
import { CheckIcon, ChevronLeftIcon, CloseIcon, PadlockIcon } from './icons/DetectiveIcons';
import { useAndroidBack } from './useAndroidBack';
import { useReducedMotion } from './MotionPreference';

interface StoryModalProps {
  state: PlayerState;
  allCases: MysteryCase[];
  /** opens a case of the story in the normal case screen (the sheet closes) */
  onOpenCase: (caseId: number) => void;
  onClose: () => void;
}

export const StoryModal: React.FC<StoryModalProps> = ({ state, allCases, onOpenCase, onClose }) => {
  const story = useStory();
  const reduce = useReducedMotion();
  const [openId, setOpenId] = useState<string | null>(() => {
    // reopen the chapter in progress (e.g. after coming back from its case)
    const active = STORY_CHAPTERS.find((c) => {
      const p = chapterProgress(story, c.id);
      return p.stage > 0 && p.stage < c.stages.length;
    });
    return active?.id ?? null;
  });
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const tapLock = useRef(false);

  useAndroidBack(() => {
    if (openId) setOpenId(null);
    else onClose();
  });

  const caseById = useMemo(() => new Map(allCases.map((c) => [c.id, c])), [allCases]);
  const unlocked = (id: number) => {
    const c = caseById.get(id);
    return c ? isCaseUnlocked(c, state, allCases) : false;
  };
  const chapter = openId ? STORY_CHAPTERS.find((c) => c.id === openId) ?? null : null;
  const stage = chapter ? currentStage(story, chapter) : null;

  useEffect(() => setFeedback(null), [stage?.id]);

  /** one tap = one action, even on a slow device */
  const act = (fn: () => void) => {
    if (tapLock.current) return;
    tapLock.current = true;
    try {
      fn();
    } finally {
      window.setTimeout(() => (tapLock.current = false), 350);
    }
  };

  const slide = reduce
    ? { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 1 } }
    : { initial: { opacity: 0, x: -18 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 14 } };

  const chapterRow = (ch: StoryChapter, i: number) => {
    const lock = chapterLock(story, i, unlocked);
    const p = chapterProgress(story, ch.id);
    const done = isChapterDone(story, ch);
    const lockText =
      !lock.open && lock.reason === 'case'
        ? `بعد از باز شدن پرونده «${caseById.get(ch.caseId)?.title ?? ''}» در مسیر فصل ۱`
        : 'بعد از تمام کردن فصل قبل';
    return (
      <button
        key={ch.id}
        type="button"
        data-testid={`story-chapter-${ch.id}`}
        disabled={!lock.open}
        onClick={() => {
          soundEngine.playPaperRustle();
          setOpenId(ch.id);
        }}
        className={`w-full rounded-[20px] border p-4 text-right flex items-center gap-3 transition-colors ${
          lock.open ? 'bg-[#1D273D] border-[#263450] hover:border-[#14B8A6]/60 cursor-pointer' : 'bg-[#151D2E] border-[#263450]/70 opacity-75'
        }`}
      >
        <span
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-sm font-black ${
            done ? 'bg-[#14B8A6] text-[#0B101B]' : lock.open ? 'bg-[#241E14] text-[#FBBF24] border border-[#F59E0B]/50' : 'bg-[#1D273D] text-[#94A3B8]'
          }`}
        >
          {done ? <CheckIcon size={16} /> : lock.open ? toPersianDigits(i + 1) : <PadlockIcon size={16} />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-black text-[#F8FAFC]">
            فصل {toPersianDigits(i + 1)}: {ch.title}
          </span>
          <span className="block text-[11px] font-bold text-[#94A3B8] leading-[1.7] mt-0.5">
            {lock.open ? ch.teaser : lockText}
          </span>
          {lock.open && !done && p.stage > 0 && (
            <span className="mt-2 block w-full h-1.5 rounded-full bg-[#0B101B] overflow-hidden">
              <span
                className="block h-full rounded-full bg-gradient-to-l from-[#F59E0B] to-[#14B8A6]"
                style={{ width: `${Math.round((p.stage / ch.stages.length) * 100)}%` }}
              />
            </span>
          )}
        </span>
        {lock.open && <ChevronLeftIcon size={16} className="text-[#94A3B8]" />}
      </button>
    );
  };

  const renderStage = (ch: StoryChapter) => {
    const p = chapterProgress(story, ch.id);
    if (!stage) {
      return (
        <div className="rounded-[20px] bg-[#102428] border border-[#14B8A6]/55 p-4 space-y-3 text-center">
          <div className="text-sm font-black text-[#2DD4BF]">این فصل تمام شد!</div>
          <button
            type="button"
            onClick={() => setOpenId(null)}
            className="btn-3d btn-3d-mint w-full h-[44px] rounded-[15px] text-xs font-black cursor-pointer"
          >
            بازگشت به فصل‌ها
          </button>
        </div>
      );
    }
    const caseSolved = stage.kind === 'case' ? Boolean(state.cases[stage.caseId]?.solved) : false;
    return (
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={stage.id}
          {...slide}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-[20px] bg-[#1D273D] border border-[#263450] p-4 space-y-3"
          data-testid={`story-stage-${stage.kind}`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-[#F8FAFC]">{stage.title}</h3>
            <span className="text-[10.5px] font-black text-[#94A3B8] tabular-nums">
              {toPersianDigits(p.stage + 1)}/{toPersianDigits(ch.stages.length)}
            </span>
          </div>

          {stage.kind === 'decision' ? (
            <>
              <p className="text-[12.5px] font-bold text-[#F8FAFC] leading-[1.9]">{stage.prompt}</p>
              <div className="space-y-2">
                {stage.options.map((o, i) => (
                  <button
                    key={i}
                    type="button"
                    data-testid={`story-option-${i}`}
                    onClick={() =>
                      act(() => {
                        const r = storyAction(ch, { kind: 'decide', option: i });
                        if (r.result === 'wrong') {
                          soundEngine.playWrongBuzz();
                          setFeedback({ ok: false, text: stage.wrongHint });
                        } else if (r.result === 'advanced') {
                          soundEngine.playStampThud();
                        }
                      })
                    }
                    className="btn-3d btn-3d-navy w-full min-h-[44px] px-3 py-2 rounded-[14px] text-[12px] font-black text-[#F8FAFC] text-right leading-[1.7] cursor-pointer"
                  >
                    {o}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-[12.5px] font-bold text-[#CBD5E1] leading-[1.95]">{stage.text}</p>
          )}

          {feedback && (
            <p role="status" className={`text-[11px] font-bold leading-[1.7] ${feedback.ok ? 'text-[#2DD4BF]' : 'text-[#FB7185]'}`}>
              {feedback.text}
            </p>
          )}

          {stage.kind === 'intro' || stage.kind === 'conclusion' ? (
            <button
              type="button"
              data-testid="story-continue"
              onClick={() =>
                act(() => {
                  storyAction(ch, { kind: 'continue' });
                  soundEngine.playPaperRustle();
                })
              }
              className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
            >
              {stage.kind === 'conclusion' ? 'پایان فصل' : 'ادامه'}
            </button>
          ) : stage.kind === 'clue' ? (
            <button
              type="button"
              data-testid="story-record-clue"
              onClick={() =>
                act(() => {
                  storyAction(ch, { kind: 'record_clue' });
                  soundEngine.playClick();
                })
              }
              className="btn-3d btn-3d-mint w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
            >
              ثبت سرنخ در دفترچه
            </button>
          ) : stage.kind === 'case' ? (
            caseSolved ? (
              <button
                type="button"
                data-testid="story-case-continue"
                onClick={() => act(() => void storyAction(ch, { kind: 'case_done', solved: true }))}
                className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer"
              >
                پرونده حل شد؛ ادامه داستان
              </button>
            ) : (
              <button
                type="button"
                data-testid="story-open-case"
                disabled={!unlocked(stage.caseId)}
                onClick={() =>
                  act(() => {
                    soundEngine.playPaperRustle();
                    onOpenCase(stage.caseId);
                  })
                }
                className="btn-3d btn-3d-amber w-full h-[46px] rounded-[15px] text-xs font-black cursor-pointer disabled:opacity-60"
              >
                رفتن به پرونده
              </button>
            )
          ) : null}
        </motion.div>
      </AnimatePresence>
    );
  };

  const evidence = chapter ? decisionEvidence(story, chapter) : [];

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
        aria-label="حالت داستانی"
        data-testid="story-modal"
        className="max-h-[88%] flex flex-col rounded-t-[28px] bg-[#151D2E] border-t border-[#2E4062] shadow-[0_-16px_40px_rgba(3,6,14,0.88)] overflow-hidden"
      >
        <div className="w-10 h-1 rounded-full bg-[#334155] mx-auto mt-3 shrink-0" aria-hidden="true" />
        <div className="px-5 pt-3 pb-3.5 border-b border-[#263450] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-black text-[#F8FAFC] leading-snug truncate">
              {chapter ? chapter.title : `حالت داستانی: ${STORY_TITLE}`}
            </h2>
            {chapter && <p className="text-[11px] font-bold text-[#94A3B8] mt-0.5">{STORY_TITLE}</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              if (chapter) setOpenId(null);
              else onClose();
            }}
            aria-label={chapter ? 'بازگشت به فصل‌ها' : 'بستن'}
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            {chapter ? <ChevronLeftIcon size={16} className="rotate-180" /> : <CloseIcon size={16} />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto noir-scroll p-5 space-y-3">
          {chapter ? (
            <>
              {renderStage(chapter)}
              {evidence.length > 0 && (
                <div className="rounded-[20px] bg-[#151D2E] border border-[#263450] p-4 space-y-2" data-testid="story-notebook">
                  <h3 className="text-[12px] font-black text-[#FBBF24]">دفترچه سرنخ‌ها</h3>
                  {evidence.map((c) => (
                    <p key={c.id} className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.8]">
                      • <span className="text-[#F8FAFC]">{c.title}:</span> {'text' in c ? c.text : ''}
                    </p>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-[11.5px] font-bold text-[#94A3B8] leading-[1.85]">
                پاکت‌های بی‌امضایی به دستت می‌رسند. هر فصل با یک پرونده واقعی گره خورده: پرونده را حل کن، سرنخ‌ها را ثبت کن و
                در نقطه عطف درست تصمیم بگیر.
              </p>
              {STORY_CHAPTERS.map(chapterRow)}
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
