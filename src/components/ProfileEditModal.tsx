/**
 * 1.3.3 «پروفایل من»: username + avatar (20 ready-made faces, camera or gallery photo).
 * Same frame, colours and buttons as AccountModal (game-card dialog, btn-3d). Every button has a processing
 * state, double taps are ignored, and the dialog can always be closed.
 */
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { CloseIcon } from './icons/DetectiveIcons';
import { PlayerAvatar } from './avatars/PlayerAvatar';
import { soundEngine } from '../audio/soundEngine';
import { useAndroidBack } from './useAndroidBack';
import {
  NAME_CHANGE_COST,
  PRESET_AVATAR_COUNT,
  PROFILE_NAME_MAX,
  nameChangeCost,
  nameProblem,
  NAME_PROBLEM_FA,
  presetAvatarId,
  type AvatarChoice,
} from '../logic/profile';
import { toPersianDigits } from '../logic/gameRules';
import { clearProfileError, pickPhoto, renameNonceFor, saveProfile, useLocalProfile } from '../services/profileStore';

interface ProfileEditModalProps {
  signedIn: boolean;
  onClose: () => void;
  onSaved?: (message: string) => void;
  /** 1.3.3: local coin balance (a rename costs NAME_CHANGE_COST; the first name is free) */
  coins?: number;
  /** signed in: upload the latest local progress so the server sees the current balance before charging */
  onPrepareRename?: () => Promise<void>;
  /** guest rename: take the cost from the local balance */
  onLocalCharge?: (cost: number) => void;
  /** first-launch onboarding: same compact box, different heading */
  variant?: 'edit' | 'onboarding';
}

const PRESET_IDS = Array.from({ length: PRESET_AVATAR_COUNT }, (_, i) => presetAvatarId(i + 1));

function sameAvatar(a: AvatarChoice, b: AvatarChoice): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'preset' && b.kind === 'preset') return a.id === b.id;
  if (a.kind === 'photo' && b.kind === 'photo') return a.dataUrl === b.dataUrl;
  return true;
}

