import React from 'react';

interface IconProps {
  className?: string;
  size?: number;
}

/**
 * 1. Chunky 3D Multi-tone Gold Medallion Coin with beveled rim,
 * engraved magnifying-angle mark in center, and animated diagonal shine sweep.
 */
export const GoldMedallionCoinIcon: React.FC<IconProps & { animated?: boolean }> = ({
  className = '',
  size = 24,
  animated = true,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    fill="none"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="coinRimGrad" x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FDE68A" />
        <stop offset="45%" stopColor="#FBBF24" />
        <stop offset="100%" stopColor="#B45309" />
      </linearGradient>
      <linearGradient id="coinFaceGrad" x1="10" y1="8" x2="30" y2="32" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F59E0B" />
        <stop offset="55%" stopColor="#D97706" />
        <stop offset="100%" stopColor="#92400E" />
      </linearGradient>
      <clipPath id="coinShineClip">
        <circle cx="20" cy="19" r="15" />
      </clipPath>
    </defs>
    {/* 3D Bottom Thickness Rim */}
    <circle cx="20" cy="22" r="16" fill="#92400E" />
    <circle cx="20" cy="20.5" r="16" fill="#B45309" />
    {/* Outer Beveled Gold Disc */}
    <circle cx="20" cy="19" r="16" fill="url(#coinRimGrad)" />
    {/* Inner Recessed Medallion */}
    <circle cx="20" cy="19" r="12.2" fill="url(#coinFaceGrad)" stroke="#FDE68A" strokeWidth="1" strokeOpacity="0.65" />
    {/* Engraved Magnifying-Angle Emblem */}
    <circle cx="18.6" cy="17.8" r="4.6" fill="#FEF3C7" fillOpacity="0.22" stroke="#FEF3C7" strokeWidth="2.1" />
    <path d="M22.2 21.4L25.4 24.6" stroke="#FEF3C7" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M16.5 16.2L18.6 14.4L20.7 16.2" stroke="#FEF3C7" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    {/* Top Specular Gloss Arc */}
    <path d="M10.5 13C12.5 9.2 16 7.4 20 7.4C24 7.4 27.5 9.2 29.5 13" stroke="#FFFBEB" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.65" />
    {/* Animated Diagonal Shine Sweep */}
    {animated && (
      <g clipPath="url(#coinShineClip)" className="coin-shine">
        <path d="M13 3L21 3L11 35L3 35Z" fill="#FFFBEB" fillOpacity="0.52" />
      </g>
    )}
  </svg>
);

/**
 * Chunky Illustrated Stack of Gold Coins for Shop Vault Hero
 */
export const CoinStackIcon: React.FC<IconProps> = ({ className = '', size = 60 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Back stack */}
    <ellipse cx="40" cy="48" rx="14" ry="5.5" fill="#92400E" />
    <rect x="26" y="42" width="28" height="6" fill="#B45309" />
    <ellipse cx="40" cy="42" rx="14" ry="5.5" fill="#F59E0B" />
    <rect x="26" y="35" width="28" height="7" fill="#D97706" />
    <ellipse cx="40" cy="35" rx="14" ry="5.5" fill="#FBBF24" />
    <rect x="26" y="28" width="28" height="7" fill="#B45309" />
    <ellipse cx="40" cy="28" rx="14" ry="5.5" fill="#FDE68A" stroke="#D97706" strokeWidth="1.2" />
    {/* Front standing medallion */}
    <circle cx="24" cy="38" r="16" fill="#92400E" />
    <circle cx="24" cy="35.5" r="16" fill="#FBBF24" stroke="#FEF3C7" strokeWidth="1.5" />
    <circle cx="24" cy="35.5" r="11.5" fill="#D97706" />
    <circle cx="22.8" cy="34.3" r="4.3" fill="#FEF3C7" fillOpacity="0.22" stroke="#FEF3C7" strokeWidth="2.1" />
    <path d="M26 37.5L29 40.5" stroke="#FEF3C7" strokeWidth="2.3" strokeLinecap="round" />
    {/* Glossy sparkles */}
    <path d="M48 13L50 18L55 20L50 22L48 27L46 22L41 20L46 18L48 13Z" fill="#FDE68A" />
    <circle cx="15" cy="17" r="2.2" fill="#FBBF24" />
  </svg>
);

/**
 * 2. Sculpted Glossy Warm-Amber Detective Lightbulb ("لامپ تمرکز")
 * Active bulbs glow warmly from within; spent bulbs appear as dark cracked glass.
 */
export const FocusBulbIcon: React.FC<
  IconProps & { active?: boolean; cracking?: boolean }
> = ({ className = '', size = 24, active = true, cracking = false }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 36 36"
    fill="none"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="bulbActiveGrad" cx="46%" cy="38%" r="58%">
        <stop offset="0%" stopColor="#FFFBEB" />
        <stop offset="42%" stopColor="#FCD34D" />
        <stop offset="82%" stopColor="#F59E0B" />
        <stop offset="100%" stopColor="#B45309" />
      </radialGradient>
      <radialGradient id="bulbDarkGrad" cx="45%" cy="35%" r="60%">
        <stop offset="0%" stopColor="#334155" />
        <stop offset="70%" stopColor="#1E293B" />
        <stop offset="100%" stopColor="#0F172A" />
      </radialGradient>
    </defs>

    {/* Bulb Glass Body */}
    <path
      d="M18 4C11.9 4 7.5 8.5 7.5 14.3C7.5 18.1 9.6 20.8 11.4 22.8C12.2 23.7 12.7 24.7 12.9 25.8H23.1C23.3 24.7 23.8 23.7 24.6 22.8C26.4 20.8 28.5 18.1 28.5 14.3C28.5 8.5 24.1 4 18 4Z"
      fill={active ? 'url(#bulbActiveGrad)' : 'url(#bulbDarkGrad)'}
      stroke={active ? '#FEF3C7' : '#475569'}
      strokeWidth="1.5"
      strokeOpacity={active ? '0.8' : '0.6'}
    />

    {/* Filament inside */}
    {active ? (
      <>
        <path
          d="M15.2 24.5V17.4L18 14.6L20.8 17.4V24.5"
          stroke="#FFFBEB"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="18" cy="13.5" r="2.6" fill="#FFFBEB" fillOpacity="0.85" />
        {/* Glossy Highlight */}
        <path
          d="M11.8 11.5C12.6 9.3 14.4 7.8 16.5 7.4"
          stroke="#FFFBEB"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeOpacity="0.82"
        />
      </>
    ) : (
      <>
        {/* Broken Dark Filament */}
        <path
          d="M15.4 24.5V18.8L17.2 17.4M20.6 24.5V19.6"
          stroke="#475569"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        {/* Glass Crack Lines */}
        <path
          d="M13 10L16.5 13.8L14.8 16.5L19.5 19.8"
          stroke={cracking ? '#F43F5E' : '#64748B'}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23.5 12L20.5 15.2"
          stroke={cracking ? '#FBBF24' : '#475569'}
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </>
    )}

    {/* Chunky Metallic Screw Base */}
    <rect x="12.5" y="25.8" width="11" height="3" rx="1.4" fill={active ? '#94A3B8' : '#334155'} />
    <rect x="13.2" y="29" width="9.6" height="2.4" rx="1.2" fill={active ? '#64748B' : '#1E293B'} />
    <path d="M15.2 31.6H20.8L19.8 33.4C19.5 33.8 19 34 18 34C17 34 16.5 33.8 16.2 33.4L15.2 31.6Z" fill="#475569" />
  </svg>
);

/**
 * 3. Colorful Illustrated Detective Avatar (for 42px HUD circle)
 */
export const DetectiveAvatarIcon: React.FC<IconProps> = ({ className = '', size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <circle cx="24" cy="24" r="24" fill="#1D273D" />
    {/* Trench coat shoulders */}
    <path d="M9 44C11 36 16.5 33 24 33C31.5 33 37 36 39 44" fill="#334155" />
    <path d="M18 33.5L24 41L30 33.5" fill="#F59E0B" />
    <path d="M21 34L24 39.5L27 34" fill="#0B101B" />
    {/* Face */}
    <rect x="16" y="20" width="16" height="14" rx="7" fill="#FDBA74" />
    <path d="M16 25C16 29.8 19.6 33.5 24 33.5C28.4 33.5 32 29.8 32 25H16Z" fill="#FB923C" fillOpacity="0.25" />
    {/* Chunky Glasses */}
    <rect x="15.2" y="22.5" width="7.8" height="5.5" rx="2.4" fill="#0F172A" stroke="#14B8A6" strokeWidth="1.4" />
    <rect x="25" y="22.5" width="7.8" height="5.5" rx="2.4" fill="#0F172A" stroke="#14B8A6" strokeWidth="1.4" />
    <path d="M23 25H25" stroke="#14B8A6" strokeWidth="1.5" />
    <path d="M17.2 24.2L19.6 24.2" stroke="#F8FAFC" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.7" />
    <path d="M27 24.2L29.4 24.2" stroke="#F8FAFC" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.7" />
    {/* Fedora Hat */}
    <path d="M13 18.5L16.5 9.8C17.1 8.4 18.4 7.8 19.9 8.2L24 9.5L28.1 8.2C29.6 7.8 30.9 8.4 31.5 9.8L35 18.5H13Z" fill="#475569" />
    <rect x="14.2" y="15.4" width="19.6" height="3" rx="1" fill="#F59E0B" />
    <ellipse cx="24" cy="19.2" rx="15" ry="2.8" fill="#334155" stroke="#64748B" strokeWidth="0.9" />
  </svg>
);

/**
 * 4. Chunky Colorful Illustrated Treasure Chest (Daily Streak Banner & Modal)
 */
export const TreasureChestIcon: React.FC<IconProps & { open?: boolean }> = ({
  className = '',
  size = 42,
  open = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Base Shadow */}
    <ellipse cx="24" cy="42" rx="17" ry="3.2" fill="#060A12" fillOpacity="0.55" />
    {/* Wooden Chest Body */}
    <rect x="7" y="21" width="34" height="19" rx="5" fill="#92400E" />
    <rect x="7" y="21" width="34" height="16" rx="5" fill="#B45309" />
    {/* Lid */}
    <path
      d={open ? 'M7 20C7 12.5 11.5 8 24 8C36.5 8 41 12.5 41 20H7Z' : 'M7 22C7 14 11.5 10 24 10C36.5 10 41 14 41 22H7Z'}
      fill="#D97706"
    />
    {/* Golden Straps */}
    <rect x="12" y="11" width="4.5" height="29" rx="1.5" fill="#FBBF24" />
    <rect x="31.5" y="11" width="4.5" height="29" rx="1.5" fill="#FBBF24" />
    <rect x="7" y="20.5" width="34" height="3.8" rx="1.2" fill="#FDE68A" />
    {/* Center Lock Clasp */}
    <rect x="19.5" y="18.5" width="9" height="10" rx="3" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.3" />
    <circle cx="24" cy="23" r="1.8" fill="#0B101B" />
    <rect x="23.2" y="24" width="1.6" height="2.6" rx="0.8" fill="#0B101B" />
    {/* Top Lid Shine */}
    <path d="M16 14H32" stroke="#FEF3C7" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.65" />
  </svg>
);

/**
 * 5. Illustrated Map & Pin Icon (Stages Dock Slot)
 */
export const MapPinIcon: React.FC<IconProps & { active?: boolean }> = ({
  className = '',
  size = 26,
  active = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Folded Map Panels */}
    <path d="M4 9.5L11.5 6.8V24.2L4 26.8V9.5Z" fill={active ? '#14B8A6' : '#334155'} />
    <path d="M11.5 6.8L20.5 10.2V27.2L11.5 24.2V6.8Z" fill={active ? '#0D9488' : '#1E293B'} />
    <path d="M20.5 10.2L28 7.5V24.5L20.5 27.2V10.2Z" fill={active ? '#2DD4BF' : '#475569'} />
    {/* Dotted Map Trail */}
    <path d="M7.5 19.5C11 17 14 21 18.5 18" stroke="#FEF3C7" strokeWidth="1.6" strokeDasharray="2.5 2.5" strokeLinecap="round" />
    {/* Chunky Amber Location Pin */}
    <path
      d="M21 5C17.9 5 15.5 7.4 15.5 10.4C15.5 14.3 21 19.5 21 19.5C21 19.5 26.5 14.3 26.5 10.4C26.5 7.4 24.1 5 21 5Z"
      fill={active ? '#F59E0B' : '#94A3B8'}
      stroke="#0B101B"
      strokeWidth="1.2"
    />
    <circle cx="21" cy="10.4" r="2.2" fill="#FFFBEB" />
  </svg>
);

/**
 * 6. Illustrated Treasure Bag / Shop Icon (Shop Dock Slot)
 */
export const ShopBagIcon: React.FC<IconProps & { active?: boolean }> = ({
  className = '',
  size = 26,
  active = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Handle */}
    <path
      d="M11 11.5V9.5C11 6.8 13.2 4.8 16 4.8C18.8 4.8 21 6.8 21 9.5V11.5"
      stroke={active ? '#FDE68A' : '#94A3B8'}
      strokeWidth="2.6"
      strokeLinecap="round"
    />
    {/* Bag Body */}
    <path
      d="M6.5 11.5H25.5L27 25.5C27.2 27.2 25.9 28.5 24.2 28.5H7.8C6.1 28.5 4.8 27.2 5 25.5L6.5 11.5Z"
      fill={active ? '#F59E0B' : '#334155'}
    />
    <path
      d="M6.5 11.5H25.5L26 16.5H6L6.5 11.5Z"
      fill={active ? '#FBBF24' : '#475569'}
    />
    {/* Center Gold Seal */}
    <circle cx="16" cy="21" r="4.2" fill={active ? '#0B101B' : '#1E293B'} />
    <circle cx="16" cy="21" r="2.4" fill={active ? '#14B8A6' : '#94A3B8'} />
  </svg>
);

/**
 * 6b. Illustrated Cog / Settings Icon (Settings Dock Slot), same chunky filled style as the map and bag
 */
export const SettingsCogTabIcon: React.FC<IconProps & { active?: boolean }> = ({
  className = '',
  size = 26,
  active = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Cog shadow (3D depth) */}
    <path
      d="M14.38 4.41 L17.62 4.41 L18.24 7.17 L21.02 8.31 L23.40 6.80 L25.70 9.10 L24.19 11.48 L25.33 14.26 L28.09 14.88 L28.09 18.12 L25.33 18.74 L24.19 21.52 L25.70 23.90 L23.40 26.20 L21.02 24.69 L18.24 25.83 L17.62 28.59 L14.38 28.59 L13.76 25.83 L10.98 24.69 L8.60 26.20 L6.30 23.90 L7.81 21.52 L6.67 18.74 L3.91 18.12 L3.91 14.88 L6.67 14.26 L7.81 11.48 L6.30 9.10 L8.60 6.80 L10.98 8.31 L13.76 7.17Z"
      transform="translate(0 1.4)"
      fill={active ? '#0F766E' : '#1E293B'}
      stroke={active ? '#0F766E' : '#1E293B'}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    {/* Cog body */}
    <path
      d="M14.38 4.41 L17.62 4.41 L18.24 7.17 L21.02 8.31 L23.40 6.80 L25.70 9.10 L24.19 11.48 L25.33 14.26 L28.09 14.88 L28.09 18.12 L25.33 18.74 L24.19 21.52 L25.70 23.90 L23.40 26.20 L21.02 24.69 L18.24 25.83 L17.62 28.59 L14.38 28.59 L13.76 25.83 L10.98 24.69 L8.60 26.20 L6.30 23.90 L7.81 21.52 L6.67 18.74 L3.91 18.12 L3.91 14.88 L6.67 14.26 L7.81 11.48 L6.30 9.10 L8.60 6.80 L10.98 8.31 L13.76 7.17Z"
      fill={active ? '#14B8A6' : '#334155'}
      stroke={active ? '#14B8A6' : '#334155'}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    {/* Inner well */}
    <circle cx="16" cy="16.5" r="6.4" fill={active ? '#0B101B' : '#1E293B'} />
    {/* Amber hub */}
    <circle cx="16" cy="16.5" r="3.9" fill={active ? '#F59E0B' : '#94A3B8'} stroke="#0B101B" strokeWidth="1.2" />
    <circle cx="16" cy="16.5" r="1.5" fill="#FFFBEB" />
  </svg>
);

/**
 * 7. Crisp Illustrated Magnifying Glass (Center Raised Play Button & Clues Button)
 */
export const HeroMagnifierIcon: React.FC<IconProps & { darkMode?: boolean }> = ({
  className = '',
  size = 30,
  darkMode = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Handle */}
    <path
      d="M23.2 23.2L30.5 30.5"
      stroke={darkMode ? '#0B101B' : '#F59E0B'}
      strokeWidth="5.2"
      strokeLinecap="round"
    />
    <path
      d="M23.2 23.2L30.5 30.5"
      stroke={darkMode ? '#1E293B' : '#FDE68A'}
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {/* Lens Outer Frame */}
    <circle
      cx="15.5"
      cy="15.5"
      r="10.2"
      fill={darkMode ? '#0B101B' : '#1D273D'}
      stroke={darkMode ? '#0B101B' : '#FBBF24'}
      strokeWidth="2.8"
    />
    {/* Glossy Teal Glass Lens */}
    <circle cx="15.5" cy="15.5" r="7.4" fill="#14B8A6" />
    <circle cx="15.5" cy="15.5" r="5.4" fill="#2DD4BF" fillOpacity="0.45" />
    {/* Specular Highlight */}
    <path
      d="M11.4 13.4C12.2 11.4 13.9 10.3 15.9 10.2"
      stroke="#FFFFFF"
      strokeWidth="2"
      strokeLinecap="round"
      strokeOpacity="0.88"
    />
  </svg>
);

/**
 * 8. Colorful Illustrated Clapperboard Video Icon
 */
export const ClapperboardIcon: React.FC<IconProps> = ({ className = '', size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 44 44" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Board Body */}
    <rect x="6" y="16" width="32" height="22" rx="5" fill="#1D273D" stroke="#38BDF8" strokeWidth="1.5" strokeOpacity="0.45" />
    {/* Top Clapper Strip */}
    <path d="M6 12C6 9.8 7.8 8 10 8H34C36.2 8 38 9.8 38 12V16.5H6V12Z" fill="#F59E0B" />
    <path d="M12 8L9 16.5H14L17 8H12Z" fill="#0B101B" />
    <path d="M22 8L19 16.5H24L27 8H22Z" fill="#0B101B" />
    <path d="M32 8L29 16.5H34L37 8H32Z" fill="#0B101B" />
    {/* Play Triangle */}
    <circle cx="22" cy="27" r="7.2" fill="#14B8A6" />
    <path d="M20.2 23.6L25.8 27L20.2 30.4V23.6Z" fill="#0B101B" />
  </svg>
);

/**
 * 9. Colorful Illustrated Gift Box Icon
 */
export const GiftBoxIcon: React.FC<IconProps> = ({ className = '', size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 44 44" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Box Base */}
    <rect x="8" y="20" width="28" height="18" rx="4.5" fill="#14B8A6" />
    <rect x="8" y="20" width="28" height="6" fill="#0F766E" fillOpacity="0.35" />
    {/* Lid */}
    <rect x="6" y="14" width="32" height="7" rx="3" fill="#2DD4BF" />
    {/* Warm Amber Ribbon */}
    <rect x="19.5" y="14" width="5" height="24" fill="#F59E0B" />
    {/* Bow */}
    <path d="M22 14C17 14 13.5 11.4 14.5 8.8C15.5 6.4 19.6 7.8 22 14Z" fill="#FBBF24" />
    <path d="M22 14C27 14 30.5 11.4 29.5 8.8C28.5 6.4 24.4 7.8 22 14Z" fill="#F59E0B" />
    <circle cx="22" cy="14" r="2.4" fill="#FEF3C7" />
  </svg>
);

/**
 * 10. Chunky Illustrated Padlock Icon (NO emoji 🔒!)
 */
export const PadlockIcon: React.FC<IconProps & { tone?: 'slate' | 'amber' }> = ({
  className = '',
  size = 20,
  tone = 'slate',
}) => (
  <svg width={size} height={size} viewBox="0 0 28 28" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M9.5 12V8.8C9.5 6.2 11.5 4.2 14 4.2C16.5 4.2 18.5 6.2 18.5 8.8V12"
      stroke={tone === 'amber' ? '#FDE68A' : '#94A3B8'}
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <rect
      x="6"
      y="11.5"
      width="16"
      height="12.5"
      rx="4"
      fill={tone === 'amber' ? '#F59E0B' : '#475569'}
    />
    <rect
      x="6"
      y="11.5"
      width="16"
      height="5"
      rx="3"
      fill={tone === 'amber' ? '#FBBF24' : '#64748B'}
    />
    <circle cx="14" cy="17" r="1.8" fill="#0B101B" />
    <rect x="13.2" y="18" width="1.6" height="3" rx="0.8" fill="#0B101B" />
  </svg>
);

/**
 * 11. Large Illustrated Sealed Vault Door for Season 2 ("عمارت متروکه")
 */
export const SealedVaultIcon: React.FC<IconProps> = ({ className = '', size = 112 }) => (
  <svg width={size} height={size} viewBox="0 0 120 120" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Outer Vault Frame */}
    <rect x="12" y="14" width="96" height="92" rx="24" fill="#1D273D" stroke="#334155" strokeWidth="3" />
    <rect x="20" y="22" width="80" height="76" rx="18" fill="#151D2E" stroke="#263450" strokeWidth="2" />
    {/* Hinges */}
    <rect x="10" y="34" width="10" height="16" rx="4" fill="#F59E0B" />
    <rect x="10" y="70" width="10" height="16" rx="4" fill="#F59E0B" />
    {/* Central Heavy Wheel */}
    <circle cx="62" cy="60" r="24" fill="#0B101B" stroke="#475569" strokeWidth="4" />
    <circle cx="62" cy="60" r="15" fill="#1D273D" stroke="#F59E0B" strokeWidth="3" />
    <path d="M62 38V82M40 60H84M47 45L77 75M77 45L47 75" stroke="#FBBF24" strokeWidth="3.2" strokeLinecap="round" />
    <circle cx="62" cy="60" r="7.5" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.5" />
    {/* Wax / Security Seal Ribbon */}
    <rect x="24" y="80" width="74" height="10" rx="5" fill="#F43F5E" fillOpacity="0.85" />
    <circle cx="92" cy="32" r="5" fill="#14B8A6" />
    <circle cx="32" cy="32" r="3.5" fill="#64748B" />
  </svg>
);

/**
 * 12. Bespoke Colorful Illustrated Mystery Icon per Case Theme (for 76px Centerpiece)
 */
export const CaseThemeIllustration: React.FC<{ slug: string; size?: number }> = ({
  slug,
  size = 54,
}) => {
  switch (slug) {
    case 'rain-no-hair':
      // Rain cloud + gleaming raindrops + amber detective halo
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <path
            d="M16 30H40C44.4 30 48 26.6 48 22.4C48 18.6 45 15.5 41.3 15.1C39.8 10.4 35.4 7 30.2 7C24 7 18.9 11.8 18.6 18C14.7 18.4 11.6 21.6 11.6 25.5C11.6 28.2 13.6 30 16 30Z"
            fill="#38BDF8"
          />
          <path
            d="M18 28H39C42.5 28 45.2 25.3 45.2 22C45.2 18.9 42.9 16.4 39.8 16.1C38.6 12.2 35 9.5 30.7 9.5C25.5 9.5 21.3 13.5 21 18.5C17.8 18.8 15.2 21.4 15.2 24.5C15.2 26.7 16.5 28 18 28Z"
            fill="#7DD3FC"
          />
          {/* Raindrops */}
          <path d="M18 35C18 35 15 39.5 15 41.5C15 43.2 16.3 44.5 18 44.5C19.7 44.5 21 43.2 21 41.5C21 39.5 18 35 18 35Z" fill="#14B8A6" />
          <path d="M29 37C29 37 26 41.5 26 43.5C26 45.2 27.3 46.5 29 46.5C30.7 46.5 32 45.2 32 43.5C32 41.5 29 37 29 37Z" fill="#F59E0B" />
          <path d="M40 35C40 35 37 39.5 37 41.5C37 43.2 38.3 44.5 40 44.5C41.7 44.5 43 43.2 43 41.5C43 39.5 40 35 40 35Z" fill="#38BDF8" />
        </svg>
      );

    case 'out-of-breath':
      // Chunky Stopwatch + Running Track Wave
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <rect x="23" y="6" width="10" height="4.5" rx="2" fill="#F59E0B" />
          <circle cx="28" cy="31" r="18" fill="#14B8A6" />
          <circle cx="28" cy="31" r="14" fill="#0B101B" />
          <path d="M28 21V31L35 35" stroke="#FBBF24" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="28" cy="31" r="3" fill="#F43F5E" />
          <path d="M10 15L14 19" stroke="#F59E0B" strokeWidth="3.5" strokeLinecap="round" />
        </svg>
      );

    case 'blade-at-throat':
      // Classic Barber Pole / Shaving Blade & Mirror
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <rect x="17" y="10" width="22" height="36" rx="11" fill="#F8FAFC" stroke="#475569" strokeWidth="2.5" />
          <path d="M18 20L38 14V21L18 27V20Z" fill="#F43F5E" />
          <path d="M18 32L38 26V33L18 39V32Z" fill="#14B8A6" />
          <rect x="14" y="8" width="28" height="6" rx="3" fill="#F59E0B" />
          <rect x="14" y="42" width="28" height="6" rx="3" fill="#F59E0B" />
        </svg>
      );

    case 'twentieth-floor':
      // Elevator Cabin & Floor Indicator
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <rect x="10" y="9" width="36" height="38" rx="8" fill="#334155" stroke="#64748B" strokeWidth="2" />
          <rect x="15" y="18" width="12" height="24" rx="2.5" fill="#14B8A6" />
          <rect x="29" y="18" width="12" height="24" rx="2.5" fill="#0D9488" />
          <rect x="19" y="11.5" width="18" height="4.5" rx="2" fill="#0B101B" />
          <circle cx="24" cy="13.8" r="1.4" fill="#F59E0B" />
          <circle cx="32" cy="13.8" r="1.4" fill="#F43F5E" />
        </svg>
      );

    case 'coffee-evidence':
      // Steaming Espresso Cup + Fingerprint Clue
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <path d="M13 24H37V36C37 41.5 32.5 46 27 46H23C17.5 46 13 41.5 13 36V24Z" fill="#F59E0B" />
          <path d="M37 27H41C43.5 27 45.5 29 45.5 31.5C45.5 34 43.5 36 41 36H37" stroke="#FBBF24" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M20 18C20 15 22 14 22 11" stroke="#94A3B8" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M28 18C28 15 30 14 30 11" stroke="#14B8A6" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="25" cy="34.5" r="4.5" fill="#0B101B" fillOpacity="0.25" stroke="#FEF3C7" strokeWidth="1.6" />
        </svg>
      );

    case 'heavy-suitcase':
      // Vintage Detective Suitcase
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <path d="M21 17V13.5C21 11.8 22.4 10.5 24 10.5H32C33.6 10.5 35 11.8 35 13.5V17" stroke="#FBBF24" strokeWidth="3.2" strokeLinecap="round" />
          <rect x="8" y="17" width="40" height="28" rx="7" fill="#D97706" />
          <rect x="14" y="17" width="5" height="28" fill="#FBBF24" />
          <rect x="37" y="17" width="5" height="28" fill="#FBBF24" />
          <rect x="23" y="27" width="10" height="7" rx="2.5" fill="#14B8A6" />
        </svg>
      );

    case 'mansion-candle':
      // Season 2: Glowing Candlestick in Locked Library
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <path d="M28 8C28 8 34 14.5 34 19C34 22.3 31.3 25 28 25C24.7 25 22 22.3 22 19C22 14.5 28 8 28 8Z" fill="#F59E0B" />
          <path d="M28 13C28 13 31 16.5 31 19C31 20.7 29.7 22 28 22C26.3 22 25 20.7 25 19C25 16.5 28 13 28 13Z" fill="#FEF3C7" />
          <rect x="21" y="25" width="14" height="19" rx="3" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="1.6" />
          <rect x="16" y="43" width="24" height="5" rx="2.5" fill="#D97706" />
          <circle cx="28" cy="34" r="2.2" fill="#14B8A6" />
        </svg>
      );

    case 'mansion-portrait':
      // Season 2: Ornate Mansion Portrait Frame
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <rect x="11" y="9" width="34" height="38" rx="6" fill="#D97706" stroke="#FDE68A" strokeWidth="2" />
          <rect x="16" y="14" width="24" height="28" rx="3" fill="#1D273D" />
          <circle cx="28" cy="24" r="5" fill="#14B8A6" />
          <path d="M20 39C21.5 33.5 24.5 31.5 28 31.5C31.5 31.5 34.5 33.5 36 39" fill="#0F766E" />
          <path d="M18 16L38 16" stroke="#FBBF24" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.6" />
        </svg>
      );

    case 'mansion-key':
      // Season 2: Heavy Antique Mansion Safe Key
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <circle cx="19" cy="28" r="10" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="2" />
          <circle cx="19" cy="28" r="4.2" fill="#151D2E" />
          <rect x="28" y="25.2" width="20" height="5.6" rx="2.5" fill="#FBBF24" />
          <rect x="37" y="30" width="4" height="7" rx="1.5" fill="#D97706" />
          <rect x="43" y="30" width="4" height="5.5" rx="1.5" fill="#D97706" />
          <circle cx="19" cy="14" r="2.2" fill="#14B8A6" />
        </svg>
      );

    default:
      // Signature Colorful Mystery Dossier + Amber Magnifier
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true">
          <path d="M8 17C8 14.2 10.2 12 13 12H23L27 16.5H43C45.8 16.5 48 18.7 48 21.5V40C48 42.8 45.8 45 43 45H13C10.2 45 8 42.8 8 40V17Z" fill="#F59E0B" />
          <rect x="12" y="21" width="32" height="20" rx="4" fill="#1D273D" />
          <circle cx="27" cy="30" r="6.5" fill="#14B8A6" stroke="#FEF3C7" strokeWidth="2" />
          <path d="M32 35L36.5 39.5" stroke="#FBBF24" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
  }
};

