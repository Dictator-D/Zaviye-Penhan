package ir.zaviyepenhan.game;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import ir.myket.billingclient.IabHelper;
import ir.myket.billingclient.util.IabResult;
import ir.myket.billingclient.util.Purchase;
import ir.tapsell.mediation.Tapsell;
import ir.tapsell.mediation.ad.AdStateListener;
import ir.tapsell.mediation.ad.request.RequestResultListener;
import ir.tapsell.mediation.ad.show.AdShowCompletionState;

/**
 * Native bridge for «زاویه پنهان»:
 *  - Tapsell rewarded + interstitial ads (no banners)
 *  - Myket In-App Billing for the 4 coin bundles (consumables)
 *  - Player-segment based notifications (WorkManager, no Google services required)
 *
 * The web layer (src/native/androidBridges.ts) exposes these as
 * window.ZaviehAdBridge and window.ZaviehMyketBilling, which the existing
 * adManager.ts / myketBilling.ts already look for — no UI changes needed.
 */
@CapacitorPlugin(name = "ZaviehNative")
public class ZaviehNativePlugin extends Plugin {

    private static final String TAG = "ZaviehNative";
    private static final List<String> COIN_SKUS =
            Arrays.asList("coins_500", "coins_1500", "coins_4000", "coins_10000");
    private static final int RESPONSE_ITEM_ALREADY_OWNED = 7;

    // ---- Ads ----
    private boolean tapsellReady = false;
    private String cachedRewardedAdId = null;
    private String cachedInterstitialAdId = null;

    // ---- Billing ----
    private IabHelper iabHelper = null;
    private boolean billingReady = false;
    private boolean billingSetupFinished = false;

