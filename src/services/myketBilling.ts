import { markPaidPlayer } from './adManager';
/**
 * Centralized Myket In-App Billing Bridge for «زاویه پنهان: با هوش مصنوعی»
 *
 * All 4 real-money Toman coin bundles route through this single module so the
 * Android Myket release build only needs to attach a native JS bridge once
 * (window.ZaviehMyketBilling or window.MyketBillingBridge) without editing any UI.
 */

export type MyketProductKey =
  | 'coins_500'
  | 'coins_1500'
  | 'coins_4000'
  | 'coins_10000';

export interface MyketCoinBundle {
  productKey: MyketProductKey;
  title: string;
  coins: number;
  coinsLabelFa: string;
  priceToman: number;
  priceLabelFa: string;
  badge?: string;
  tier: 'pouch' | 'chest' | 'vault' | 'treasury';
}

export const MYKET_COIN_BUNDLES: readonly MyketCoinBundle[] = [
  {
    productKey: 'coins_500',
    title: 'کیسه سکه',
    coins: 500,
    coinsLabelFa: '+۵۰۰ سکه',
    priceToman: 19000,
    priceLabelFa: '۱۹,۰۰۰ تومان',
    tier: 'pouch',
  },
  {
    productKey: 'coins_1500',
    title: 'صندوقچه کارآگاه',
    coins: 1500,
    coinsLabelFa: '+۱,۵۰۰ سکه',
    priceToman: 49000,
    priceLabelFa: '۴۹,۰۰۰ تومان',
    badge: 'محبوب',
    tier: 'chest',
  },
  {
    productKey: 'coins_4000',
    title: 'خزانه بازرس',
    coins: 4000,
    coinsLabelFa: '+۴,۰۰۰ سکه',
    priceToman: 119000,
    priceLabelFa: '۱۱۹,۰۰۰ تومان',
    badge: 'پرفروش',
    tier: 'vault',
  },
  {
    productKey: 'coins_10000',
    title: 'گنجینه استاد معما',
    coins: 10000,
    coinsLabelFa: '+۱۰,۰۰۰ سکه',
    priceToman: 249000,
    priceLabelFa: '۲۴۹,۰۰۰ تومان',
    badge: 'ارزشمند',
    tier: 'treasury',
  },
] as const;

export const MYKET_BROWSER_UNAVAILABLE_TOAST_FA =
  'خرید مستقیم سکه در نسخه اندروید مایکت فعال است';

/** hardening/iap: the billing answer had no valid signed receipt — nothing is added. */
export const MYKET_RECEIPT_INVALID_TOAST_FA =
  'این خرید تأیید نشد و سکه‌ای اضافه نشد. اگر مبلغی از حسابت کم شده، پشتیبانی مایکت پیگیری‌اش می‌کند.';

/** hardening/iap: paid, but the server could not be reached yet — coins arrive after confirmation. */
export const MYKET_RECEIPT_DEFERRED_TOAST_FA =
  'پرداختت ثبت شد؛ سکه‌ها بعد از تأیید خرید (به‌محض وصل شدن اینترنت) خودکار اضافه می‌شوند.';

export const MYKET_PAYMENT_FAILED_TOAST_FA =
  'پرداخت تکمیل نشد یا توسط کاربر لغو گردید؛ هیچ مبلغی کسر نشده است.';

export interface NativeMyketBillingResult {
  purchased: boolean;
  verified: boolean;
  purchaseToken?: string;
  orderId?: string;
  reason?: 'verified' | 'cancelled' | 'failed' | 'offline';
  /** v1.3.0 native shell: signed Myket receipt (verified again on the server) */
  originalJson?: string;
  signature?: string;
}

export interface MyketReceipt {
  sku: MyketProductKey;
  originalJson: string;
  signature: string;
  token: string;
}

/** 1.3.3: a paid receipt the native shell persisted before consuming it (survives kill / crash / offline). */
export interface NativePendingPurchase {
  token: string;
  sku: string;
  orderId?: string;
  originalJson: string;
  signature: string;
  at?: number;
}

export interface ExternalMyketBillingBridge {
  purchaseProduct: (productKey: MyketProductKey) => Promise<NativeMyketBillingResult>;
  /** 1.3.3 (optional): receipts persisted natively that the web layer has not adopted yet */
  pendingPurchases?: () => Promise<NativePendingPurchase[]>;
  /** 1.3.3 (optional): the web layer has the receipt in its own queue — drop the native copy */
  ackPurchase?: (token: string) => Promise<void>;
}

