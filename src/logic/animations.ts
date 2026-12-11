/** 1.3.3 part 3 (D): animation gates (pure, testable). */
let playedThisLaunch = false;

/** The horror intro cut plays once per launch, and never with reduce-motion (in-game switch or OS). */
export function shouldPlayHorrorIntro(reduce: boolean): boolean {
  if (reduce || playedThisLaunch) return false;
  playedThisLaunch = true;
  return true;
}
export function __resetHorrorIntroForTests(): void {
  playedThisLaunch = false;
}

/** Entry curtain key: plays once per (thing, step); a new key (another case / room step) plays again. */
export const curtainPending = (key: string | number | null | undefined, doneFor: string | number | null): boolean =>
  key !== null && key !== undefined && key !== doneFor;

export const ENTRY_MS = 800;
export const HORROR_INTRO_MS = 2600;
