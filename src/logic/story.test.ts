import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORY_CHAPTERS } from '../data/storyChapters';
import { MYSTERY_CASES } from '../data/cases';
import {
  adoptForOwner,
  applyStoryAction,
  chapterLock,
  currentStage,
  emptyStory,
  isChapterDone,
  mergeStory,
  sanitizeStory,
  storySummary,
} from './story';

const [c1, c2] = STORY_CHAPTERS;

function playChapter(p = emptyStory('u1'), ch = c1) {
  for (let i = 0; i < 20; i++) {
    const st = currentStage(p, ch);
    if (!st) break;
    const action =
      st.kind === 'case' ? { kind: 'case_done' as const, solved: true } :
      st.kind === 'clue' ? { kind: 'record_clue' as const } :
      st.kind === 'decision' ? { kind: 'decide' as const, option: st.correct } : { kind: 'continue' as const };
    p = applyStoryAction(p, ch, action, 1000 + i).progress;
  }
  return p;
}

test('story content: every chapter is intro → case → clues → decision → conclusion and links a real case', () => {
  const ids = new Set<string>();
  for (const ch of STORY_CHAPTERS) {
    const kinds = ch.stages.map((s) => s.kind);
    assert.equal(kinds[0], 'intro');
    assert.equal(kinds[kinds.length - 1], 'conclusion');
    assert.ok(kinds.indexOf('case') < kinds.indexOf('clue') && kinds.lastIndexOf('clue') < kinds.indexOf('decision'));
    const cs = ch.stages.find((s) => s.kind === 'case');
    assert.ok(cs && cs.kind === 'case' && cs.caseId === ch.caseId);
    const real = MYSTERY_CASES.find((c) => c.id === ch.caseId);
    assert.ok(real, `case ${ch.caseId} exists`);
    assert.ok(cs.title === real!.title, `case stage title matches the case (${real!.title})`);
    for (const s of ch.stages) {
      assert.ok(!ids.has(s.id), `unique stage id ${s.id}`);
      ids.add(s.id);
      if (s.kind === 'decision') assert.ok(s.correct >= 0 && s.correct < s.options.length);
    }
  }
});

test('story: actions only apply to the current stage; wrong decision = no progress, counted', () => {
  let p = emptyStory('u1');
  assert.equal(applyStoryAction(p, c1, { kind: 'record_clue' }).result, 'blocked');
  p = applyStoryAction(p, c1, { kind: 'continue' }).progress; // intro
  assert.equal(applyStoryAction(p, c1, { kind: 'case_done', solved: false }).result, 'blocked');
  p = applyStoryAction(p, c1, { kind: 'case_done', solved: true }).progress;
  p = applyStoryAction(p, c1, { kind: 'record_clue' }).progress;
  p = applyStoryAction(p, c1, { kind: 'record_clue' }).progress;
  const st = currentStage(p, c1);
  assert.equal(st?.kind, 'decision');
  const wrong = applyStoryAction(p, c1, { kind: 'decide', option: 0 });
  assert.equal(wrong.result, 'wrong');
  assert.equal(wrong.progress.chapters.c1.stage, p.chapters.c1.stage);
  assert.equal(wrong.progress.chapters.c1.tries['c1-d'], 1);
  p = playChapter(wrong.progress);
  assert.ok(isChapterDone(p, c1));
  assert.ok(p.chapters.c1.doneAt > 0);
  assert.deepEqual(p.chapters.c1.clues, ['c1-k1', 'c1-k2']);
  assert.equal(applyStoryAction(p, c1, { kind: 'continue' }).result, 'done');
});

test('story: chapter locks follow the previous chapter and the case map', () => {
  const p = emptyStory(null);
  assert.deepEqual(chapterLock(p, 0, () => true), { open: true });
  assert.deepEqual(chapterLock(p, 0, () => false), { open: false, reason: 'case', caseId: c1.caseId });
  assert.equal(chapterLock(p, 1, () => true).open, false);
  const done = playChapter();
  assert.deepEqual(chapterLock(done, 1, () => true), { open: true });
  assert.equal(storySummary(done).done, 1);
});

test('story: merge never loses progress; sanitize drops unknown / bad data; owners never mix', () => {
  const a = playChapter();
  let b = emptyStory('u1');
  b = applyStoryAction(b, c2, { kind: 'continue' }, 5).progress;
  const m = mergeStory(a, b);
  assert.ok(isChapterDone(m, c1));
  assert.equal(m.chapters.c2.stage, 1);
  assert.deepEqual(mergeStory(b, a).chapters, m.chapters);
  const s = sanitizeStory({ v: 1, chapters: { c1: { stage: 99, clues: ['c1-k1', 'zzz', 5], tries: { 'c1-d': 2, x: 1 }, solved: ['c1-d'] }, bogus: {} } });
  assert.equal(s!.chapters.c1.stage, c1.stages.length);
  assert.deepEqual(s!.chapters.c1.clues, ['c1-k1']);
  assert.deepEqual(s!.chapters.c1.tries, { 'c1-d': 2 });
  assert.equal(s!.chapters.bogus, undefined);
  assert.equal(sanitizeStory({ v: 2, chapters: {} }), null);
  assert.equal(sanitizeStory('x'), null);
  const guest = { ...a, owner: null };
  assert.equal(adoptForOwner(guest, 'u9').owner, 'u9');
  assert.ok(isChapterDone(adoptForOwner(guest, 'u9'), c1));
  assert.deepEqual(adoptForOwner(a, 'u2').chapters, {});
  assert.deepEqual(adoptForOwner(a, null).chapters, {});
  assert.equal(adoptForOwner(a, 'u1'), a);
});
