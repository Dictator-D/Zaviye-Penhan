import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanModelText,
  etagMatches,
  normaliseInterrogation,
  normaliseVerdict,
  validClientMsgId,
} from './text';

test('cleanModelText strips markdown, emoji, quotes and collapses whitespace', () => {
  assert.equal(cleanModelText('  **«ردپای گل** روی  کفش است.» 🔍\n', 140), 'ردپای گل روی کفش است.');
  assert.equal(cleanModelText('- نکته اول\n- نکته دوم', 140), 'نکته اول نکته دوم');
  assert.equal(cleanModelText(42, 140), '');
});

test('cleanModelText never cuts in the middle of a word', () => {
  const long = 'این یک جمله بسیار طولانی است که بازپرس نوشته و ادامه دارد '.repeat(5);
  const out = cleanModelText(long, 60);
  assert.ok(out.length <= 60, `too long: ${out.length}`);
  assert.ok(out.endsWith('…'));
  const words = new Set(long.split(/\s+/));
  for (const w of out.replace('…', '').trim().split(' ')) assert.ok(words.has(w), `partial word: ${w}`);
});

test('cleanModelText prefers a sentence end when one is available', () => {
  const s = 'جمله اول کامل است. جمله دوم خیلی خیلی خیلی طولانی است و ادامه پیدا می‌کند تا جا تمام شود';
  assert.equal(cleanModelText(s, 40), 'جمله اول کامل است.');
});

test('normaliseInterrogation accepts only the four verdicts', () => {
  assert.deepEqual(normaliseInterrogation('{"verdict":"YES","hint":"**دقت کن**"}'), { verdict: 'yes', hint: 'دقت کن' });
  assert.deepEqual(normaliseInterrogation('```json\n{"verdict":"no","hint":"x"}\n```'), { verdict: 'no', hint: 'x' });
  assert.equal(normaliseInterrogation('{"verdict":"maybe","hint":"x"}'), null);
  assert.equal(normaliseInterrogation('not json'), null);
});

test('normaliseVerdict requires a boolean and normalises warmth', () => {
  assert.deepEqual(normaliseVerdict('{"solved":true,"warmth":"cold","feedback":"آفرین"}'), {
    solved: true,
    warmth: 'solved',
    feedback: 'آفرین',
  });
  assert.equal(normaliseVerdict('{"solved":"yes"}'), null);
  assert.equal(normaliseVerdict('{"solved":false,"warmth":"lava","feedback":""}')?.warmth, 'cold');
});

test('validClientMsgId and etagMatches', () => {
  assert.equal(validClientMsgId('m_abc123'), 'm_abc123');
  assert.equal(validClientMsgId('bad id!'), null);
  assert.equal(validClientMsgId(undefined), null);
  assert.ok(etagMatches('"v2-abc"', '"v2-abc"'));
  assert.ok(etagMatches('W/"v2-abc", "x"', '"v2-abc"'));
  assert.ok(!etagMatches('"v1-abc"', '"v2-abc"'));
  assert.ok(!etagMatches(null, '"v2-abc"'));
});
