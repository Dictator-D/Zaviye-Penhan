import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { GoldMedallionCoinIcon } from './icons/DetectiveIcons';

export interface CoinBurstEvent {
  id: number;
  /** Optional relative viewport coords inside main frame (0..1), defaults to center-lower origin */
  originXRatio?: number;
  originYRatio?: number;
  count?: number;
}

interface CoinFlyOverlayProps {
  bursts: CoinBurstEvent[];
  containerRef: React.RefObject<HTMLElement | null>;
  onBurstImpact: () => void;
  onBurstDone: (id: number) => void;
}

interface ActiveCoin {
  key: string;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  targetX: number;
  targetY: number;
  delay: number;
  rotateEnd: number;
}

export const CoinFlyOverlay: React.FC<CoinFlyOverlayProps> = ({
  bursts,
  containerRef,
  onBurstImpact,
  onBurstDone,
}) => {
  const [coins, setCoins] = useState<ActiveCoin[]>([]);

  useEffect(() => {
    if (bursts.length === 0) return;
    const latest = bursts[bursts.length - 1];
    const container = containerRef.current;
    if (!container) return;

    const cRect = container.getBoundingClientRect();
    const targetEl = container.querySelector('[data-coin-target="true"]') as HTMLElement | null;
    let targetX = 64;
    let targetY = 32;
    if (targetEl) {
      const tRect = targetEl.getBoundingClientRect();
      targetX = tRect.left - cRect.left + tRect.width * 0.5;
      targetY = tRect.top - cRect.top + tRect.height * 0.5;
    }

    const startBaseX = cRect.width * (latest.originXRatio ?? 0.5);
    const startBaseY = cRect.height * (latest.originYRatio ?? 0.56);
    const count = Math.min(8, Math.max(5, latest.count ?? 7));

    const spawned: ActiveCoin[] = Array.from({ length: count }).map((_, i) => {
      const angle = ((i / count) * Math.PI * 1.4) - Math.PI * 0.7;
      const spreadX = Math.cos(angle) * (44 + (i % 3) * 18);
      const spreadY = Math.sin(angle) * (24 + (i % 2) * 14) - 24;
      return {
        key: `${latest.id}-${i}`,
        startX: startBaseX,
        startY: startBaseY,
        midX: startBaseX + spreadX,
        midY: startBaseY + spreadY,
        targetX,
        targetY,
        delay: i * 0.055,
        rotateEnd: (i % 2 === 0 ? 1 : -1) * (180 + i * 35),
      };
    });

    setCoins((prev) => [...prev, ...spawned]);

    const impactTimer = window.setTimeout(() => {
      onBurstImpact();
    }, 520);

    const cleanupTimer = window.setTimeout(() => {
      setCoins((prev) => prev.filter((c) => !c.key.startsWith(`${latest.id}-`)));
      onBurstDone(latest.id);
    }, 1150);

    return () => {
      clearTimeout(impactTimer);
      clearTimeout(cleanupTimer);
    };
  }, [bursts, containerRef, onBurstImpact, onBurstDone]);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-50 overflow-hidden"
      aria-hidden="true"
    >
      <AnimatePresence>
        {coins.map((coin) => (
          <motion.div
            key={coin.key}
            initial={{
              x: coin.startX - 12,
              y: coin.startY - 12,
              scale: 0.45,
              opacity: 0,
              rotate: 0,
            }}
            animate={{
              x: [coin.startX - 12, coin.midX - 12, coin.targetX - 12],
              y: [coin.startY - 12, coin.midY - 12, coin.targetY - 12],
              scale: [0.5, 1.12, 0.62],
              opacity: [0, 1, 1, 0],
              rotate: [0, coin.rotateEnd * 0.4, coin.rotateEnd],
            }}
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.72,
              delay: coin.delay,
              times: [0, 0.34, 1],
              ease: [0.22, 1, 0.36, 1],
            }}
            className="absolute top-0 left-0"
          >
            <GoldMedallionCoinIcon size={24} animated={false} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
