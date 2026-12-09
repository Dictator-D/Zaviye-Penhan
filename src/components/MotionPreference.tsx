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
