/**
 * 1.3.3: player avatars. Twenty light ready-made detective faces drawn in the same flat style and palette as
 * DetectiveAvatarIcon (inline SVG, no image files: ~0 KB), plus the player's own square photo.
 * `default` keeps the original DetectiveAvatarIcon exactly as before.
 */
import React from 'react';
import { DetectiveAvatarIcon } from '../icons/DetectiveIcons';
import type { AvatarChoice } from '../../logic/profile';

interface PresetSpec {
  bg: string;
  coat: string;
  accent: string;
  skin: string;
  hat: 'fedora' | 'cap' | 'beret' | 'none' | 'deerstalker';
  hatColor: string;
  eyes: 'glasses' | 'mono' | 'dots' | 'shades';
  hair?: string;
  beard?: boolean;
}

const SKINS = ['#FDBA74', '#F5C29A', '#D99A6C', '#B97A56', '#8D5A3B'];

/** Fixed table (order = id): p01..p20. */
export const PRESET_SPECS: readonly PresetSpec[] = [
  { bg: '#1D273D', coat: '#334155', accent: '#F59E0B', skin: SKINS[0], hat: 'fedora', hatColor: '#475569', eyes: 'glasses' },
  { bg: '#102428', coat: '#0F766E', accent: '#FBBF24', skin: SKINS[1], hat: 'fedora', hatColor: '#134E4A', eyes: 'dots' },
  { bg: '#241E14', coat: '#92400E', accent: '#14B8A6', skin: SKINS[2], hat: 'deerstalker', hatColor: '#B45309', eyes: 'mono' },
  { bg: '#28151D', coat: '#9F1239', accent: '#F8FAFC', skin: SKINS[0], hat: 'beret', hatColor: '#BE123C', eyes: 'dots', hair: '#3B2416' },
  { bg: '#151D2E', coat: '#1E293B', accent: '#14B8A6', skin: SKINS[3], hat: 'cap', hatColor: '#0F766E', eyes: 'shades' },
  { bg: '#1D273D', coat: '#475569', accent: '#F43F5E', skin: SKINS[4], hat: 'none', hatColor: '#000', eyes: 'glasses', hair: '#0B101B', beard: true },
  { bg: '#102428', coat: '#334155', accent: '#F59E0B', skin: SKINS[1], hat: 'none', hatColor: '#000', eyes: 'dots', hair: '#7C2D12' },
  { bg: '#241E14', coat: '#78350F', accent: '#FDE68A', skin: SKINS[0], hat: 'fedora', hatColor: '#292524', eyes: 'shades' },
  { bg: '#1B1730', coat: '#4C1D95', accent: '#FBBF24', skin: SKINS[2], hat: 'beret', hatColor: '#6D28D9', eyes: 'glasses' },
  { bg: '#151D2E', coat: '#0F172A', accent: '#2DD4BF', skin: SKINS[3], hat: 'fedora', hatColor: '#1E293B', eyes: 'mono', beard: true },
  { bg: '#28151D', coat: '#334155', accent: '#FBBF24', skin: SKINS[1], hat: 'cap', hatColor: '#BE123C', eyes: 'dots' },
  { bg: '#102428', coat: '#115E59', accent: '#F8FAFC', skin: SKINS[4], hat: 'deerstalker', hatColor: '#0F766E', eyes: 'glasses' },
  { bg: '#1D273D', coat: '#1E293B', accent: '#F59E0B', skin: SKINS[0], hat: 'none', hatColor: '#000', eyes: 'shades', hair: '#F59E0B' },
  { bg: '#241E14', coat: '#B45309', accent: '#0B101B', skin: SKINS[3], hat: 'beret', hatColor: '#292524', eyes: 'dots', beard: true },
  { bg: '#1B1730', coat: '#334155', accent: '#14B8A6', skin: SKINS[2], hat: 'fedora', hatColor: '#4C1D95', eyes: 'glasses' },
  { bg: '#151D2E', coat: '#475569', accent: '#FDE68A', skin: SKINS[1], hat: 'deerstalker', hatColor: '#78350F', eyes: 'mono' },
  { bg: '#28151D', coat: '#881337', accent: '#FBBF24', skin: SKINS[4], hat: 'none', hatColor: '#000', eyes: 'dots', hair: '#0B101B' },
  { bg: '#102428', coat: '#1E293B', accent: '#F43F5E', skin: SKINS[0], hat: 'cap', hatColor: '#334155', eyes: 'glasses' },
  { bg: '#1D273D', coat: '#0F766E', accent: '#FBBF24', skin: SKINS[2], hat: 'fedora', hatColor: '#0B101B', eyes: 'shades', beard: true },
  { bg: '#241E14', coat: '#334155', accent: '#2DD4BF', skin: SKINS[3], hat: 'beret', hatColor: '#F59E0B', eyes: 'glasses', hair: '#3B2416' },
];

