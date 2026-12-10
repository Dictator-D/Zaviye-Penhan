package ir.zaviyepenhan.game;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Debug;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.MessageDigest;

/**
 * Anti-tamper signals for the server (docs/security-anti-tamper.md, zp_report_integrity). FLAG ONLY:
 * nothing here changes gameplay or UI; the server compares the signing certificate with the release
 * certificate and scores the flags. Every check is best effort and never throws.
 */
final class IntegrityCheck {
    private IntegrityCheck() {}

    /** SHA-256 (hex) of the APK signing certificate; a re-signed (modded) APK reports a different value. */
    static String signingCertSha256(Context ctx) {
        try {
            PackageManager pm = ctx.getPackageManager();
            Signature[] sigs;
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo pi = pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                if (pi.signingInfo == null) return "";
                sigs = pi.signingInfo.hasMultipleSigners() ? pi.signingInfo.getApkContentsSigners()
                                                           : pi.signingInfo.getSigningCertificateHistory();
            } else {
                @SuppressWarnings("deprecation")
                PackageInfo pi = pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNATURES);
                sigs = pi.signatures;
            }
            if (sigs == null || sigs.length == 0) return "";
            // newest certificate of the lineage
            byte[] d = MessageDigest.getInstance("SHA-256").digest(sigs[sigs.length - 1].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Throwable t) {
            return "";
        }
    }

    static boolean debugger(Context ctx) {
        try {
            boolean debuggable = (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            return Debug.isDebuggerConnected() || Debug.waitingForDebugger() || debuggable;
        } catch (Throwable t) {
            return false;
        }
    }

    static boolean root(Context ctx) {
        try {
            String tags = Build.TAGS;
            if (tags != null && tags.contains("test-keys")) return true;
            String[] paths = {"/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/su", "/vendor/bin/su",
                    "/su/bin/su", "/data/local/xbin/su", "/data/local/bin/su", "/system/app/Superuser.apk",
                    "/data/adb/magisk", "/sbin/.magisk", "/cache/.disable_magisk"};
            for (String p : paths) if (new File(p).exists()) return true;
            String[] pkgs = {"com.topjohnwu.magisk", "eu.chainfire.supersu", "com.koushikdutta.superuser",
                    "com.noshufou.android.su", "me.weishu.kernelsu", "com.chelpus.lackypatch",
                    "com.dimonvideo.luckypatcher", "com.android.vending.billing.InAppBillingService.LACK",
                    "ru.aaaaaaac.installer"};
            PackageManager pm = ctx.getPackageManager();
            for (String p : pkgs) {
                try { pm.getPackageInfo(p, 0); return true; } catch (Throwable ignored) { }
            }
        } catch (Throwable ignored) { }
        return false;
    }

    static boolean emulator() {
        try {
            String f = Build.FINGERPRINT == null ? "" : Build.FINGERPRINT;
            String m = Build.MODEL == null ? "" : Build.MODEL;
            String h = Build.HARDWARE == null ? "" : Build.HARDWARE;
            String p = Build.PRODUCT == null ? "" : Build.PRODUCT;
            String man = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
            return f.startsWith("generic") || f.contains("emulator") || f.contains("vbox")
                    || m.contains("Emulator") || m.contains("Android SDK built for")
                    || h.contains("goldfish") || h.contains("ranchu") || h.contains("vbox86")
                    || p.contains("sdk_gphone") || p.contains("vbox86p") || p.startsWith("sdk")
                    || man.contains("Genymotion") || new File("/dev/qemu_pipe").exists();
        } catch (Throwable t) {
            return false;
        }
    }

    /** Frida / Xposed / LSPosed / Substrate in our own process, or a frida-server on its default port. */
    static boolean[] hooks() {
        boolean frida = false, hook = false;
        try (BufferedReader r = new BufferedReader(new FileReader("/proc/self/maps"))) {
            String line; int n = 0;
            while ((line = r.readLine()) != null && n++ < 20000) {
                String l = line.toLowerCase();
                if (l.contains("frida") || l.contains("gum-js-loop") || l.contains("gadget")) frida = true;
                if (l.contains("xposed") || l.contains("lsposed") || l.contains("edxp") || l.contains("substrate")
                        || l.contains("riru") || l.contains("zygisk")) hook = true;
            }
        } catch (Throwable ignored) { }
        try { Class.forName("de.robv.android.xposed.XposedBridge"); hook = true; } catch (Throwable ignored) { }
        if (!frida) {
            Socket s = new Socket();
            try { s.connect(new InetSocketAddress("127.0.0.1", 27042), 120); frida = true; }
            catch (Throwable ignored) { }
            finally { try { s.close(); } catch (Throwable ignored) { } }
        }
        return new boolean[] {frida, hook};
    }
}
