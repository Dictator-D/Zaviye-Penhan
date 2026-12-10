import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canStartRoom, formatPlayerNo, isRoomCode, mergeRoom, nextPollDelay, normaliseRoomCode, parsePlayerNoInput,
  parseRoomAnswer, parseSocialState, socialMessage, withLocalInvite, EMPTY_SOCIAL, avatarChoiceFor, cardLabel,
} from './social';

test('player id: Persian/Arabic digits, spaces and dashes accepted; anything else refused', () => {
  assert.equal(parsePlayerNoInput('۱۲۳۴ ۵۶۷۸'), '12345678');
  assert.equal(parsePlayerNoInput('١٢٣٤-٥٦٧٨'), '12345678');
  assert.equal(parsePlayerNoInput(' 1234 5678 '), '12345678');
  for (const bad of ['', '1234567', '123456789', '01234567', 'ABCD1234', '12 34 56 7x']) assert.equal(parsePlayerNoInput(bad), null, bad);
  assert.equal(formatPlayerNo(12345678), '1234 5678');
  assert.equal(formatPlayerNo(null), '');
});

test('room code: 5 chars, no I/O/0/1, never confused with 6-char referral codes', () => {
  assert.equal(normaliseRoomCode(' ab-c2d '), 'ABC2D');
  assert.equal(isRoomCode('ABC2D'), true);
  assert.equal(isRoomCode('ABCDEF'), false);
  assert.equal(isRoomCode('ABCD0'), false);
  assert.equal(isRoomCode('ABCDI'), false);
  assert.equal(normaliseRoomCode('ABCDEFG').length, 5);
});

const room = (over: Record<string, unknown> = {}, events: unknown[] = [], members: unknown[] = []) => ({
  ok: true,
  room: { id: 'r1', code: 'ABCDE', case_id: 3, status: 'lobby', host_no: 11111111, is_host: true, q_used: 0, q_max: 16, solved: false, version: 1, expires_in: 100, ...over },
  me_no: 11111111,
  members,
  events,
});
const m = (no: number, extra: Record<string, unknown> = {}) => ({ no, name: null, avatar: null, photo_path: null, ready: false, host: false, me: false, online: true, ...extra });

test('room merge: events appended once by id, stale replies ignored, other room replaces', () => {
  const a = parseRoomAnswer(room({ version: 2 }, [{ id: 1, kind: 'join', by: 1, at: 0, body: {} }, { id: 2, kind: 'join', by: 2, at: 0, body: {} }]))!;
  const b = parseRoomAnswer(room({ version: 3 }, [{ id: 2, kind: 'join', by: 2, at: 0, body: {} }, { id: 3, kind: 'start', by: 1, at: 0, body: {} }]))!;
  const merged = mergeRoom(a, b);
  assert.deepEqual(merged.events.map((e) => e.id), [1, 2, 3]);
  assert.equal(merged.lastEventId, 3);
  const stale = parseRoomAnswer(room({ version: 1 }, []))!;
  assert.equal(mergeRoom(merged, stale), merged);
  const other = parseRoomAnswer(room({ id: 'r2', version: 1 }))!;
  assert.equal(mergeRoom(merged, other).id, 'r2');
  assert.equal(parseRoomAnswer({ ok: false, error: 'x' }), null);
  assert.equal(parseRoomAnswer({ ok: true, room: { id: 'r', code: 'X', case_id: 1, status: 'weird' } }), null);
});

test('start only for the host, 2+ members, everyone ready', () => {
  const host = m(1, { host: true, me: true });
  assert.equal(canStartRoom(parseRoomAnswer(room({}, [], [host]))), false);
  assert.equal(canStartRoom(parseRoomAnswer(room({}, [], [host, m(2)]))), false);
  assert.equal(canStartRoom(parseRoomAnswer(room({}, [], [host, m(2, { ready: true })]))), true);
  assert.equal(canStartRoom(parseRoomAnswer(room({ is_host: false }, [], [host, m(2, { ready: true })]))), false);
  assert.equal(canStartRoom(parseRoomAnswer(room({ status: 'playing' }, [], [host, m(2, { ready: true })]))), false);
});