function Eyes({ kind }: { kind: PresetSpec['eyes'] }) {
  if (kind === 'glasses')
    return (
      <>
        <rect x="15.2" y="22.5" width="7.8" height="5.5" rx="2.4" fill="#0F172A" stroke="#14B8A6" strokeWidth="1.4" />
        <rect x="25" y="22.5" width="7.8" height="5.5" rx="2.4" fill="#0F172A" stroke="#14B8A6" strokeWidth="1.4" />
        <path d="M23 25H25" stroke="#14B8A6" strokeWidth="1.5" />
      </>
    );
  if (kind === 'shades')
    return (
      <>
        <rect x="15" y="22.6" width="8.2" height="4.6" rx="1.6" fill="#0B101B" />
        <rect x="24.8" y="22.6" width="8.2" height="4.6" rx="1.6" fill="#0B101B" />
        <path d="M23 24.4H25" stroke="#0B101B" strokeWidth="1.5" />
      </>
    );
  if (kind === 'mono')
    return (
      <>
        <circle cx="20" cy="25" r="1.4" fill="#0B101B" />
        <circle cx="28" cy="25" r="3" fill="#0F172A" stroke="#FBBF24" strokeWidth="1.3" />
        <path d="M31 27L33 33" stroke="#FBBF24" strokeWidth="0.9" />
      </>
    );
  return (
    <>
      <circle cx="20" cy="25" r="1.5" fill="#0B101B" />
      <circle cx="28" cy="25" r="1.5" fill="#0B101B" />
    </>
  );
}

function Hat({ s }: { s: PresetSpec }) {
  switch (s.hat) {
    case 'fedora':
      return (
        <>
          <path d="M13 18.5L16.5 9.8C17.1 8.4 18.4 7.8 19.9 8.2L24 9.5L28.1 8.2C29.6 7.8 30.9 8.4 31.5 9.8L35 18.5H13Z" fill={s.hatColor} />
          <rect x="14.2" y="15.4" width="19.6" height="3" rx="1" fill={s.accent} />
          <ellipse cx="24" cy="19.2" rx="15" ry="2.8" fill={s.hatColor} stroke="#64748B" strokeWidth="0.9" />
        </>
      );
    case 'cap':
      return (
        <>
          <path d="M15 20C15 13.5 19 10.5 24 10.5C29 10.5 33 13.5 33 20H15Z" fill={s.hatColor} />
          <path d="M24 20H37C37 21.6 35.6 22.4 33.6 22.4H24V20Z" fill={s.hatColor} stroke="#0B101B" strokeWidth="0.6" />
          <circle cx="24" cy="11" r="1.3" fill={s.accent} />
        </>
      );
    case 'beret':
      return (
        <>
          <ellipse cx="22.5" cy="16.5" rx="11" ry="5" fill={s.hatColor} />
          <circle cx="22" cy="11.6" r="1.2" fill={s.hatColor} />
        </>
      );
    case 'deerstalker':
      return (
        <>
          <path d="M14.5 20C14.5 13 18.5 9.5 24 9.5C29.5 9.5 33.5 13 33.5 20H14.5Z" fill={s.hatColor} />
          <path d="M14.5 19.5L12.5 24.5L16 22Z M33.5 19.5L35.5 24.5L32 22Z" fill={s.hatColor} />
          <path d="M17 14.5H31M16 17H32" stroke={s.accent} strokeWidth="0.9" strokeOpacity="0.8" />
        </>
      );
    default:
      return s.hair ? <path d="M16 23C15.5 15.5 19 12.5 24 12.5C29 12.5 32.5 15.5 32 23C30 18.5 27.5 17.2 24 17.2C20.5 17.2 18 18.5 16 23Z" fill={s.hair} /> : null;
  }
}

export const PresetAvatarSvg: React.FC<{ id: string; size?: number }> = ({ id, size = 40 }) => {
  const idx = Math.max(1, Math.min(PRESET_SPECS.length, Number(id.slice(1)) || 1)) - 1;
  const s = PRESET_SPECS[idx];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" className="shrink-0" aria-hidden="true">
      <circle cx="24" cy="24" r="24" fill={s.bg} />
      <path d="M9 44C11 36 16.5 33 24 33C31.5 33 37 36 39 44" fill={s.coat} />
      <path d="M18 33.5L24 41L30 33.5" fill={s.accent} />
      <path d="M21 34L24 39.5L27 34" fill="#0B101B" />
      <rect x="16" y="20" width="16" height="14" rx="7" fill={s.skin} />
      {s.beard && <path d="M16.5 27.5C17 31.5 20 33.8 24 33.8C28 33.8 31 31.5 31.5 27.5C29.5 29.5 27 30 24 30C21 30 18.5 29.5 16.5 27.5Z" fill="#3B2416" />}
      <Eyes kind={s.eyes} />
      <Hat s={s} />
    </svg>
  );
};

/** Renders any avatar choice at `size` px inside the caller's round frame. */
export const PlayerAvatar: React.FC<{ avatar: AvatarChoice | null | undefined; size?: number; alt?: string }> = ({
  avatar,
  size = 40,
  alt = '',
}) => {
  const [broken, setBroken] = React.useState(false);
  const src = avatar?.kind === 'photo' ? avatar.dataUrl : '';
  React.useEffect(() => setBroken(false), [src]);
  if (avatar?.kind === 'preset') return <PresetAvatarSvg id={avatar.id} size={size} />;
  if (avatar?.kind === 'photo' && !broken) {
    return (
      <img
        src={src}
        alt={alt}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return <DetectiveAvatarIcon size={size} />;
};