/**
 * 13. Intro Mechanical Camera Aperture Emblem (Midnight Sapphire + Warm Amber + Mint-Teal)
 */
export const ApertureEmblemSvg: React.FC<{ className?: string; openAmount?: number }> = ({
  className = '',
  openAmount = 0,
}) => {
  const spread = openAmount * 6.5;
  return (
    <svg viewBox="0 0 180 180" fill="none" className={className} aria-hidden="true">
      <circle cx="90" cy="90" r="82" stroke="#263450" strokeWidth="2" />
      <circle cx="90" cy="90" r="71" stroke="#F59E0B" strokeWidth="2" strokeDasharray="8 6" strokeOpacity="0.65" />
      <circle cx="90" cy="90" r="59" fill="#151D2E" stroke="#334155" strokeWidth="2" />

      {[0, 60, 120, 180, 240, 300].map((angle, idx) => (
        <g
          key={angle}
          transform={`rotate(${angle + openAmount * 14} 90 90) translate(0 ${-spread})`}
          style={{ transition: 'transform 680ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          <path
            d="M90 36L128 60L106 86L72 64Z"
            fill={idx % 2 === 0 ? '#1D273D' : '#151D2E'}
            stroke="#334155"
            strokeWidth="1.5"
          />
          <path d="M90 38L125 60" stroke="#F59E0B" strokeWidth="1.3" strokeOpacity="0.7" />
        </g>
      ))}

      <circle cx="90" cy="90" r="24" fill="#0B101B" stroke="#F59E0B" strokeWidth="2.5" />
      <circle cx="90" cy="90" r="14" fill="#14B8A6" fillOpacity="0.22" stroke="#14B8A6" strokeWidth="2" />
      <circle cx="90" cy="90" r="5.5" fill="#FBBF24" />
    </svg>
  );
};

/* ==================== CHUNKY UTILITY & BADGE ICONS ==================== */

export const StarIcon: React.FC<IconProps & { filled?: boolean }> = ({
  className = '',
  size = 18,
  filled = true,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M12 2.4L14.95 8.35L21.5 9.3L16.75 13.92L17.88 20.45L12 17.36L6.12 20.45L7.25 13.92L2.5 9.3L9.05 8.35L12 2.4Z"
      fill={filled ? '#FBBF24' : '#1D273D'}
      stroke={filled ? '#D97706' : '#334155'}
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    {filled && <path d="M12 5.2L13.5 8.8" stroke="#FFFBEB" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.7" />}
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M5 12.5L9.8 17.3L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M14.5 6L8.5 12L14.5 18" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M9.5 6L15.5 12L9.5 18" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M6 9.5L12 15.5L18 9.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const SendArrowUpIcon: React.FC<IconProps> = ({ className = '', size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M12 19V5.5M12 5.5L6.5 11M12 5.5L17.5 11" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ className = '', size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M10 4.5V15.5M4.5 10H15.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ className = '', size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <rect x="9" y="9" width="11" height="11" rx="3" stroke="currentColor" strokeWidth="2.2" />
    <path d="M6 15H5C3.9 15 3 14.1 3 13V5C3 3.9 3.9 3 5 3H13C14.1 3 15 3.9 15 5V6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

/** 1.3.3 part 3: social hub / game room entry (two detectives) */
export const PeopleIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <circle cx="9" cy="8" r="3.4" stroke="currentColor" strokeWidth="2.2" />
    <path d="M3 19.5C3.6 16.4 6 14.6 9 14.6C12 14.6 14.4 16.4 15 19.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M15.6 5.2C17.3 5.5 18.5 6.9 18.5 8.6C18.5 10.3 17.3 11.7 15.6 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M17.6 14.9C19.4 15.5 20.6 17 21 19.2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const BellIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M18 15V10.5C18 7.2 15.3 4.5 12 4.5C8.7 4.5 6 7.2 6 10.5V15L4 17.5H20L18 15Z" fill="currentColor" />
    <path d="M9.8 19C10.2 20.1 11 20.8 12 20.8C13 20.8 13.8 20.1 14.2 19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const SparkleBadgeIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z" fill="#FBBF24" stroke="#B45309" strokeWidth="1" />
  </svg>
);

export const SoundIcon: React.FC<IconProps & { muted?: boolean }> = ({
  className = '',
  size = 18,
  muted = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path d="M4.5 9.5H8.5L13.5 5.2V18.8L8.5 14.5H4.5C3.7 14.5 3 13.8 3 13V11C3 10.2 3.7 9.5 4.5 9.5Z" fill="currentColor" />
    {muted ? (
      <path d="M17 9.5L21 14.5M21 9.5L17 14.5" stroke="#F43F5E" strokeWidth="2.4" strokeLinecap="round" />
    ) : (
      <>
        <path d="M16.5 9.2C17.8 10.7 17.8 13.3 16.5 14.8" stroke="#14B8A6" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M19.2 6.8C21.6 9.6 21.6 14.4 19.2 17.2" stroke="#14B8A6" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.65" />
      </>
    )}
  </svg>
);

export const SettingsGearIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <circle cx="12" cy="12" r="3.6" fill="#F59E0B" />
    <path
      d="M12 2.8L13.7 5.2C14.5 5.4 15.2 5.7 15.9 6.2L18.7 5.6L20.2 8.2L18.4 10.5C18.5 11 18.6 11.5 18.6 12C18.6 12.5 18.5 13 18.4 13.5L20.2 15.8L18.7 18.4L15.9 17.8C15.2 18.3 14.5 18.6 13.7 18.8L12 21.2L10.3 18.8C9.5 18.6 8.8 18.3 8.1 17.8L5.3 18.4L3.8 15.8L5.6 13.5C5.5 13 5.4 12.5 5.4 12C5.4 11.5 5.5 11 5.6 10.5L3.8 8.2L5.3 5.6L8.1 6.2C8.8 5.7 9.5 5.4 10.3 5.2L12 2.8Z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

/* ==================== NEW ILLUSTRATED ICONS FOR WHEEL, GEAR & MODALS ==================== */

/** Chunky Colorful Illustrated Lucky Spinning Wheel Icon (Home tile & Shop banner) */
export const LuckyWheelEmblemIcon: React.FC<IconProps> = ({ className = '', size = 42 }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Outer Beveled Gold Rim */}
    <circle cx="24" cy="25.5" r="19" fill="#92400E" />
    <circle cx="24" cy="24" r="19" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.5" />
    {/* Alternating Colorful Slices */}
    <path d="M24 24L24 8A16 16 0 0 1 37.86 16Z" fill="#14B8A6" />
    <path d="M24 24L37.86 16A16 16 0 0 1 37.86 32Z" fill="#1D273D" />
    <path d="M24 24L37.86 32A16 16 0 0 1 24 40Z" fill="#F43F5E" />
    <path d="M24 24L24 40A16 16 0 0 1 10.14 32Z" fill="#FBBF24" />
    <path d="M24 24L10.14 32A16 16 0 0 1 10.14 16Z" fill="#1E294B" />
    <path d="M24 24L10.14 16A16 16 0 0 1 24 8Z" fill="#0D9488" />
    {/* Center Hub */}
    <circle cx="24" cy="24" r="6" fill="#FBBF24" stroke="#0B101B" strokeWidth="1.8" />
    <circle cx="24" cy="24" r="2.2" fill="#FFFBEB" />
    {/* Top Clapper Pointer */}
    <path d="M24 12L20 4.5H28L24 12Z" fill="#FEF3C7" stroke="#B45309" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

/** Chunky Illustrated Golden Free Clue Voucher Card */
export const ClueVoucherIcon: React.FC<IconProps> = ({ className = '', size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <rect x="4" y="9" width="32" height="22" rx="6" fill="#0F766E" />
    <rect x="4" y="8" width="32" height="21" rx="6" fill="#14B8A6" stroke="#99F6E4" strokeWidth="1.3" />
    {/* Ticket Side Notches */}
    <circle cx="4" cy="18.5" r="3" fill="#151D2E" />
    <circle cx="36" cy="18.5" r="3" fill="#151D2E" />
    {/* Magnifier inside voucher */}
    <circle cx="18.5" cy="17.5" r="5.2" fill="#0B101B" stroke="#FEF3C7" strokeWidth="2" />
    <path d="M22.5 21.5L26 25" stroke="#FEF3C7" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="16.8" cy="15.8" r="1.4" fill="#2DD4BF" />
  </svg>
);

/** Chunky Illustrated Bonus Wheel Spin Ticket */
export const WheelTicketIcon: React.FC<IconProps> = ({ className = '', size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <rect x="4" y="10" width="32" height="21" rx="6" fill="#B45309" />
    <rect x="4" y="8.5" width="32" height="20.5" rx="6" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.3" />
    <circle cx="4" cy="18.5" r="3" fill="#151D2E" />
    <circle cx="36" cy="18.5" r="3" fill="#151D2E" />
    <path d="M13 12V25" stroke="#B45309" strokeWidth="1.5" strokeDasharray="2.5 2.5" />
    {/* Star emblem */}
    <path d="M24.5 13L26 16.5L29.8 17L27 19.6L27.7 23.3L24.5 21.5L21.3 23.3L22 19.6L19.2 17L23 16.5L24.5 13Z" fill="#0B101B" />
  </svg>
);

/** Modal A Header Artwork: Unlocked Golden Padlock + Glowing Open Detective Dossier */
export const UnlockedDossierHeaderIcon: React.FC<IconProps> = ({ className = '', size = 96 }) => (
  <svg width={size} height={size} viewBox="0 0 108 108" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    {/* Soft Warm Backing Halo Circle */}
    <circle cx="54" cy="54" r="46" fill="#1D273D" stroke="#F59E0B" strokeWidth="2" strokeOpacity="0.45" />
    {/* Open Detective Dossier Folder */}
    <path d="M20 42C20 38.7 22.7 36 26 36H44L49 41H82C85.3 41 88 43.7 88 47V78C88 81.3 85.3 84 82 84H26C22.7 84 20 81.3 20 78V42Z" fill="#D97706" />
    {/* Glowing Inner Cream Pages */}
    <rect x="26" y="45" width="56" height="33" rx="5" fill="#FEF3C7" />
    <path d="M33 54H60M33 61H54M33 68H48" stroke="#92400E" strokeWidth="2.4" strokeLinecap="round" strokeOpacity="0.55" />
    {/* Front Tilted Folder Flap */}
    <path d="M18 54C18 51.2 20.2 49 23 49H85C87.8 49 90 51.2 90 54L87 80C86.7 82.4 84.7 84 82.3 84H25.7C23.3 84 21.3 82.4 21 80L18 54Z" fill="#F59E0B" stroke="#FDE68A" strokeWidth="1.5" />
    {/* Unlocked Golden Padlock Floating Proudly at Top Right */}
    <path d="M62 35V26C62 21.6 65.6 18 70 18C74.4 18 78 21.6 78 26V28" stroke="#FEF3C7" strokeWidth="4" strokeLinecap="round" />
    <rect x="55" y="34" width="24" height="19" rx="5.5" fill="#14B8A6" stroke="#99F6E4" strokeWidth="1.8" />
    <circle cx="67" cy="42.5" r="2.6" fill="#0B101B" />
    <rect x="65.8" y="44" width="2.4" height="4.2" rx="1.2" fill="#0B101B" />
    {/* Matte Sparkles */}
    <path d="M27 24L29 29L34 31L29 33L27 38L25 33L20 31L25 29L27 24Z" fill="#FBBF24" />
    <circle cx="88" cy="30" r="3" fill="#2DD4BF" />
  </svg>
);

/** Modal B Header Artwork: Archive Cabinet with Stacked Detective Folders + Amber Sparkle */
export const ArchiveCabinetHeaderIcon: React.FC<IconProps> = ({ className = '', size = 96 }) => (
  <svg width={size} height={size} viewBox="0 0 108 108" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <circle cx="54" cy="54" r="46" fill="#1D273D" stroke="#14B8A6" strokeWidth="2" strokeOpacity="0.45" />
    {/* Cabinet Shell */}
    <rect x="26" y="26" width="56" height="58" rx="10" fill="#151D2E" stroke="#3B527A" strokeWidth="2.5" />
    {/* Top Open Drawer with Stacked Folders */}
    <rect x="33" y="32" width="42" height="16" rx="4" fill="#0D9488" />
    <rect x="36" y="25" width="16" height="9" rx="3" fill="#F59E0B" />
    <rect x="48" y="27" width="18" height="8" rx="3" fill="#FBBF24" />
    <rect x="31" y="38" width="46" height="14" rx="4" fill="#1E294B" stroke="#2DD4BF" strokeWidth="1.8" />
    <rect x="46" y="43.5" width="16" height="3.2" rx="1.6" fill="#FBBF24" />
    {/* Bottom Drawer */}
    <rect x="31" y="58" width="46" height="18" rx="4" fill="#1E294B" stroke="#334155" strokeWidth="1.8" />
    <rect x="46" y="65.5" width="16" height="3.2" rx="1.6" fill="#94A3B8" />
    {/* Warm Amber Sparkle Badge */}
    <circle cx="80" cy="30" r="11" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="2" />
    <path d="M80 23.5L81.7 28.3L86.5 30L81.7 31.7L80 36.5L78.3 31.7L73.5 30L78.3 28.3L80 23.5Z" fill="#0B101B" />
  </svg>
);

/** Playful Shrugging Detective Magnifying Glass Illustration (for Lucky Wheel "پوچ" Modal) */
export const ShruggingMagnifierIcon: React.FC<IconProps> = ({ className = '', size = 86 }) => (
  <svg width={size} height={size} viewBox="0 0 96 96" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <circle cx="48" cy="48" r="40" fill="#1D273D" stroke="#334155" strokeWidth="2" />
    {/* Shrugging Mini Arms */}
    <path d="M22 54C16 51 15 44 19 41" stroke="#94A3B8" strokeWidth="4" strokeLinecap="round" />
    <path d="M74 54C80 51 81 44 77 41" stroke="#94A3B8" strokeWidth="4" strokeLinecap="round" />
    {/* Magnifier Handle */}
    <path d="M58 58L71 71" stroke="#B45309" strokeWidth="9" strokeLinecap="round" />
    <path d="M58 58L71 71" stroke="#F59E0B" strokeWidth="4.5" strokeLinecap="round" />
    {/* Magnifier Rim & Lens */}
    <circle cx="44" cy="44" r="20" fill="#151D2E" stroke="#F59E0B" strokeWidth="4.5" />
    <circle cx="44" cy="44" r="15.5" fill="#24314D" />
    {/* Playful Wry Detective Face inside lens */}
    <circle cx="38.5" cy="41.5" r="2.4" fill="#F8FAFC" />
    <circle cx="49.5" cy="41.5" r="2.4" fill="#F8FAFC" />
    {/* Raised curious eyebrows */}
    <path d="M35 36.5L41 35.5" stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
    <path d="M47 36.5L53 38" stroke="#FBBF24" strokeWidth="2" strokeLinecap="round" />
    {/* Playful wry smile */}
    <path d="M38.5 50C41.5 48.2 46.5 48.2 49.5 49.8" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" />
    {/* Tiny floating question mark */}
    <circle cx="67" cy="25" r="7" fill="#334155" />
    <path d="M65.2 23.2C65.2 22 66 21.2 67.2 21.2C68.3 21.2 69 22 69 23C69 24.2 67.2 24.5 67.2 26" stroke="#FBBF24" strokeWidth="1.9" strokeLinecap="round" />
    <circle cx="67.2" cy="28.3" r="1" fill="#FBBF24" />
  </svg>
);

/** Escalating Colorful Illustrated Icons for Real-Money Myket Coin Bundles */
export const CoinBundleTierIcon: React.FC<
  IconProps & { tier: 'pouch' | 'chest' | 'vault' | 'treasury' }
> = ({ className = '', size = 44, tier }) => {
  if (tier === 'pouch') {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
        <path d="M18 11L21 16H27L30 11L26 12.5L24 9.5L22 12.5L18 11Z" fill="#D97706" />
        <rect x="17.5" y="15" width="13" height="3.5" rx="1.75" fill="#14B8A6" />
        <path d="M14 23C14 19 18 17.5 24 17.5C30 17.5 34 19 34 23C35.8 27.5 36.5 34 32.5 37.5C29.5 40 18.5 40 15.5 37.5C11.5 34 12.2 27.5 14 23Z" fill="#B45309" />
        <path d="M15.2 23.2C15.2 19.8 18.6 18.5 24 18.5C29.4 18.5 32.8 19.8 32.8 23.2C34.2 27.2 34.8 32.8 31.4 35.8C28.8 38 19.2 38 16.6 35.8C13.2 32.8 13.8 27.2 15.2 23.2Z" fill="#F59E0B" />
        <circle cx="24" cy="28.5" r="5.5" fill="#FEF3C7" stroke="#B45309" strokeWidth="1.6" />
        <path d="M24 25.4L25.1 27.6L27.5 28L25.8 29.6L26.2 32L24 30.8L21.8 32L22.2 29.6L20.5 28L22.9 27.6L24 25.4Z" fill="#D97706" />
      </svg>
    );
  }

  if (tier === 'chest') {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
        <rect x="7" y="19" width="34" height="20" rx="6" fill="#92400E" />
        <rect x="8.5" y="20" width="31" height="17" rx="5" fill="#B45309" />
        <path d="M9 21C9 15 14 12 24 12C34 12 39 15 39 21H9Z" fill="#D97706" />
        <circle cx="17" cy="20" r="4.5" fill="#FBBF24" stroke="#92400E" strokeWidth="1.4" />
        <circle cx="24" cy="18.5" r="5" fill="#FDE68A" stroke="#B45309" strokeWidth="1.4" />
        <circle cx="31" cy="20" r="4.5" fill="#F59E0B" stroke="#92400E" strokeWidth="1.4" />
        <rect x="7" y="23" width="34" height="4" rx="1.5" fill="#F59E0B" />
        <rect x="20.5" y="21.5" width="7" height="8" rx="2" fill="#14B8A6" stroke="#99F6E4" strokeWidth="1.3" />
        <circle cx="24" cy="25.5" r="1.4" fill="#0B101B" />
      </svg>
    );
  }

  if (tier === 'vault') {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
        <rect x="7" y="10" width="34" height="29" rx="7" fill="#1E294B" stroke="#F59E0B" strokeWidth="2.2" />
        <rect x="11" y="14" width="26" height="21" rx="4.5" fill="#151D2E" stroke="#3B527A" strokeWidth="1.5" />
        <circle cx="24" cy="24.5" r="7.5" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.6" />
        <circle cx="24" cy="24.5" r="3.4" fill="#0B101B" />
        <path d="M24 17V20M24 29V32M16.5 24.5H19.5M28.5 24.5H31.5" stroke="#FEF3C7" strokeWidth="2" strokeLinecap="round" />
        <circle cx="37" cy="12" r="4.5" fill="#14B8A6" stroke="#99F6E4" strokeWidth="1.4" />
        <path d="M35.2 12L36.5 13.3L39 10.8" stroke="#0B101B" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // Grand Treasury Stack
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
      <ellipse cx="16" cy="34" rx="9" ry="4" fill="#B45309" />
      <ellipse cx="16" cy="30" rx="9" ry="4" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.2" />
      <ellipse cx="16" cy="26" rx="9" ry="4" fill="#FBBF24" stroke="#FEF3C7" strokeWidth="1.2" />
      <ellipse cx="32" cy="34" rx="9" ry="4" fill="#B45309" />
      <ellipse cx="32" cy="30" rx="9" ry="4" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="1.2" />
      <ellipse cx="24" cy="36" rx="10" ry="4.5" fill="#D97706" />
      <ellipse cx="24" cy="31.5" rx="10" ry="4.5" fill="#FBBF24" stroke="#FEF3C7" strokeWidth="1.3" />
      <ellipse cx="24" cy="27" rx="10" ry="4.5" fill="#FDE68A" stroke="#F59E0B" strokeWidth="1.3" />
      {/* Crown emblem above treasury */}
      <path d="M15 20L17.5 11L24 15.5L30.5 11L33 20H15Z" fill="#14B8A6" stroke="#99F6E4" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="24" cy="10" r="2.2" fill="#FBBF24" />
    </svg>
  );
};

/** Colorful Illustrated Cloud Shield Icon for Account & Cloud Save */
export const CloudShieldIcon: React.FC<IconProps & { active?: boolean }> = ({
  className = '',
  size = 42,
  active = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M14 33H34.5C38.6 33 42 29.8 42 25.8C42 22.1 39.2 19.1 35.6 18.6C34.4 13.7 30 10 24.7 10C19.1 10 14.5 14.1 13.7 19.5C10 20.1 7 23.3 7 27.2C7 30.5 10.1 33 14 33Z"
      fill={active ? '#0F766E' : '#1E294B'}
      stroke={active ? '#2DD4BF' : '#3B527A'}
      strokeWidth="2"
    />
    <path
      d="M24 16L31.5 19.2V25.2C31.5 29.8 28.3 33.8 24 35.4C19.7 33.8 16.5 29.8 16.5 25.2V19.2L24 16Z"
      fill={active ? '#14B8A6' : '#F59E0B'}
      stroke={active ? '#99F6E4' : '#FEF3C7'}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path
      d="M21 25.2L23.2 27.4L27.6 23"
      stroke="#0B101B"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Trustworthy Shield Icon for Myket Secure Billing Section */
export const MyketShieldIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M12 2.5L19.5 5.6V11.8C19.5 16.4 16.4 20.2 12 21.8C7.6 20.2 4.5 16.4 4.5 11.8V5.6L12 2.5Z"
      fill="#14B8A6"
      stroke="#99F6E4"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path
      d="M8.8 12.1L11 14.3L15.4 9.9"
      stroke="#0B101B"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Show / Hide Password Eye Icon */
export const EyeToggleIcon: React.FC<IconProps & { visible?: boolean }> = ({
  className = '',
  size = 18,
  visible = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M2.5 12C4.6 7.8 8 5.5 12 5.5C16 5.5 19.4 7.8 21.5 12C19.4 16.2 16 18.5 12 18.5C8 18.5 4.6 16.2 2.5 12Z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
    {!visible && (
      <path d="M4 4L20 20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    )}
  </svg>
);

/** Clean Sync Arrows Icon */
export const SyncArrowsIcon: React.FC<IconProps> = ({ className = '', size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`shrink-0 ${className}`} aria-hidden="true">
    <path
      d="M20 11A8 8 0 0 0 6.3 5.7L4 8M4 4V8H8"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M4 13A8 8 0 0 0 17.7 18.3L20 16M20 20V16H16"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);


