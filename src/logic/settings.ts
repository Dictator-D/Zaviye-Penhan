/**
 * Device-level game settings (Settings screen).
 *
 * Sound-effect and music on/off stay in PlayerState.audio (already saved with the game);
 * everything here is a per-device preference kept in its own localStorage key, so a cloud
 * restore from another phone never changes this phone's volume, motion or notification choices.
 */

export const SETTINGS_STORAGE_KEY = 'zavieh_penhan_settings_v1';

export interface DeviceSettings {
  /** background music volume, 0..1 */
  musicVolume: number;
  /** Android system notifications (new cases / friendly reminders, WorkManager) */
  phoneNotifications: boolean;
  /** compact in-game preview toast when a new inbox message arrives */
  inboxPreview: boolean;
  /** turn movement/animation into plain fades */
  reduceMotion: boolean;
  /** lower the music a little while a case screen is open (reading) */
  duckMusicWhileReading: boolean;
}

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  musicVolume: 0.6,
  phoneNotifications: true,
  inboxPreview: true,
  reduceMotion: false,
  duckMusicWhileReading: true,
};

/** How much the music drops while reading a case (multiplier on the music bus). */
export const READING_DUCK_LEVEL = 0.55;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function clampVolume(v: unknown, fallback = DEFAULT_DEVICE_SETTINGS.musicVolume): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

/** Accepts anything (old/corrupt JSON) and returns a complete, valid settings object. */
export function normalizeDeviceSettings(raw: unknown): DeviceSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bool = (key: keyof DeviceSettings): boolean =>
    typeof src[key] === 'boolean' ? (src[key] as boolean) : (DEFAULT_DEVICE_SETTINGS[key] as boolean);
  return {
    musicVolume: clampVolume(src.musicVolume),
    phoneNotifications: bool('phoneNotifications'),
    inboxPreview: bool('inboxPreview'),
    reduceMotion: bool('reduceMotion'),
    duckMusicWhileReading: bool('duckMusicWhileReading'),
  };
}

export function loadDeviceSettings(storage: StorageLike | null = defaultStorage()): DeviceSettings {
  if (!storage) return { ...DEFAULT_DEVICE_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DEVICE_SETTINGS };
    return normalizeDeviceSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DEVICE_SETTINGS };
  }
}

export function saveDeviceSettings(
  settings: DeviceSettings,
  storage: StorageLike | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalizeDeviceSettings(settings)));
  } catch {
    // quota / private mode: keep working with in-memory settings
  }
}

/** Music volume shown as a Persian-friendly percentage (0..100). */
export function volumePercent(v: number): number {
  return Math.round(clampVolume(v) * 100);
}
