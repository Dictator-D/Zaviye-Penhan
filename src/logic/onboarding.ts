/**
 * 1.3.3 first-launch onboarding (pure): «با جیمیل وارد شو…» or «ورود به‌صورت مهمان», then ONLY the compact
 * name + avatar box (ProfileEditModal variant="onboarding"). Shown once per install; a player who already has
 * a name (or finished / closed the steps) never sees it again.
 */
export const ONBOARDING_KEY = 'zavieh_penhan_onboarding_v1';
export type OnboardingStep = 'choose' | 'profile';
export type OnboardingStored = 'choose' | 'profile' | 'done' | null;

export function parseOnboardingStored(raw: string | null): OnboardingStored {
  return raw === 'choose' || raw === 'profile' || raw === 'done' ? raw : null;
}

/** Which step to show at launch (null = none). */
export function initialOnboardingStep(stored: OnboardingStored, ctx: { hasName: boolean; signedIn: boolean }): OnboardingStep | null {
  if (stored === 'done' || ctx.hasName) return null;
  if (ctx.signedIn || stored === 'profile') return 'profile';
  return 'choose';
}

/** After a sign-in that happened during onboarding: the account's name (if any) ends it, else the name box. */
export function stepAfterSignIn(current: OnboardingStep | null, hasName: boolean): OnboardingStep | null {
  if (current === null) return null;
  return hasName ? null : 'profile';
}
