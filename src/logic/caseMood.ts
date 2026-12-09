/**
 * Home-screen "mood" for the active case card: gradient-border colours, the soft edge glow and the
 * gentle idle motion its emblem gets. Purely decorative; derived from the case slug (the same key the
 * emblem illustration uses), with a calm amber/teal fallback for unknown or new server-delivered cases.
 */
export type CaseIdleMotion = 'rain' | 'float' | 'sway' | 'pulse';

export interface CaseMood {
  /** Gradient border, first stop (top-right in RTL reading order). */
  borderFrom: string;
  /** Gradient border, last stop. */
  borderTo: string;
  /** rgba() colour of the soft outer edge glow / emblem halo. */
  glow: string;
  idle: CaseIdleMotion;
}

const COOL_RAIN: CaseMood = { borderFrom: '#38BDF8', borderTo: '#14B8A6', glow: 'rgba(56, 189, 248, 0.30)', idle: 'rain' };
const URGENT: CaseMood = { borderFrom: '#FB7185', borderTo: '#F59E0B', glow: 'rgba(244, 63, 94, 0.24)', idle: 'pulse' };
const STEEL: CaseMood = { borderFrom: '#F43F5E', borderTo: '#94A3B8', glow: 'rgba(244, 63, 94, 0.20)', idle: 'sway' };
const ELEVATOR: CaseMood = { borderFrom: '#14B8A6', borderTo: '#64748B', glow: 'rgba(20, 184, 166, 0.26)', idle: 'float' };
const WARM: CaseMood = { borderFrom: '#FBBF24', borderTo: '#D97706', glow: 'rgba(245, 158, 11, 0.24)', idle: 'float' };
const NIGHT: CaseMood = { borderFrom: '#818CF8', borderTo: '#38BDF8', glow: 'rgba(129, 140, 248, 0.26)', idle: 'float' };
const DUSK: CaseMood = { borderFrom: '#FBBF24', borderTo: '#6366F1', glow: 'rgba(251, 191, 36, 0.20)', idle: 'pulse' };
const WATER: CaseMood = { borderFrom: '#22D3EE', borderTo: '#38BDF8', glow: 'rgba(34, 211, 238, 0.26)', idle: 'float' };
const CLOCK: CaseMood = { borderFrom: '#FBBF24', borderTo: '#94A3B8', glow: 'rgba(251, 191, 36, 0.22)', idle: 'sway' };
const TUNNEL: CaseMood = { borderFrom: '#F43F5E', borderTo: '#818CF8', glow: 'rgba(129, 140, 248, 0.24)', idle: 'float' };
const CHANDELIER: CaseMood = { borderFrom: '#22D3EE', borderTo: '#FBBF24', glow: 'rgba(34, 211, 238, 0.24)', idle: 'float' };
const CANDLE: CaseMood = { borderFrom: '#FBBF24', borderTo: '#F59E0B', glow: 'rgba(251, 191, 36, 0.28)', idle: 'pulse' };
const PORTRAIT: CaseMood = { borderFrom: '#FDE68A', borderTo: '#14B8A6', glow: 'rgba(253, 230, 138, 0.22)', idle: 'float' };
const KEY: CaseMood = { borderFrom: '#FBBF24', borderTo: '#14B8A6', glow: 'rgba(251, 191, 36, 0.24)', idle: 'sway' };

export const DEFAULT_CASE_MOOD: CaseMood = {
  borderFrom: '#F59E0B',
  borderTo: '#14B8A6',
  glow: 'rgba(245, 158, 11, 0.22)',
  idle: 'float',
};

const MOODS: Record<string, CaseMood> = {
  'rain-no-hair': COOL_RAIN,
  'out-of-breath': URGENT,
  'blade-on-throat': STEEL,
  'blade-at-throat': STEEL,
  'twentieth-floor': ELEVATOR,
  'three-hours-cafe': WARM,
  'coffee-evidence': WARM,
  'heavy-suitcase': WARM,
  'midnight-burglar': NIGHT,
  'lights-out-guilt': DUSK,
  'glass-of-water': WATER,
  'stopped-clock': CLOCK,
  'tunnel-scream': TUNNEL,
  'puddle-under-chandelier': CHANDELIER,
  'mansion-candle': CANDLE,
  'mansion-portrait': PORTRAIT,
  'mansion-key': KEY,
};

export function getCaseMood(slug: string | undefined | null): CaseMood {
  if (!slug) return DEFAULT_CASE_MOOD;
  return MOODS[slug] ?? DEFAULT_CASE_MOOD;
}
