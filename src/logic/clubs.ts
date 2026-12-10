/**
 * 1.3.3 part 3: detective clubs («باشگاه») — pure parsing / validation / messages (server: migration 021).
 * Club id = 6 digits («۱۲۳ ۴۵۶»), one club per player, roles owner | member, open or invite-only.
 */
import { SOCIAL_ERRORS_FA, toLatinDigits, type PlayerCard } from './social';

export interface ClubCard {
  no: number;
  name: string;
  desc: string;
  open: boolean;
  members: number;
  owner: PlayerCard | null;
}
export interface ClubMember extends PlayerCard {
  role: 'owner' | 'member';
  me: boolean;
}
export interface ClubInvite {
  id: number;
  club: ClubCard;
  from: PlayerCard | null;
}
export interface ClubState {
  club: (ClubCard & { role: 'owner' | 'member' }) | null;
  members: ClubMember[];
  invites: ClubInvite[];
}
export interface ClubView {
  club: ClubCard;
  members: ClubMember[];
  member: boolean;
  inOtherClub: boolean;
  invited: boolean;
}

export const EMPTY_CLUBS: ClubState = { club: null, members: [], invites: [] };
export const CLUB_NAME_MIN = 3;
export const CLUB_NAME_MAX = 24;
export const CLUB_DESC_MAX = 120;

function card(v: unknown): PlayerCard | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  if (typeof d.no !== 'number') return null;
  return {
    no: d.no,
    name: typeof d.name === 'string' && d.name ? d.name : null,
    avatar: typeof d.avatar === 'string' ? d.avatar : null,
    photo_path: typeof d.photo_path === 'string' ? d.photo_path : null,
  };
}

export function parseClubCard(v: unknown): ClubCard | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  if (typeof d.no !== 'number' || typeof d.name !== 'string') return null;
  return {
    no: d.no,
    name: d.name,
    desc: typeof d.desc === 'string' ? d.desc : '',
    open: d.open !== false,
    members: typeof d.members === 'number' ? Math.max(0, Math.floor(d.members)) : 0,
    owner: card(d.owner),
  };
}

function members(v: unknown): ClubMember[] {
  if (!Array.isArray(v)) return [];
  const out: ClubMember[] = [];
  for (const x of v) {
    const c = card(x);
    if (!c) continue;
    const d = x as Record<string, unknown>;
    out.push({ ...c, role: d.role === 'owner' ? 'owner' : 'member', me: d.me === true });
  }
  return out;
}

export function parseClubState(data: unknown): ClubState | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.ok !== true) return null;
  const c = parseClubCard(d.club);
  const role = d.club && typeof d.club === 'object' && (d.club as Record<string, unknown>).role === 'owner' ? 'owner' : 'member';
  const invites: ClubInvite[] = [];
  if (Array.isArray(d.invites)) {
    for (const i of d.invites) {
      const r = i as Record<string, unknown>;
      const cc = parseClubCard(r?.club);
      if (cc && typeof r.id === 'number') invites.push({ id: r.id, club: cc, from: card(r.from) });
    }
  }
  return { club: c ? { ...c, role } : null, members: c ? members(d.members) : [], invites };
}

export function parseClubView(data: unknown): ClubView | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const c = d.ok === true ? parseClubCard(d.club) : null;
  if (!c) return null;
  return { club: c, members: members(d.members), member: d.member === true, inOtherClub: d.in_other_club === true, invited: d.invited === true };
}

/** "۱۲۳ ۴۵۶" / "123-456" → "123456" (null unless exactly 6 digits, no leading zero) */
export function parseClubNoInput(raw: string): string | null {
  const d = toLatinDigits(raw).replace(/[\s\-_.]/g, '');
  return /^[1-9][0-9]{5}$/.test(d) ? d : null;
}

export function formatClubNo(no: number | string): string {
  const s = String(no);
  return s.length === 6 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

/** Client-side check (the server decides): null = fine. */
export function clubNameProblem(raw: string): 'short' | 'long' | 'chars' | null {
  const n = raw.normalize('NFC').trim();
  const len = [...n].length;
  if (len < CLUB_NAME_MIN) return 'short';
  if (len > CLUB_NAME_MAX) return 'long';
  if (/[<>]/.test(n) || /\s{2,}/.test(n)) return 'chars';
  return null;
}

export const CLUB_ERRORS_FA: Record<string, string> = {
  invalid_club: 'شناسه باشگاه ۶ رقمه؛ دوباره نگاهش کن.',
  club_not_found: 'باشگاهی با این شناسه پیدا نشد.',
  already_in_club: 'تو الان عضو یک باشگاهی؛ اول از اون خارج شو.',
  club_invite_only: 'این باشگاه فقط با دعوت عضو می‌گیره.',
  club_full: 'ظرفیت این باشگاه پر شده (حداکثر ۳۰ نفر).',
  club_name_invalid: 'نام باشگاه ۳ تا ۲۴ حرفه؛ فقط حروف، عدد، فاصله و _.',
  club_name_reserved: 'این نام برای باشگاه مجاز نیست.',
  club_name_taken: 'باشگاهی با این نام وجود داره؛ نام دیگه‌ای انتخاب کن.',
  club_desc_invalid: 'توضیح باشگاه نباید علامت‌های < یا > داشته باشه.',
  not_in_club: 'اول عضو یک باشگاه شو.',
  not_owner: 'فقط مدیر باشگاه این کار رو می‌تونه انجام بده.',
  club_already_member: 'این بازیکن همین حالا عضو باشگاهه.',
  club_other_member: 'این بازیکن عضو باشگاه دیگه‌ایه.',
  already_invited: 'این بازیکن قبلاً دعوت شده و منتظر جوابه.',
  recently_rejected: 'این دعوت تازه رد شده؛ فردا دوباره امتحان کن.',
  disabled: 'باشگاه‌ها فعلاً در دسترس نیست.',
  unavailable: 'باشگاه‌ها فعلاً در دسترس نیست؛ کمی بعد دوباره امتحان کن.',
};

export function clubMessage(error: string | null | undefined): string {
  if (error && CLUB_ERRORS_FA[error]) return CLUB_ERRORS_FA[error];
  if (error && SOCIAL_ERRORS_FA[error]) return SOCIAL_ERRORS_FA[error];
  return CLUB_ERRORS_FA.unavailable;
}
