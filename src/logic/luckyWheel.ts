/**
 * 12-Slice Detective Lucky Wheel ("گردونه شانس") pure configuration,
 * weighted selection, exact angle-to-prize math, and 6-hour cooldown helpers.
 */

export const LUCKY_WHEEL_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours
export const LUCKY_WHEEL_INSTANT_SPIN_COST = 150; // 150 Coins
export const WHEEL_SLICE_COUNT = 12;
export const SLICE_ARC_DEG = 360 / WHEEL_SLICE_COUNT; // 30 degrees per slice

export type WheelSliceKind = 'coins' | 'hearts' | 'clue' | 'empty' | 'jackpot';

export interface WheelSlice {
  index: number; // 0..11 clockwise starting from 12-o'clock
  id: string;
  label: string;
  shortValue: string;
  subLabel: string;
  kind: WheelSliceKind;
  amount: number;
  bgColor: string;
  accentColor: string;
  textColor: string;
  weight: number;
}

/**
 * Exactly 12 Clean Alternating Slices:
 *  1 (idx 0): +۲۰ سکه (Slate Navy)
 *  2 (idx 1): +۱ تمرکز (Mint-Teal)
 *  3 (idx 2): +۵۰ سکه (Deep Indigo)
 *  4 (idx 3): پوچ (Muted Dark Charcoal)
 *  5 (idx 4): +۱ سرنخ (Warm Teal)
 *  6 (idx 5): +۳۵ سکه (Slate Navy)
 *  7 (idx 6): +۱۰۰ سکه (Rich Gold)
 *  8 (idx 7): +۲ تمرکز (Mint-Teal)
 *  9 (idx 8): +۲۵ سکه (Deep Indigo)
 * 10 (idx 9): پوچ (Muted Dark Charcoal — directly opposite slice 4!)
 * 11 (idx 10): +۷۵ سکه (Warm Amber-Bronze)
 * 12 (idx 11): جک‌پات: +۱۵۰ سکه (Deep Coral-Gold Highlight)
 */
export const LUCKY_WHEEL_SLICES: readonly WheelSlice[] = [
  {
    index: 0,
    id: 'coins-20',
    label: '+۲۰ سکه',
    shortValue: '+۲۰',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 20,
    bgColor: '#151D2E',
    accentColor: '#FBBF24',
    textColor: '#F8FAFC',
    weight: 16,
  },
  {
    index: 1,
    id: 'focus-1',
    label: '+۱ تمرکز',
    shortValue: '+۱',
    subLabel: 'تمرکز',
    kind: 'hearts',
    amount: 1,
    bgColor: '#14B8A6',
    accentColor: '#0B101B',
    textColor: '#0B101B',
    weight: 10,
  },
  {
    index: 2,
    id: 'coins-50',
    label: '+۵۰ سکه',
    shortValue: '+۵۰',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 50,
    bgColor: '#1E294B',
    accentColor: '#FBBF24',
    textColor: '#F8FAFC',
    weight: 11,
  },
  {
    index: 3,
    id: 'empty-1',
    label: 'پوچ',
    shortValue: 'پوچ',
    subLabel: '',
    kind: 'empty',
    amount: 0,
    bgColor: '#232A38',
    accentColor: '#64748B',
    textColor: '#94A3B8',
    weight: 8,
  },
  {
    index: 4,
    id: 'clue-1',
    label: '+۱ سرنخ',
    shortValue: '+۱',
    subLabel: 'سرنخ',
    kind: 'clue',
    amount: 1,
    bgColor: '#0D9488',
    accentColor: '#FEF3C7',
    textColor: '#F8FAFC',
    weight: 10,
  },
  {
    index: 5,
    id: 'coins-35',
    label: '+۳۵ سکه',
    shortValue: '+۳۵',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 35,
    bgColor: '#151D2E',
    accentColor: '#FBBF24',
    textColor: '#F8FAFC',
    weight: 14,
  },
  {
    index: 6,
    id: 'coins-100',
    label: '+۱۰۰ سکه',
    shortValue: '+۱۰۰',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 100,
    bgColor: '#D97706',
    accentColor: '#FEF3C7',
    textColor: '#0B101B',
    weight: 5,
  },
  {
    index: 7,
    id: 'focus-2',
    label: '+۲ تمرکز',
    shortValue: '+۲',
    subLabel: 'تمرکز',
    kind: 'hearts',
    amount: 2,
    bgColor: '#14B8A6',
    accentColor: '#0B101B',
    textColor: '#0B101B',
    weight: 6,
  },
  {
    index: 8,
    id: 'coins-25',
    label: '+۲۵ سکه',
    shortValue: '+۲۵',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 25,
    bgColor: '#1E294B',
    accentColor: '#FBBF24',
    textColor: '#F8FAFC',
    weight: 13,
  },
  {
    index: 9,
    id: 'empty-2',
    label: 'پوچ',
    shortValue: 'پوچ',
    subLabel: '',
    kind: 'empty',
    amount: 0,
    bgColor: '#232A38',
    accentColor: '#64748B',
    textColor: '#94A3B8',
    weight: 8,
  },
  {
    index: 10,
    id: 'coins-75',
    label: '+۷۵ سکه',
    shortValue: '+۷۵',
    subLabel: 'سکه',
    kind: 'coins',
    amount: 75,
    bgColor: '#B45309',
    accentColor: '#FEF3C7',
    textColor: '#FFFBEB',
    weight: 6,
  },
  {
    index: 11,
    id: 'jackpot-150',
    label: 'جک‌پات: +۱۵۰ سکه',
    shortValue: '+۱۵۰',
    subLabel: 'جک‌پات',
    kind: 'jackpot',
    amount: 150,
    bgColor: '#E11D48',
    accentColor: '#FDE68A',
    textColor: '#FFFBEB',
    weight: 3,
  },
] as const;

