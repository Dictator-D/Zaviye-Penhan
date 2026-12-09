import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEVICE_SETTINGS,
  SETTINGS_STORAGE_KEY,
  clampVolume,
  loadDeviceSettings,
  normalizeDeviceSettings,
  saveDeviceSettings,
  volumePercent,
} from './settings';
import { STORAGE_KEY, createInitialPlayerState, loadPlayerState, savePlayerState } from './gameRules';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
}

test('device settings: defaults when nothing or garbage is stored', () => {
  assert.deepEqual(loadDeviceSettings(memoryStorage()), DEFAULT_DEVICE_SETTINGS);
  assert.deepEqual(
    loadDeviceSettings(memoryStorage({ [SETTINGS_STORAGE_KEY]: '{not json' })),
    DEFAULT_DEVICE_SETTINGS
  );
  assert.deepEqual(loadDeviceSettings(null), DEFAULT_DEVICE_SETTINGS);
});

test('device settings: save -> load round trip keeps every choice', () => {
  const store = memoryStorage();
  const chosen = {
    musicVolume: 0.25,
    phoneNotifications: false,
    inboxPreview: false,
    reduceMotion: true,
    duckMusicWhileReading: false,
  };
  saveDeviceSettings(chosen, store);
  assert.ok(store.data.has(SETTINGS_STORAGE_KEY));
  assert.deepEqual(loadDeviceSettings(store), chosen);
});

test('device settings: partial / old / wrong-typed values are repaired field by field', () => {
  const s = normalizeDeviceSettings({ musicVolume: 7, reduceMotion: 'yes', inboxPreview: false, extra: 1 });
  assert.equal(s.musicVolume, 1);
  assert.equal(s.reduceMotion, DEFAULT_DEVICE_SETTINGS.reduceMotion);
  assert.equal(s.inboxPreview, false);
  assert.equal(s.phoneNotifications, true);
  assert.ok(!('extra' in s));
  assert.equal(normalizeDeviceSettings(null).musicVolume, DEFAULT_DEVICE_SETTINGS.musicVolume);
});

test('device settings: volume clamping and percent', () => {
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume('0.333'), 0.33);
  assert.equal(clampVolume(Number.NaN), DEFAULT_DEVICE_SETTINGS.musicVolume);
  assert.equal(volumePercent(0.6), 60);
});

test('device settings: storage errors never throw', () => {
  const broken = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.deepEqual(loadDeviceSettings(broken), DEFAULT_DEVICE_SETTINGS);
  assert.doesNotThrow(() => saveDeviceSettings(DEFAULT_DEVICE_SETTINGS, broken));
});

test('sound/music toggles persist with the game save (PlayerState.audio)', () => {
  const g = globalThis as unknown as { window?: unknown };
  const prev = g.window;
  const store = memoryStorage();
  g.window = { localStorage: store };
  try {
    const state = createInitialPlayerState();
    savePlayerState({ ...state, audio: { masterMuted: false, musicEnabled: false, sfxEnabled: true } });
    assert.ok(store.data.has(STORAGE_KEY));
    const loaded = loadPlayerState();
    assert.equal(loaded.audio.musicEnabled, false);
    assert.equal(loaded.audio.sfxEnabled, true);
    // an old save without audio still gets complete defaults
    store.setItem(STORAGE_KEY, JSON.stringify({ coins: 5 }));
    const old = loadPlayerState();
    assert.deepEqual(old.audio, state.audio);
    assert.equal(old.coins, 5);
  } finally {
    g.window = prev;
  }
});
