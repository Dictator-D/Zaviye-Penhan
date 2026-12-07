import React from 'react';
import { motion } from 'motion/react';
import type { MainTab } from '../types/game';
import { HeroMagnifierIcon, MapPinIcon, ShopBagIcon } from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface BottomNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  const handlePress = (tab: MainTab) => {
    if (tab !== activeTab) {
      soundEngine.playClick();
      onSelectTab(tab);
    }
  };

  const isStages = activeTab === 'stages';
  const isHome = activeTab === 'home';
  const isShop = activeTab === 'shop';

  return (
    <div className="pointer-events-none absolute bottom-[16px] left-[20px] right-[20px] z-30">
      <nav
        aria-label="ناوبری اصلی بازی"
        className="pointer-events-auto relative h-[64px] rounded-[28px] bg-[#131B2E]/96 backdrop-blur-md border border-[#263450]/85 border-t-[#324568] shadow-[0_14px_24px_rgba(3,6,14,0.82)] grid grid-cols-3 items-center px-2"
      >
        {/* RIGHT SLOT (in RTL): پرونده‌ها (Stages Map) */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.93 }}
          onClick={() => handlePress('stages')}
          aria-current={isStages ? 'page' : undefined}
          className="relative h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer select-none"
        >
          <motion.div
            key={`stages-icon-${isStages}`}
            initial={isStages ? { y: 2, scale: 0.92 } : false}
            animate={isStages ? { y: [-2, -8, -2], scale: [1, 1.16, 1.08] } : { y: 0, scale: 1 }}
            transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          >
            <MapPinIcon size={25} active={isStages} />
          </motion.div>
          <span
            className={`text-[11px] font-extrabold tracking-tight transition-colors ${
              isStages ? 'text-[#F8FAFC]' : 'text-[#94A3B8]'
            }`}
          >
            پرونده‌ها
          </span>
          {isStages && (
            <motion.span
              layoutId="sideDockIndicator"
              transition={{ type: 'spring', stiffness: 440, damping: 30 }}
              className="absolute bottom-1.5 w-7 h-[3.5px] rounded-full bg-[#14B8A6]"
            />
          )}
        </motion.button>

        {/* CENTER SLOT: HERO RAISED 62x62 SQUIRCLE BUTTON (protruding 14px above top edge) */}
        <div className="relative flex items-center justify-center h-full">
          <motion.button
            type="button"
            onClick={() => handlePress('home')}
            aria-current={isHome ? 'page' : undefined}
            aria-label="بازی"
            animate={
              isHome
                ? { y: [0, -7, -2], scale: [0.98, 1.09, 1.03] }
                : { y: 0, scale: 0.98 }
            }
            whileTap={{ y: 2, scale: 0.95 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            className="btn-3d btn-3d-amber absolute -top-[14px] w-[62px] h-[62px] rounded-[22px] flex flex-col items-center justify-center gap-0.5 cursor-pointer select-none border border-[#FDE68A]/55 shadow-[0_4px_0_#B45309,0_12px_20px_rgba(3,6,14,0.72)]"
          >
            <HeroMagnifierIcon size={28} darkMode />
            <span className="text-[10px] font-black text-[#0B101B] leading-none">
              بازی
            </span>
          </motion.button>
        </div>

        {/* LEFT SLOT (in RTL): فروشگاه (Shop) */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.93 }}
          onClick={() => handlePress('shop')}
          aria-current={isShop ? 'page' : undefined}
          className="relative h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer select-none"
        >
          <motion.div
            key={`shop-icon-${isShop}`}
            initial={isShop ? { y: 2, scale: 0.92 } : false}
            animate={isShop ? { y: [-2, -8, -2], scale: [1, 1.16, 1.08] } : { y: 0, scale: 1 }}
            transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          >
            <ShopBagIcon size={25} active={isShop} />
          </motion.div>
          <span
            className={`text-[11px] font-extrabold tracking-tight transition-colors ${
              isShop ? 'text-[#F8FAFC]' : 'text-[#94A3B8]'
            }`}
          >
            فروشگاه
          </span>
          {isShop && (
            <motion.span
              layoutId="sideDockIndicator"
              transition={{ type: 'spring', stiffness: 440, damping: 30 }}
              className="absolute bottom-1.5 w-7 h-[3.5px] rounded-full bg-[#F59E0B]"
            />
          )}
        </motion.button>
      </nav>
    </div>
  );
};