test('poll delay: fast while playing, backs off on errors, slower when hidden, capped', () => {
  assert.equal(nextPollDelay('playing', 0, false), 2500);
  assert.equal(nextPollDelay('lobby', 0, false), 4000);
  assert.equal(nextPollDelay('playing', 2, false), 10000);
  assert.equal(nextPollDelay('playing', 9, true), 30000);
  assert.equal(nextPollDelay(null, 0, false), 15000);
});

test('social state parse + local invite status (sent → accepted moves to friends)', () => {
  const s = parseSocialState({
    ok: true, me_no: 11111111,
    friends: [{ no: 22222222, name: 'علی', avatar: 'p03', photo_path: null, link: 5, online: true }],
    incoming: [{ no: 33333333, name: null, avatar: null, photo_path: null, link: 6 }, { junk: 1 }],
    outgoing: [{ no: 44444444, name: null, avatar: null, photo_path: null, link: 7, status: 'rejected' }],
    room_invites: [{ room: 'r', code: 'ABCDE', case_id: 2, from: { no: 22222222, name: 'علی', avatar: null, photo_path: null } }],
    room: null,
  })!;
  assert.equal(s.meNo, 11111111);
  assert.equal(s.friends[0].online, true);
  assert.equal(s.incoming.length, 1);
  assert.equal(s.outgoing[0].status, 'rejected');
  assert.equal(s.roomInvites[0].code, 'ABCDE');
  const card = { no: 55555555, name: null, avatar: null, photo_path: null };
  const sent = withLocalInvite(s, card, 'sent');
  assert.equal(sent.outgoing[0].status, 'sent');
  const acc = withLocalInvite(sent, card, 'accepted');
  assert.equal(acc.friends.some((f) => f.no === 55555555), true);
  assert.equal(acc.outgoing.some((o) => o.no === 55555555), false);
  assert.equal(parseSocialState({ ok: false }), null);
  assert.deepEqual(EMPTY_SOCIAL.friends, []);
});

test('messages, avatars, labels', () => {
  assert.match(socialMessage('self'), /خودته/);
  assert.match(socialMessage('something-new'), /در دسترس نیست/);
  assert.deepEqual(avatarChoiceFor({ avatar: 'p05', photo_path: null }, () => ''), { kind: 'preset', id: 'p05' });
  assert.deepEqual(avatarChoiceFor({ avatar: 'photo', photo_path: 'u/avatar.webp' }, (p) => `https://x/${p}`), { kind: 'photo', dataUrl: 'https://x/u/avatar.webp' });
  assert.deepEqual(avatarChoiceFor({ avatar: 'evil', photo_path: null }, () => ''), { kind: 'default' });
  assert.equal(cardLabel({ name: null, no: 12345678 }), 'کارآگاه ۱۲۳۴ ۵۶۷۸');
});

import { parsePlayerView } from './social';
test('part3: parsePlayerView keeps only public fields and clamps stats', () => {
  const v = parsePlayerView({ ok: true, me: false, friend: 'pending_in', player: { no: 12345678, name: 'آرش', avatar: 'p02', photo_path: null }, stats: { xp: 1200, solved: -3, stars: 9 } });
  assert.ok(v);
  assert.equal(v!.card.no, 12345678);
  assert.equal(v!.friend, 'pending_in');
  assert.deepEqual(v!.stats, { xp: 1200, solved: 0, stars: 9 });
  assert.equal(parsePlayerView({ ok: true, friend: 'weird', player: { no: 1 } })!.friend, 'none');
  assert.equal(parsePlayerView({ ok: false }), null);
  assert.equal(parsePlayerView(null), null);
});
