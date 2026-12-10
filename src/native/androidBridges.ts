/**
 * Android (Capacitor) native bridge wiring for «زاویه پنهان».
 *
 * Attaches the native Tapsell ads, Myket billing and segment notifications to the
 * global hooks the game already looks for:
 *   - window.ZaviehAdBridge       -> src/services/adManager.ts
 *   - window.ZaviehMyketBilling   -> src/services/myketBilling.ts
 *   - 'zavieh:segment-updated'    -> src/logic/contentUpdateEngine.ts
 *
 * Pure infrastructure: no UI, styling, animation or gameplay logic lives here.
 * In the browser (web preview) this module does nothing.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AdPlacementKey, ExternalAdBridge, NativeAdResult } from '../services/adManager';
import type {
  ExternalMyketBillingBridge,
  MyketProductKey,
  NativeMyketBillingResult,
  NativePendingPurchase,
} from '../services/myketBilling';
import type { PlayerSegmentSnapshot } from '../types/game';

interface ZaviehNativePlugin {
  getConfig(): Promise<{
    adsConfigured: boolean;
    interstitialConfigured: boolean;
    billingConfigured: boolean;
    versionName: string;
  }>;
  showRewarded(opts: { placement: string }): Promise<NativeAdResult>;
  showInterstitial(opts: { placement: string }): Promise<NativeAdResult>;
  purchase(opts: { sku: string }): Promise<NativeMyketBillingResult>;
  /** 1.3.3: receipts persisted natively before consume, not yet adopted by the web layer */
  getPendingPurchases(): Promise<{ purchases: NativePendingPurchase[] }>;
  ackPurchase(opts: { token: string }): Promise<void>;
  updateSegment(opts: {
    segment: string;
    activeCaseTitle: string;
    contentVersion: number;
  }): Promise<void>;
  requestNotificationPermission(): Promise<{ requested: boolean }>;
  setNotificationsEnabled(opts: { enabled: boolean }): Promise<void>;
  getDeviceId(): Promise<{ deviceId: string }>;
  getIntegrity(): Promise<NativeIntegrity>;
  openStore(opts: { deepLink: string; webUrl: string }): Promise<{ opened: 'myket' | 'web' | 'none' }>;
}

export interface NativeIntegrity {
  cert?: string;
  root?: boolean;
  emulator?: boolean;
  debugger?: boolean;
  frida?: boolean;
  hook_framework?: boolean;
  installer?: string;
}

const ZaviehNative = registerPlugin<ZaviehNativePlugin>('ZaviehNative');

const SEGMENT_STORAGE_KEY = 'zavieh_penhan_player_segment_v1';
const NOTIF_ASKED_KEY = 'zavieh_penhan_notif_permission_asked_v1';
const SETTINGS_KEY = 'zavieh_penhan_settings_v1'; // src/logic/settings.ts

function notificationsWantedByPlayer(): boolean {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return true;
    return (JSON.parse(raw) as { phoneNotifications?: unknown }).phoneNotifications !== false;
  } catch {
    return true;
  }
}

function forwardSegment(snapshot: PlayerSegmentSnapshot | null | undefined): void {
  if (!snapshot || !snapshot.segment) return;
  ZaviehNative.updateSegment({
    segment: snapshot.segment,
    activeCaseTitle: snapshot.activeCaseTitle ?? '',
    contentVersion: typeof snapshot.contentVersion === 'number' ? snapshot.contentVersion : 1,
  }).catch(() => undefined);
}