export function pickWeightedWheelSlice(rng: () => number = Math.random): WheelSlice {
  const totalWeight = LUCKY_WHEEL_SLICES.reduce((sum, s) => sum + s.weight, 0);
  let roll = rng() * totalWeight;
  for (const slice of LUCKY_WHEEL_SLICES) {
    roll -= slice.weight;
    if (roll <= 0) return slice;
  }
  return LUCKY_WHEEL_SLICES[0];
}

/**
 * Exact Angle-to-Prize Sync:
 * Slice `i` spans `[i * 30°, (i + 1) * 30°]` clockwise from 12-o'clock (0°).
 * Its geometric center is at `i * 30 + 15`.
 * When the wheel rotates clockwise by `R` degrees, the angle currently under the
 * stationary 12-o'clock pointer is `(360 - (R % 360)) % 360`.
 * Therefore, to land dead-center on `winningIndex` after 5..7 full spins:
 */
export function computeTargetWheelRotation(
  currentRotationDeg: number,
  winningIndex: number,
  fullSpins: number = 6
): number {
  const safeSpins = Math.max(5, Math.min(7, Math.round(fullSpins)));
  const sliceCenterDeg = winningIndex * SLICE_ARC_DEG + SLICE_ARC_DEG / 2;
  const targetMod = (360 - sliceCenterDeg + 360) % 360;
  const currentMod = ((currentRotationDeg % 360) + 360) % 360;
  const deltaToAlign = (targetMod - currentMod + 360) % 360;
  return currentRotationDeg + safeSpins * 360 + deltaToAlign;
}

/**
 * Inverse verification helper: given any wheel CSS rotation in degrees,
 * returns the exact slice index (0..11) sitting under the 12-o'clock pointer.
 */
export function getSliceIndexAtPointer(rotationDeg: number): number {
  const normalizedWheelDeg = ((rotationDeg % 360) + 360) % 360;
  const pointerAngleOnWheel = (360 - normalizedWheelDeg) % 360;
  return Math.floor(pointerAngleOnWheel / SLICE_ARC_DEG) % WHEEL_SLICE_COUNT;
}

export function isLuckyWheelReady(nextSpinAt: number, nowMs: number = Date.now()): boolean {
  return !nextSpinAt || nowMs >= nextSpinAt;
}

export function getLuckyWheelRemainingMs(nextSpinAt: number, nowMs: number = Date.now()): number {
  return Math.max(0, nextSpinAt - nowMs);
}
