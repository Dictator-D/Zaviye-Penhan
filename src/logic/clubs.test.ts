import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clubMessage, clubNameProblem, formatClubNo, parseClubNoInput, parseClubState, parseClubView } from './clubs';

test('clubs: id input / format', () => {
  assert.equal(parseClubNoInput('۱۲۳ ۴۵۶'), '123456');
  assert.equal(parseClubNoInput('123-456'), '123456');
  assert.equal(parseClubNoInput('012345'), null);
  assert.equal(parseClubNoInput('12345'), null);
  assert.equal(formatClubNo(123456), '123 456');
});

test('clubs: name check + messages', () => {
  assert.equal(clubNameProblem('ab'), 'short');
  assert.equal(clubNameProblem('باشگاه شب'), null);
  assert.equal(clubNameProblem('a'.repeat(25)), 'long');
  assert.equal(clubNameProblem('<b>xx'), 'chars');
  assert.match(clubMessage('club_full'), /ظرفیت/);
  assert.match(clubMessage('invalid_id'), /۸ رقم/);
  assert.match(clubMessage('weird_code'), /باشگاه‌ها/);
});

test('clubs: parse state / view', () => {
  const s = parseClubState({
    ok: true,
    club: { no: 654321, name: 'شب‌روها', desc: 'x', open: false, members: 2, role: 'owner', owner: { no: 12345678, name: 'آ' } },
    members: [{ no: 12345678, name: 'آ', role: 'owner', me: true }, { no: 87654321, role: 'member' }, { bad: 1 }],
    invites: [{ id: 3, club: { no: 111111, name: 'دیگه', open: true, members: 1 }, from: { no: 1 } }, { id: 'x' }],
  });
  assert.ok(s && s.club);
  assert.equal(s!.club!.role, 'owner');
  assert.equal(s!.club!.open, false);
  assert.equal(s!.members.length, 2);
  assert.equal(s!.invites.length, 1);
  assert.deepEqual(parseClubState({ ok: true, club: null, members: [], invites: [] }), { club: null, members: [], invites: [] });
  assert.equal(parseClubState({ ok: false }), null);
  const v = parseClubView({ ok: true, club: { no: 222222, name: 'ن', members: 4 }, members: [], member: false, in_other_club: true, invited: false });
  assert.equal(v!.inOtherClub, true);
  assert.equal(parseClubView({ ok: true }), null);
});
