/**
 * 1.3.3 part 3 (D): ~0.8 s entry when a case / stage / room / challenge opens. Two dossier halves part (translate
 * only) with a short label; while it plays it covers the screen, so no button underneath can be tapped twice or
 * too early. Removed at once afterwards (full control). With reduce-motion it is not shown at all.
 */
import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from './MotionPreference';
import { ENTRY_MS } from '../logic/animations';

export const EntryCurtain: React.FC<{ label?: string; onDone: () => void; testId?: string }> = ({ label, onDone, testId }) => {
  const reduce = useReducedMotion();
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  useEffect(() => {
    const t = window.setTimeout(() => doneRef.current(), reduce ? 0 : ENTRY_MS);
    return () => window.clearTimeout(t);
  }, [reduce]);
  if (reduce) return null;
  return (
    <div
      className="zp-curtain absolute inset-0 z-[45] overflow-hidden"
      data-testid={testId ?? 'entry-curtain'}
      aria-hidden="true"
      // swallow taps while the entry plays (buttons underneath stay protected)
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="zp-curtain-half zp-curtain-right absolute inset-y-0 right-0 w-1/2 bg-[#0B101B] border-l border-[#F59E0B]/40" />
      <div className="zp-curtain-half zp-curtain-left absolute inset-y-0 left-0 w-1/2 bg-[#0B101B] border-r border-[#F59E0B]/40" />
      {label && (
        <div className="zp-curtain-label absolute inset-0 flex items-center justify-center">
          <span className="px-4 py-1.5 rounded-full bg-[#151D2E] border border-[#F59E0B]/45 text-xs font-black text-[#FBBF24]">{label}</span>
        </div>
      )}
    </div>
  );
};
