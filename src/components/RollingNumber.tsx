import React, { useEffect, useRef, useState } from 'react';
import { toPersianDigits } from '../logic/gameRules';

interface RollingNumberProps {
  value: number;
  prefix?: string;
  className?: string;
}

/**
 * Smoothly rolls numeric digits in Persian whenever tokens/XP are earned or spent.
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({
  value,
  prefix = '',
  className = '',
}) => {
  const [displayValue, setDisplayValue] = useState(value);
  const fromRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const startVal = fromRef.current;
    const endVal = value;
    if (startVal === endVal) return;

    const duration = 420;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(startVal + (endVal - startVal) * eased);
      setDisplayValue(current);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        fromRef.current = endVal;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      fromRef.current = endVal;
    };
  }, [value]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {toPersianDigits(displayValue)}
    </span>
  );
};