export const ProfileEditModal: React.FC<ProfileEditModalProps> = ({
  signedIn,
  onClose,
  onSaved,
  coins = 0,
  onPrepareRename,
  onLocalCharge,
  variant = 'edit',
}) => {
  const profile = useLocalProfile();
  const [name, setName] = useState(profile.name);
  const [avatar, setAvatar] = useState<AvatarChoice>(profile.avatar);
  const [busy, setBusy] = useState<null | 'save' | 'camera' | 'gallery'>(null);
  const [error, setError] = useState<string | null>(profile.lastError ?? null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useAndroidBack(onClose);
  useEffect(() => {
    mounted.current = true;
    if (profile.lastError) clearProfileError();
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const trimmed = name.normalize('NFC').trim();
  const nameChanged = trimmed !== profile.name;
  const avatarChanged = !sameAvatar(avatar, profile.avatar);
  const liveProblem = trimmed && nameChanged ? nameProblem(trimmed) : null;
  const cost = nameChanged && !liveProblem ? nameChangeCost(profile.name, trimmed) : 0;
  const cannotPay = cost > 0 && coins < cost;
  const canSave = !busy && (nameChanged || avatarChanged) && (!nameChanged || !liveProblem) && !cannotPay;
  // a paid rename asks once more on the same button («پرداخت … و تغییر نام») before charging
  const [confirmPay, setConfirmPay] = useState(false);
  useEffect(() => {
    setConfirmPay(false);
  }, [trimmed]);

  const handlePhoto = async (source: 'camera' | 'gallery') => {
    if (busyRef.current) return;
    busyRef.current = true;
    soundEngine.playClick();
    setError(null);
    setBusy(source);
    try {
      const res = await pickPhoto(source);
      if (!mounted.current) return;
      if (res.ok) setAvatar({ kind: 'photo', dataUrl: res.dataUrl });
      else if (!res.cancelled && res.message) setError(res.message);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  const handleSave = async () => {
    if (busyRef.current || !canSave) return;
    if (cost > 0 && !confirmPay) {
      soundEngine.playClick();
      setConfirmPay(true);
      return;
    }
    busyRef.current = true;
    soundEngine.playClick();
    setError(null);
    setBusy('save');
    try {
      const patch = { ...(nameChanged ? { name: trimmed } : {}), ...(avatarChanged ? { avatar } : {}) };
      let payNonce: string | null = null;
      if (cost > 0 && signedIn) {
        // the server charges the cloud save: upload the latest local balance first (never blocks > ~10 s)
        await Promise.race([onPrepareRename?.() ?? Promise.resolve(), new Promise((r) => setTimeout(r, 10000))]).catch(() => {});
        if (!mounted.current) return;
        payNonce = renameNonceFor(trimmed);
      }
      const res = await saveProfile(patch, { payNonce });
      if (!mounted.current) return;
      if (!res.ok) {
        soundEngine.playWrongBuzz();
        setConfirmPay(false);
        setError(res.message);
        return;
      }
      if (cost > 0 && !signedIn) onLocalCharge?.(cost);
      const paidNote = cost > 0 && (!signedIn || (res.charged ?? 0) > 0) ? ` (${toPersianDigits(cost)} سکه کم شد)` : '';
      onSaved?.(
        res.synced || !signedIn
          ? `پروفایلت ذخیره شد.${paidNote}`
          : 'پروفایلت ذخیره شد؛ به‌محض وصل شدن اینترنت با حسابت همگام می‌شه.'
      );
      onClose();
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#05080F]/84 backdrop-blur-[3px] p-4">
      <motion.div
        initial={{ scale: 0.92, opacity: 0, y: 18 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.94, opacity: 0, y: 12 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        role="dialog"
        aria-modal="true"
        aria-label="پروفایل من"
        data-testid="profile-edit-modal"
        className="game-card w-full max-w-[366px] max-h-[92%] flex flex-col rounded-[26px] p-5 gap-4 border-[#14B8A6]/45"
      >
        <div className="flex items-start justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-[52px] h-[52px] rounded-full overflow-hidden flex items-center justify-center bg-[#151D2E] border-2 border-[#14B8A6] shrink-0">
              <PlayerAvatar avatar={avatar} size={48} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-black text-[#F8FAFC] leading-snug">
                {variant === 'onboarding' ? 'نام و چهره کارآگاه' : 'پروفایل من'}
              </h2>
              <p className="text-[11px] font-bold text-[#94A3B8] leading-[1.6] mt-0.5 break-words">
                {variant === 'onboarding'
                  ? 'یه نام و چهره انتخاب کن؛ اولین نام رایگانه.'
                  : 'نام کاربری و چهره‌ای که بقیه کارآگاه‌ها می‌بینن'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onClose();
            }}
            aria-label="بستن پنجره پروفایل"
            className="w-9 h-9 rounded-full bg-[#1D273D] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto noir-scroll space-y-4 -mx-1 px-1">
          <div className="space-y-1.5">
            <label htmlFor="profile-name-input" className="text-[11.5px] font-black text-[#F8FAFC]">
              نام کاربری
            </label>
            <input
              id="profile-name-input"
              data-testid="profile-name-input"
              type="text"
              dir="auto"
              autoComplete="off"
              spellCheck={false}
              maxLength={PROFILE_NAME_MAX + 4}
              value={name}
              disabled={busy === 'save'}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder="مثلاً کارآگاه_شب"
              aria-invalid={Boolean(liveProblem)}
              className="w-full h-[44px] rounded-[14px] bg-[#1D273D] border border-[#263450] focus:border-[#14B8A6] focus:outline-none px-3.5 text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/70 text-center disabled:opacity-60"
            />
            <p className={`text-[10.5px] font-bold leading-[1.6] ${liveProblem ? 'text-[#FDA4AF]' : 'text-[#94A3B8]'}`}>
              {liveProblem ? NAME_PROBLEM_FA[liveProblem] : '۳ تا ۲۰ حرف؛ فارسی یا انگلیسی، عدد و _'}
            </p>
            {profile.name && (
              <p
                data-testid="profile-name-cost"
                className={`text-[10.5px] font-extrabold leading-[1.6] ${cannotPay ? 'text-[#FDA4AF]' : 'text-[#FBBF24]'}`}
              >
                {cannotPay
                  ? `برای تغییر نام ${toPersianDigits(NAME_CHANGE_COST)} سکه لازم داری (الان ${toPersianDigits(coins)} سکه داری).`
                  : `تغییر نام ${toPersianDigits(NAME_CHANGE_COST)} سکه هزینه داره؛ تغییر چهره رایگانه.`}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-[11.5px] font-black text-[#F8FAFC]">چهره کارآگاه</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="profile-photo-camera"
                disabled={Boolean(busy)}
                onClick={() => void handlePhoto('camera')}
                className="btn-3d btn-3d-mint h-[40px] px-2 rounded-[13px] text-[11.5px] font-black cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {busy === 'camera' ? 'در حال آماده‌سازی…' : 'عکس با دوربین'}
              </button>
              <button
                type="button"
                data-testid="profile-photo-gallery"
                disabled={Boolean(busy)}
                onClick={() => void handlePhoto('gallery')}
                className="btn-3d btn-3d-navy h-[40px] px-2 rounded-[13px] text-[11.5px] font-black text-[#F8FAFC] cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {busy === 'gallery' ? 'در حال آماده‌سازی…' : 'از گالری'}
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2 pt-1" role="radiogroup" aria-label="چهره‌های آماده">
              {PRESET_IDS.map((id) => {
                const selected = avatar.kind === 'preset' && avatar.id === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`چهره ${id.slice(1)}`}
                    data-testid={`avatar-${id}`}
                    disabled={busy === 'save'}
                    onClick={() => {
                      soundEngine.playClick();
                      setAvatar({ kind: 'preset', id });
                    }}
                    className={`aspect-square rounded-full overflow-hidden flex items-center justify-center bg-[#151D2E] border-2 cursor-pointer transition-transform active:scale-95 ${
                      selected ? 'border-[#F59E0B]' : 'border-[#263450]'
                    }`}
                  >
                    <PlayerAvatar avatar={{ kind: 'preset', id }} size={46} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            data-testid="profile-error"
            className="shrink-0 rounded-[14px] bg-[#28151D] border border-[#F43F5E]/70 px-3.5 py-2.5 text-[11.5px] font-bold text-[#FDA4AF] leading-[1.7] break-words"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          data-testid="profile-save"
          disabled={!canSave}
          onClick={() => void handleSave()}
          className="btn-3d btn-3d-amber sheen-sweep shrink-0 w-full h-[50px] rounded-[18px] text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {busy === 'save'
            ? 'در حال ذخیره…'
            : confirmPay
              ? `پرداخت ${toPersianDigits(cost)} سکه و تغییر نام`
              : 'ذخیره پروفایل'}
        </button>
      </motion.div>
    </div>
  );
};