export async function initAndroidNativeBridges(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

  const win = window as unknown as {
    ZaviehAdBridge?: ExternalAdBridge;
    ZaviehMyketBilling?: ExternalMyketBillingBridge;
  };

  // Billing bridge is ALWAYS attached on Android so the browser-only simulated
  // purchase path can never grant coins in the real app.
  win.ZaviehMyketBilling = {
    purchaseProduct: async (productKey: MyketProductKey) => {
      try {
        return await ZaviehNative.purchase({ sku: productKey });
      } catch {
        return { purchased: false, verified: false, reason: 'failed' };
      }
    },
    pendingPurchases: async () => {
      try {
        const r = await ZaviehNative.getPendingPurchases();
        return Array.isArray(r?.purchases) ? r.purchases : [];
      } catch {
        return [];
      }
    },
    ackPurchase: async (token: string) => {
      try {
        await ZaviehNative.ackPurchase({ token });
      } catch {
        // kept natively; adopted again next time (idempotent by token)
      }
    },
  };

  let config = { adsConfigured: false, interstitialConfigured: false, billingConfigured: false };
  try {
    config = await ZaviehNative.getConfig();
  } catch {
    // keep defaults
  }

  // Ad bridge is attached only when Tapsell keys are present in the build;
  // until then the game keeps its existing preview behaviour.
  if (config.adsConfigured) {
    win.ZaviehAdBridge = {
      showRewardedAd: async (placementKey: AdPlacementKey) => {
        try {
          return await ZaviehNative.showRewarded({ placement: placementKey });
        } catch {
          return { completed: false, reason: 'load_failed' };
        }
      },
      showInterstitialAd: config.interstitialConfigured
        ? async (placementKey: AdPlacementKey) => {
            const res = await ZaviehNative.showInterstitial({ placement: placementKey });
            if (!res.completed) throw new Error('interstitial unavailable');
            return res;
          }
        : undefined,
    };
  }

  // Player segment -> native notification scheduler
  try {
    const raw = window.localStorage.getItem(SEGMENT_STORAGE_KEY);
    if (raw) forwardSegment(JSON.parse(raw) as PlayerSegmentSnapshot);
  } catch {
    // ignore
  }
  window.addEventListener('zavieh:segment-updated', (ev) => {
    forwardSegment((ev as CustomEvent<PlayerSegmentSnapshot>).detail);
  });

  // Mirror the Settings choice to the native scheduler
  ZaviehNative.setNotificationsEnabled({ enabled: notificationsWantedByPlayer() }).catch(() => undefined);

  // Ask for Android 13+ notification permission once, a little after launch
  try {
    if (!window.localStorage.getItem(NOTIF_ASKED_KEY) && notificationsWantedByPlayer()) {
      window.setTimeout(() => {
        ZaviehNative.requestNotificationPermission()
          .then(() => window.localStorage.setItem(NOTIF_ASKED_KEY, '1'))
          .catch(() => undefined);
      }, 8000);
    }
  } catch {
    // ignore
  }
}

/** Returns a hashed per-device id on Android, or '' elsewhere. */
export async function getNativeDeviceId(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return '';
  try {
    const res = await ZaviehNative.getDeviceId();
    return res?.deviceId || '';
  } catch {
    return '';
  }
}

/** Anti-tamper signals from the native shell (null on the web / older shells). Flag only. */
export async function getNativeIntegrity(): Promise<NativeIntegrity | null> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return null;
  try {
    return (await ZaviehNative.getIntegrity()) ?? null;
  } catch {
    return null;
  }
}

/** Settings screen: turn the Android segment notifications on/off (no-op on the web). */
export async function setNativeNotificationsEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  try {
    await ZaviehNative.setNotificationsEnabled({ enabled });
    if (enabled) {
      await ZaviehNative.requestNotificationPermission();
      window.localStorage.setItem(NOTIF_ASKED_KEY, '1');
    }
  } catch {
    // older native shell without the method: ignore
  }
}

/** Native app version (versionName) on Android, '' elsewhere. */
export async function getNativeAppVersion(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return '';
  try {
    const cfg = await ZaviehNative.getConfig();
    return cfg?.versionName || '';
  } catch {
    return '';
  }
}

/** Native versionCode (0 on the web / older shells). */
export async function getNativeVersionCode(): Promise<number> {
  if (!Capacitor.isNativePlatform()) return 0;
  try {
    const cfg = (await ZaviehNative.getConfig()) as { versionCode?: number };
    return Number(cfg?.versionCode) || 0;
  } catch {
    return 0;
  }
}

/**
 * Force-update button: opens Myket on the game's page (myket:// intent, then the https page).
 * Web / older shells: falls back to opening the https URL.
 */
export async function openStorePage(deepLink: string, webUrl: string): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      const res = await ZaviehNative.openStore({ deepLink, webUrl });
      if (res?.opened && res.opened !== 'none') return;
    } catch {
      // older native shell without openStore: fall through
    }
    try {
      // Capacitor hands non-app URLs to Android as an ACTION_VIEW intent (Myket / browser).
      window.location.href = webUrl;
      return;
    } catch {
      // ignore
    }
  }
  try {
    window.open(webUrl, '_blank', 'noopener');
  } catch {
    // ignore
  }
}
