package ir.zaviyepenhan.game;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.TimeUnit;

/**
 * Iran-compatible targeted notifications (no Firebase / Google Play services needed).
 *
 * Uses the 3 player segments the game already computes and publishes:
 *  - completed        ("تموم‌کرده")     -> notify as soon as new stages/seasons are online
 *                                          (polls our Cloudflare Worker /api/content/version)
 *  - active_midway    ("وسط‌راهی فعال")  -> silent, never interrupts an active player
 *  - inactive_midway  ("وسط‌راهی غایب")  -> friendly reminder after 48h away, max once per 3 days
 */
public class ZaviehNotificationWorker extends Worker {

    private static final String PREFS = "zavieh_segment_prefs";
    private static final String CHANNEL_ID = "zavieh_updates";
    private static final String WORK_NAME = "zavieh_segment_notifications";
    private static final long INACTIVE_MS = 48L * 60 * 60 * 1000;
    private static final long REMINDER_GAP_MS = 3L * 24 * 60 * 60 * 1000;

    public ZaviehNotificationWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    // ------------------------------------------------------------------
    // Static helpers used by the plugin / activity
    // ------------------------------------------------------------------
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void saveSegment(Context c, String segment, String activeCaseTitle, int contentVersion) {
        SharedPreferences p = prefs(c);
        int known = p.getInt("known_content_version", 0);
        p.edit()
                .putString("segment", segment)
                .putString("active_case_title", activeCaseTitle)
                .putInt("known_content_version", Math.max(known, contentVersion))
                .putLong("last_active_at", System.currentTimeMillis())
                .apply();
    }

    static void setEnabled(Context c, boolean enabled) {
        prefs(c).edit().putBoolean("notifications_enabled", enabled).apply();
    }

    static boolean isEnabled(Context c) {
        return prefs(c).getBoolean("notifications_enabled", true);
    }

    static void markActive(Context c) {
        prefs(c).edit().putLong("last_active_at", System.currentTimeMillis()).apply();
    }