export type MyketPurchaseOutcome =
  | {
      status: 'verified';
      bundle: MyketCoinBundle;
      mode: 'native' | 'simulated';
      orderId?: string;
      receipt?: MyketReceipt;
    }
  | {
      status: 'unavailable_in_browser';
      message: string;
    }
  | {
      status: 'failed';
      message: string;
    };

export function getMyketCoinBundleByKey(
  productKey: MyketProductKey
): MyketCoinBundle | undefined {
  return MYKET_COIN_BUNDLES.find((b) => b.productKey === productKey);
}

export function getAttachedNativeMyketBridge(): ExternalMyketBillingBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    ZaviehMyketBilling?: ExternalMyketBillingBridge;
    MyketBillingBridge?: ExternalMyketBillingBridge;
    AndroidMyketBilling?: ExternalMyketBillingBridge;
  };
  const bridge =
    win.ZaviehMyketBilling ?? win.MyketBillingBridge ?? win.AndroidMyketBilling ?? null;
  if (bridge && typeof bridge.purchaseProduct === 'function') {
    return bridge;
  }
  return null;
}

export function getMyketBillingStatusLabelFa(simulateSuccess: boolean): string {
  if (getAttachedNativeMyketBridge()) {
    return 'وضعیت پرداخت مایکت: متصل به درگاه اندروید';
  }
  return simulateSuccess
    ? 'وضعیت پرداخت مایکت: شبیه‌سازی پرداخت موفق فعال'
    : 'وضعیت پرداخت مایکت: آماده اتصال در نسخه اندروید';
}

/**
 * Strict Myket Verification Flow:
 * 1. If a native Myket bridge is attached -> launches real payment and grants
 *    coins ONLY when `purchased === true && verified === true`.
 * 2. If no native bridge is attached & Creator Panel `simulateSuccess` is ON ->
 *    simulates verified gateway confirmation cleanly for testing celebration flow.
 * 3. Otherwise (normal browser preview) -> returns `unavailable_in_browser`
 *    with the clean Persian notice toast instead of faking a checkout.
 */
export async function initiateMyketBundlePurchase(
  productKey: MyketProductKey,
  options: {
    simulateSuccess?: boolean;
    nativeBridgeOverride?: ExternalMyketBillingBridge | null;
    simulatedDelayMs?: number;
  } = {}
): Promise<MyketPurchaseOutcome> {
  const bundle = getMyketCoinBundleByKey(productKey);
  if (!bundle) {
    return { status: 'failed', message: 'بسته سکه انتخاب‌شده معتبر نیست.' };
  }

  const nativeBridge =
    options.nativeBridgeOverride !== undefined
      ? options.nativeBridgeOverride
      : getAttachedNativeMyketBridge();

  if (nativeBridge) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        status: 'failed',
        message: 'اتصال اینترنت برقرار نیست؛ برای خرید از مایکت آنلاین شو.',
      };
    }

    try {
      const res = await nativeBridge.purchaseProduct(productKey);
      if (res && res.purchased === true && res.verified === true) {
        markPaidPlayer(); // paying players never see interstitials
        const receipt: MyketReceipt | undefined =
          typeof res.originalJson === 'string' && res.originalJson &&
          typeof res.signature === 'string' && res.signature &&
          typeof res.purchaseToken === 'string' && res.purchaseToken
            ? { sku: productKey, originalJson: res.originalJson, signature: res.signature, token: res.purchaseToken }
            : undefined;
        return {
          status: 'verified',
          bundle,
          mode: 'native',
          orderId: res.orderId,
          receipt,
        };
      }
      return {
        status: 'failed',
        message: MYKET_PAYMENT_FAILED_TOAST_FA,
      };
    } catch {
      return {
        status: 'failed',
        message: MYKET_PAYMENT_FAILED_TOAST_FA,
      };
    }
  }

  if (options.simulateSuccess) {
    const delay = options.simulatedDelayMs ?? 650;
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
    return {
      status: 'verified',
      bundle,
      mode: 'simulated',
      orderId: `SIM-${productKey}-${Date.now()}`,
    };
  }

  return {
    status: 'unavailable_in_browser',
    message: MYKET_BROWSER_UNAVAILABLE_TOAST_FA,
  };
}
