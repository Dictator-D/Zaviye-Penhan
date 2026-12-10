import React, { createContext, useContext } from 'react';
import { MotionConfig } from 'motion/react';

type ReducedMotionMode = 'always' | 'user';

const MotionPreferenceContext = createContext<ReducedMotionMode>('user');

/** 'always' when the player turned on «کاهش حرکت» in Settings, otherwise follow the OS ('user'). */
export function useReducedMotionMode(): ReducedMotionMode {
  return useContext(MotionPreferenceContext);
}

/** Root provider: applies the setting to every motion component and exposes it to nested MotionConfigs. */
export const MotionPreferenceProvider: React.FC<{ reduceMotion: boolean; children: React.ReactNode }> = ({
  reduceMotion,
  children,
}) => {
  const mode: ReducedMotionMode = reduceMotion ? 'always' : 'user';
  return (
    <MotionPreferenceContext.Provider value={mode}>
      <MotionConfig reducedMotion={mode}>{children}</MotionConfig>
    </MotionPreferenceContext.Provider>
  );
};

/** 1.3.3 part 3: true when motion should be minimal — the in-game «کاهش حرکت» switch or the OS setting. */
export function useReducedMotion(): boolean {
  const mode = useReducedMotionMode();
  if (mode === 'always') return true;
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
}