    static void schedule(Context c) {
        try {
            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build();
            PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(
                    ZaviehNotificationWorker.class, 4, TimeUnit.HOURS)
                    .setConstraints(constraints)
                    .build();
            // UPDATE: players upgrading from the 12 h schedule move to 4 h (admin broadcasts)
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------
    // Worker
    // ------------------------------------------------------------------
    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        SharedPreferences p = prefs(c);
        String segment = p.getString("segment", "");
        long now = System.currentTimeMillis();
        long lastActive = p.getLong("last_active_at", now);

        try {
            if ("completed".equals(segment)) {
                int known = p.getInt("known_content_version", 1);
                int notified = p.getInt("notified_content_version", known);
                JSONObject remote = fetchContentVersion();
                if (remote != null) {
                    int version = remote.optInt("version", 1);
                    if (version > known && version > notified) {
                        String label = remote.optString("announcementLabel", "");
                        if (label == null || label.equals("null") || label.isEmpty()) label = "پرونده‌های تازه";
                        notify(c, 1001, "پرونده‌های جدید رسید!", label + " منتظر کارآگاه است. بیا حلش کن.");
                        p.edit().putInt("notified_content_version", version).apply();
                    }
                }
            } else if (!"active_midway".equals(segment) || now - lastActive > INACTIVE_MS) {
                // inactive_midway (or a midway player who has gone quiet for 48h+)
                if (!segment.isEmpty() && !"completed".equals(segment) && now - lastActive > INACTIVE_MS) {
                    long lastReminder = p.getLong("last_reminder_at", 0);
                    if (now - lastReminder > REMINDER_GAP_MS) {
                        String title = p.getString("active_case_title", "");
                        String body = (title == null || title.isEmpty())
                                ? "یک پرونده نیمه‌کاره منتظر توست؛ سرنخ‌ها هنوز سر جایشان هستند."
                                : "پرونده «" + title + "» هنوز باز است؛ سرنخ‌ها منتظر توست.";
                        notify(c, 1002, "کارآگاه، کجایی؟", body);
                        p.edit().putLong("last_reminder_at", now).apply();
                    }
                }
            }
            // active_midway within 48h: stay silent.
        } catch (Throwable ignored) {
        }
        try {
            pollBroadcasts(c, p);
        } catch (Throwable ignored) {
        }
        return Result.success();
    }

    /**
     * Admin broadcasts (Supabase notifications with user_id = null) via the Worker's public feed
     * GET /api/notifications/broadcast?since=&since_id= — every player, signed in or not. The first run only
     * stores the cursor (no replay of old messages); afterwards each new message becomes a system notification.
     */
    private void pollBroadcasts(Context c, SharedPreferences p) throws Exception {
        String base = BuildConfig.CONTENT_VERSION_URL.replace("/api/content/version", "/api/notifications/broadcast");
        boolean first = !p.contains("bc_since_id");
        String since = p.getString("bc_since", "");
        long sinceId = p.getLong("bc_since_id", 0);
        long now = System.currentTimeMillis();
        int shown = 0;
        java.util.List<String[]> fresh = new java.util.ArrayList<>();
        for (int page = 0; page < 6; page++) {
            String url = base + "?since_id=" + sinceId + (since.isEmpty() ? "" : "&since=" + java.net.URLEncoder.encode(since, "UTF-8"));
            JSONObject j = fetchJson(url);
            if (j == null) return;
            org.json.JSONArray items = j.optJSONArray("items");
            if (items != null) {
                for (int i = 0; i < items.length(); i++) {
                    JSONObject it = items.getJSONObject(i);
                    if (!it.optBoolean("broadcast", false) || it.optBoolean("deleted", false)) continue;
                    long created = parseIso(it.optString("created_at", ""));
                    if (created > 0 && now - created > 3L * 24 * 60 * 60 * 1000) continue;
                    fresh.add(new String[] { String.valueOf(it.optLong("id")), it.optString("title", ""), it.optString("body", "") });
                }
            }
            String ns = j.optString("next_since", "");
            if (ns != null && !ns.isEmpty() && !"null".equals(ns)) since = ns;
            sinceId = j.optLong("next_since_id", sinceId);
            if (!j.optBoolean("has_more", false)) break;
        }
        p.edit().putString("bc_since", since).putLong("bc_since_id", sinceId).apply();
        if (first) return;
        for (int i = 0; i < fresh.size() && shown < 3; i++, shown++) {
            String[] f = fresh.get(i);
            int id = 2000 + (int) (Long.parseLong(f[0]) % 1000);
            notify(c, id, f[1].isEmpty() ? "زاویه پنهان" : f[1], f[2].isEmpty() ? "یک پیام تازه در صندوق پیام بازی داری." : f[2]);
        }
    }

    private static long parseIso(String s) {
        try {
            if (Build.VERSION.SDK_INT >= 26) return java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli();
        } catch (Throwable ignored) {
        }
        return 0;
    }

    private JSONObject fetchJson(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            return new JSONObject(sb.toString());
        } catch (Throwable t) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private JSONObject fetchContentVersion() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(BuildConfig.CONTENT_VERSION_URL).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
            }
            return new JSONObject(sb.toString());
        } catch (Throwable t) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void notify(Context c, int id, String title, String body) {
        if (!isEnabled(c)) return; // player turned notifications off in Settings
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "پرونده‌ها و یادآوری‌ها", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("اعلان پرونده‌های جدید و یادآوری پرونده‌های نیمه‌کاره");
                nm.createNotificationChannel(ch);
            }
        }
        Intent open = new Intent(c, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, id, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_zavieh)
                .setColor(0xFFF59E0B)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT);
        try {
            NotificationManagerCompat.from(c).notify(id, b.build());
        } catch (SecurityException ignored) {
        }
    }
}