    @Override
    public void load() {
        initTapsell();
        initBilling();
        ZaviehNotificationWorker.schedule(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        try {
            if (iabHelper != null) iabHelper.dispose();
        } catch (Exception ignored) {
        }
        iabHelper = null;
        super.handleOnDestroy();
    }

    private static boolean has(String v) {
        return v != null && !v.trim().isEmpty();
    }

    // =====================================================================
    // Config
    // =====================================================================
    @PluginMethod
    public void getConfig(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("adsConfigured", has(BuildConfig.TAPSELL_APP_KEY) && has(BuildConfig.TAPSELL_REWARDED_ZONE_ID));
        ret.put("interstitialConfigured", has(BuildConfig.TAPSELL_APP_KEY) && has(BuildConfig.TAPSELL_INTERSTITIAL_ZONE_ID));
        ret.put("billingConfigured", has(BuildConfig.MYKET_RSA_PUBLIC_KEY));
        ret.put("versionName", BuildConfig.VERSION_NAME);
        ret.put("versionCode", BuildConfig.VERSION_CODE);
        call.resolve(ret);
    }

    /** Anti-tamper signals (flag only, sent to zp_report_integrity by src/services/integrity.ts). Runs off the UI thread. */
    @PluginMethod
    public void getIntegrity(final PluginCall call) {
        new Thread(() -> {
            JSObject ret = new JSObject();
            try {
                boolean[] h = IntegrityCheck.hooks();
                ret.put("cert", IntegrityCheck.signingCertSha256(getContext()));
                ret.put("root", IntegrityCheck.root(getContext()));
                ret.put("emulator", IntegrityCheck.emulator());
                ret.put("debugger", IntegrityCheck.debugger(getContext()));
                ret.put("frida", h[0]);
                ret.put("hook_framework", h[1]);
                ret.put("installer", installerPackage());
            } catch (Throwable t) {
                ret.put("error", true);
            }
            call.resolve(ret);
        }, "zp-integrity").start();
    }

    private String installerPackage() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                return String.valueOf(getContext().getPackageManager()
                        .getInstallSourceInfo(getContext().getPackageName()).getInstallingPackageName());
            }
            @SuppressWarnings("deprecation")
            String i = getContext().getPackageManager().getInstallerPackageName(getContext().getPackageName());
            return String.valueOf(i);
        } catch (Throwable t) {
            return "";
        }
    }

    /** Stable, privacy-safe per-device id (SHA-256 of ANDROID_ID) used only for referral abuse checks. */
    @PluginMethod
    public void getDeviceId(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            String raw = android.provider.Settings.Secure.getString(
                getContext().getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
            if (raw == null) raw = "";
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(("zaviye:" + raw).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            ret.put("deviceId", raw.isEmpty() ? "" : sb.toString());
        } catch (Exception e) {
            ret.put("deviceId", "");
        }
        call.resolve(ret);
    }

    // =====================================================================
    // Tapsell ads
    // =====================================================================
    private void initTapsell() {
        if (!has(BuildConfig.TAPSELL_APP_KEY)) return;
        try {
            Tapsell.initialize(getContext().getApplicationContext());
            tapsellReady = true;
            preloadRewarded();
            preloadInterstitial();
        } catch (Throwable t) {
            Log.w(TAG, "Tapsell init failed", t);
            tapsellReady = false;
        }
    }

    private void preloadRewarded() {
        if (!tapsellReady || !has(BuildConfig.TAPSELL_REWARDED_ZONE_ID)) return;
        try {
            Tapsell.requestRewardedAd(BuildConfig.TAPSELL_REWARDED_ZONE_ID, new RequestResultListener() {
                @Override
                public void onSuccess(@NonNull String adId) {
                    cachedRewardedAdId = adId;
                }

                @Override
                public void onFailure(@NonNull String message) {
                    cachedRewardedAdId = null;
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "rewarded preload failed", t);
        }
    }

    private void preloadInterstitial() {
        if (!tapsellReady || !has(BuildConfig.TAPSELL_INTERSTITIAL_ZONE_ID)) return;
        try {
            Tapsell.requestInterstitialAd(BuildConfig.TAPSELL_INTERSTITIAL_ZONE_ID, new RequestResultListener() {
                @Override
                public void onSuccess(@NonNull String adId) {
                    cachedInterstitialAdId = adId;
                }

                @Override
                public void onFailure(@NonNull String message) {
                    cachedInterstitialAdId = null;
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "interstitial preload failed", t);
        }
    }

    private void resolveAd(PluginCall call, boolean completed, String reason) {
        JSObject ret = new JSObject();
        ret.put("completed", completed);
        ret.put("reason", reason);
        call.resolve(ret);
    }

    @PluginMethod
    public void showRewarded(final PluginCall call) {
        if (!tapsellReady || !has(BuildConfig.TAPSELL_REWARDED_ZONE_ID)) {
            resolveAd(call, false, "load_failed");
            return;
        }
        if (cachedRewardedAdId != null) {
            String id = cachedRewardedAdId;
            cachedRewardedAdId = null;
            displayRewarded(call, id);
            return;
        }
        try {
            Tapsell.requestRewardedAd(BuildConfig.TAPSELL_REWARDED_ZONE_ID, new RequestResultListener() {
                @Override
                public void onSuccess(@NonNull String adId) {
                    displayRewarded(call, adId);
                }

                @Override
                public void onFailure(@NonNull String message) {
                    resolveAd(call, false, "load_failed");
                }
            });
        } catch (Throwable t) {
            resolveAd(call, false, "load_failed");
        }
    }

    private void displayRewarded(final PluginCall call, final String adId) {
        getActivity().runOnUiThread(() -> {
            final boolean[] rewarded = {false};
            final boolean[] done = {false};
            try {
                Tapsell.showRewardedAd(adId, getActivity(), new AdStateListener.Rewarded() {
                    @Override
                    public void onAdImpression() {
                    }

                    @Override
                    public void onAdClicked() {
                    }

                    @Override
                    public void onRewarded() {
                        rewarded[0] = true;
                    }

                    @Override
                    public void onAdClosed(@NonNull AdShowCompletionState state) {
                        if (done[0]) return;
                        done[0] = true;
                        boolean ok = rewarded[0] || state == AdShowCompletionState.COMPLETED;
                        resolveAd(call, ok, ok ? "completed" : "dismissed_early");
                        preloadRewarded();
                    }

                    @Override
                    public void onAdFailed(@NonNull String message) {
                        if (done[0]) return;
                        done[0] = true;
                        resolveAd(call, false, "load_failed");
                        preloadRewarded();
                    }
                });
            } catch (Throwable t) {
                if (!done[0]) {
                    done[0] = true;
                    resolveAd(call, false, "load_failed");
                }
            }
        });
    }

    @PluginMethod
    public void showInterstitial(final PluginCall call) {
        if (!tapsellReady || !has(BuildConfig.TAPSELL_INTERSTITIAL_ZONE_ID) || cachedInterstitialAdId == null) {
            // Never block gameplay waiting for an interstitial; just warm the cache for next time.
            preloadInterstitial();
            resolveAd(call, false, "load_failed");
            return;
        }
        final String adId = cachedInterstitialAdId;
        cachedInterstitialAdId = null;
        getActivity().runOnUiThread(() -> {
            final boolean[] done = {false};
            try {
                Tapsell.showInterstitialAd(adId, getActivity(), new AdStateListener.Interstitial() {
                    @Override
                    public void onAdImpression() {
                    }

                    @Override
                    public void onAdClicked() {
                    }

                    @Override
                    public void onAdClosed(@NonNull AdShowCompletionState state) {
                        if (done[0]) return;
                        done[0] = true;
                        resolveAd(call, true, "completed");
                        preloadInterstitial();
                    }

                    @Override
                    public void onAdFailed(@NonNull String message) {
                        if (done[0]) return;
                        done[0] = true;
                        resolveAd(call, false, "load_failed");
                        preloadInterstitial();
                    }
                });
            } catch (Throwable t) {
                if (!done[0]) {
                    done[0] = true;
                    resolveAd(call, false, "load_failed");
                }
            }
        });
    }

    // =====================================================================
    // Myket In-App Billing
    // =====================================================================
    private void initBilling() {
        if (!has(BuildConfig.MYKET_RSA_PUBLIC_KEY)) {
            billingSetupFinished = true;
            return;
        }
        try {
            iabHelper = new IabHelper(getContext(), BuildConfig.MYKET_RSA_PUBLIC_KEY);
            iabHelper.enableDebugLogging(BuildConfig.DEBUG, "MyketBilling");
            iabHelper.startSetup(result -> {
                billingSetupFinished = true;
                billingReady = result != null && result.isSuccess();
                if (!billingReady) Log.w(TAG, "Myket setup failed: " + (result != null ? result.getMessage() : "null"));
                else recoverOwnedInBackground();
            });
        } catch (Throwable t) {
            Log.w(TAG, "Myket init failed", t);
            billingSetupFinished = true;
            billingReady = false;
        }
    }

    private void resolvePurchase(PluginCall call, boolean ok, String reason, Purchase p) {
        JSObject ret = new JSObject();
        ret.put("purchased", ok);
        ret.put("verified", ok);
        ret.put("reason", reason);
        if (p != null) {
            ret.put("orderId", p.getOrderId());
            ret.put("purchaseToken", p.getToken());
            // v1.3.0: signed receipt for server-side verification (RSA signature + unique token)
            ret.put("originalJson", p.getOriginalJson());
            ret.put("signature", p.getSignature());
            ret.put("sku", p.getSku());
        }
        call.resolve(ret);
    }

    // ---- 1.3.3: paid receipts survive a kill / crash between consume and the game crediting them ----
    // Every receipt is written to SharedPreferences BEFORE it is consumed. The web layer adopts it into
    // its own queue (getPendingPurchases) and only then removes it here (ackPurchase). Crediting is
    // idempotent per purchase token on the JS side, so a receipt delivered twice is paid once.
    private static final String IAP_PREFS = "zp_iap_pending_v1";
    private static final Object IAP_LOCK = new Object();

    private android.content.SharedPreferences iapPrefs() {
        return getContext().getSharedPreferences(IAP_PREFS, android.content.Context.MODE_PRIVATE);
    }

    private void persistPending(Purchase p) {
        if (p == null || !has(p.getToken())) return;
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("token", p.getToken());
            o.put("sku", p.getSku());
            o.put("orderId", p.getOrderId() == null ? "" : p.getOrderId());
            o.put("originalJson", p.getOriginalJson());
            o.put("signature", p.getSignature());
            o.put("at", System.currentTimeMillis());
            synchronized (IAP_LOCK) {
                iapPrefs().edit().putString(p.getToken(), o.toString()).commit(); // synchronous on purpose
            }
        } catch (Throwable t) {
            Log.w(TAG, "persistPending failed", t);
        }
    }

    private void dropPending(String token) {
        if (!has(token)) return;
        synchronized (IAP_LOCK) {
            iapPrefs().edit().remove(token).commit();
        }
    }

    @PluginMethod
    public void getPendingPurchases(PluginCall call) {
        com.getcapacitor.JSArray arr = new com.getcapacitor.JSArray();
        try {
            synchronized (IAP_LOCK) {
                for (Object v : iapPrefs().getAll().values()) {
                    if (!(v instanceof String)) continue;
                    try {
                        arr.put(new org.json.JSONObject((String) v));
                    } catch (Throwable ignored) {
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "getPendingPurchases failed", t);
        }
        JSObject ret = new JSObject();
        ret.put("purchases", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void ackPurchase(PluginCall call) {
        dropPending(call.getString("token", ""));
        call.resolve();
    }

    /** Persist, then consume, then report success. If consume fails the purchase stays owned on Myket (recovered later). */
    private void consumeAndResolve(final PluginCall call, final Purchase purchase) {
        persistPending(purchase);
        try {
            iabHelper.consumeAsync(purchase, (consumed, result) -> {
                if (result != null && result.isSuccess()) {
                    resolvePurchase(call, true, "verified", purchase);
                } else {
                    dropPending(purchase.getToken()); // not consumed: still owned, recovered via ALREADY_OWNED / startup
                    resolvePurchase(call, false, "failed", null);
                }
            });
        } catch (Throwable t) {
            dropPending(purchase.getToken());
            resolvePurchase(call, false, "failed", null);
        }
    }

    /** At startup: any paid coin pack that was never consumed (app killed mid-flow) is persisted + consumed. */
    private void recoverOwnedInBackground() {
        try {
            iabHelper.queryInventoryAsync(false, COIN_SKUS, (result, inventory) -> {
                if (result == null || result.isFailure() || inventory == null) return;
                for (String sku : COIN_SKUS) {
                    final Purchase owned = inventory.getPurchase(sku);
                    if (owned == null || !has(owned.getToken())) continue;
                    persistPending(owned);
                    try {
                        iabHelper.consumeAsync(owned, (c, r) -> {
                            if (r == null || !r.isSuccess()) dropPending(owned.getToken());
                        });
                    } catch (Throwable t) {
                        dropPending(owned.getToken());
                    }
                    return; // IabHelper runs one async operation at a time; the rest on the next launch
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "recoverOwnedInBackground failed", t);
        }
    }

    /** Recover a paid-but-unconsumed purchase of the same SKU (e.g. app was killed after payment). */
    private void recoverOwned(final PluginCall call, final String sku) {
        try {
            iabHelper.queryInventoryAsync(false, COIN_SKUS, (result, inventory) -> {
                if (result == null || result.isFailure() || inventory == null) {
                    resolvePurchase(call, false, "failed", null);
                    return;
                }
                Purchase owned = inventory.getPurchase(sku);
                if (owned == null) {
                    resolvePurchase(call, false, "failed", null);
                    return;
                }
                consumeAndResolve(call, owned);
            });
        } catch (Throwable t) {
            resolvePurchase(call, false, "failed", null);
        }
    }

    @PluginMethod
    public void purchase(final PluginCall call) {
        final String sku = call.getString("sku", "");
        if (!COIN_SKUS.contains(sku)) {
            resolvePurchase(call, false, "failed", null);
            return;
        }
        if (iabHelper == null || !billingSetupFinished || !billingReady) {
            resolvePurchase(call, false, "failed", null);
            return;
        }
        final String payload = UUID.randomUUID().toString();
        getActivity().runOnUiThread(() -> {
            try {
                iabHelper.launchPurchaseFlow(getActivity(), sku, (IabResult result, Purchase purchase) -> {
                    if (result != null && result.getResponse() == RESPONSE_ITEM_ALREADY_OWNED) {
                        recoverOwned(call, sku);
                        return;
                    }
                    if (result == null || result.isFailure() || purchase == null) {
                        resolvePurchase(call, false, "cancelled", null);
                        return;
                    }
                    if (!sku.equals(purchase.getSku()) || !payload.equals(purchase.getDeveloperPayload())) {
                        resolvePurchase(call, false, "failed", null);
                        return;
                    }
                    consumeAndResolve(call, purchase);
                }, payload);
            } catch (Throwable t) {
                Log.w(TAG, "launchPurchaseFlow failed", t);
                resolvePurchase(call, false, "failed", null);
            }
        });
    }

    // =====================================================================
    // Player segment -> targeted notifications
    // =====================================================================
    @PluginMethod
    public void updateSegment(PluginCall call) {
        String segment = call.getString("segment", "active_midway");
        String title = call.getString("activeCaseTitle", "");
        Integer version = call.getInt("contentVersion", 1);
        ZaviehNotificationWorker.saveSegment(getContext(), segment, title, version == null ? 1 : version);
        call.resolve();
    }

    /** Settings screen: lets the player switch the segment notifications off/on. */
    @PluginMethod
    public void setNotificationsEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", true);
        ZaviehNotificationWorker.setEnabled(getContext(), enabled == null || enabled);
        call.resolve();
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            try {
                getActivity().requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7311);
            } catch (Exception ignored) {
            }
            ret.put("requested", true);
        } else {
            ret.put("requested", false);
        }
        call.resolve(ret);
    }
    // =====================================================================
    // Store (force-update modal): Myket app first, then the web page
    // =====================================================================
    @PluginMethod
    public void openStore(PluginCall call) {
        String deepLink = call.getString("deepLink", "myket://details?id=" + getContext().getPackageName());
        String webUrl = call.getString("webUrl", "https://myket.ir/app/" + getContext().getPackageName());
        JSObject ret = new JSObject();
        if (startView(deepLink, "ir.mservices.market") || startView(deepLink, null)) {
            ret.put("opened", "myket");
        } else if (startView(webUrl, null)) {
            ret.put("opened", "web");
        } else {
            ret.put("opened", "none");
        }
        call.resolve(ret);
    }

    private boolean startView(String url, String targetPackage) {
        if (!has(url)) return false;
        try {
            android.content.Intent intent = new android.content.Intent(
                    android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url));
            intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            if (targetPackage != null) intent.setPackage(targetPackage);
            getActivity().startActivity(intent);
            return true;
        } catch (android.content.ActivityNotFoundException e) {
            return false;
        } catch (Exception e) {
            Log.w(TAG, "openStore failed for " + url, e);
            return false;
        }
    }
}
