import React from 'react';
import { motion } from 'motion/react';
import type { MainTab } from '../types/game';
import {
  HeroMagnifierIcon,
  MapPinIcon,
  SettingsCogTabIcon,
  ShopBagIcon,
} from './icons/DetectiveIcons';
import { soundEngine } from '../audio/soundEngine';

interface BottomNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
}

interface SideTabProps {
  tab: MainTab;
  label: string;
  active: boolean;
  indicatorClass: string;
  icon: (active: boolean) => React.ReactNode;
  onPress: (tab: MainTab) => void;
}

/** One side slot of the dock: 25px illustrated icon + 11px label + sliding indicator. */
const SideTab: React.FC<SideTabProps> = ({ tab, label, active, indicatorClass, icon, onPress }) => (
  <motion.button
    type="button"
    whileTap={{ scale: 0.93 }}
    onClick={() => onPress(tab)}
    aria-current={active ? 'page' : undefined}
    data-testid={`nav-${tab}`}
    className="relative h-full min-w-0 flex flex-col items-center justify-center gap-0.5 cursor-pointer select-none"
  >
    <motion.div
      key={`${tab}-icon-${active}`}
      initial={active ? { y: 2, scale: 0.92 } : false}
      animate={active ? { y: [-2, -8, -2], scale: [1, 1.16, 1.08] } : { y: 0, scale: 1 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
    >
      {icon(active)}
    </motion.div>
    <span
      className={`text-[11px] font-extrabold tracking-tight whitespace-nowrap transition-colors ${
        active ? 'text-[#F8FAFC]' : 'text-[#94A3B8]'
      }`}
    >
      {label}
    </span>
    {active && (
      <motion.span
        layoutId="sideDockIndicator"
        transition={{ type: 'spring', stiffness: 440, damping: 30 }}
        className={`absolute bottom-1.5 w-7 h-[3.5px] rounded-full ${indicatorClass}`}
      />
    )}
  </motion.button>
);

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  const handlePress = (tab: MainTab) => {
    if (tab !== activeTab) {
      soundEngine.playClick();
      onSelectTab(tab);
    }
  };

  const isHome = activeTab === 'home';

  return (
    <div className="pointer-events-none absolute bottom-[16px] left-[20px] right-[20px] z-30">
      <nav
        aria-label="ناوبری اصلی بازی"
        className="pointer-events-auto relative h-[64px] rounded-[28px] bg-[#131B2E]/96 backdrop-blur-md border border-[#263450]/85 border-t-[#324568] shadow-[0_14px_24px_rgba(3,6,14,0.82)] grid grid-cols-4 items-center px-2"
      >
        {/* RTL order, right to left: پرونده‌ها | بازی (raised hero) | فروشگاه | تنظیمات */}
        <SideTab
          tab="stages"
          label="پرونده‌ها"
          active={activeTab === 'stages'}
          indicatorClass="bg-[#14B8A6]"
          icon={(a) => <MapPinIcon size={25} active={a} />}
          onPress={handlePress}
        />

        {/* HERO RAISED 62x62 SQUIRCLE BUTTON (protruding 14px above top edge) */}
        <div className="relative flex items-center justify-center h-full">
          <motion.button
            type="button"
            onClick={() => handlePress('home')}
            aria-current={isHome ? 'page' : undefined}
            aria-label="بازی"
            data-testid="nav-home"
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

        <SideTab
          tab="shop"
          label="فروشگاه"
          active={activeTab === 'shop'}
          indicatorClass="bg-[#F59E0B]"
          icon={(a) => <ShopBagIcon size={25} active={a} />}
          onPress={handlePress}
        />

        {/* LEFT of the Shop (in RTL): تنظیمات (Settings) */}
        <SideTab
          tab="settings"
          label="تنظیمات"
          active={activeTab === 'settings'}
          indicatorClass="bg-[#14B8A6]"
          icon={(a) => <SettingsCogTabIcon size={25} active={a} />}
          onPress={handlePress}
        />
      </nav>
    </div>
  );
};
