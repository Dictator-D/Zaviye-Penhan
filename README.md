# 🕵️ زاویه پنهان · Zaviye Penhan (source)

بازی معمایی و کارآگاهی فارسی با بازجویی هوش مصنوعی (Gemini)، ساخته‌شده با React + Vite + Capacitor.

## ساختار
- `src/` — بازی (TypeScript/React)
- `worker/` — Cloudflare Worker (پراکسی هوش مصنوعی، به‌روزرسانی محتوا از KV، حساب‌ها روی D1)
- `supabase/` — ورود با گوگل و ذخیره پیشرفت
- `content/` — اسکریپت‌های انتشار پرونده‌های جدید بدون آپدیت اپ
- `android/` — پروژه اندروید با تپسل (تبلیغات) و پرداخت درون‌برنامه‌ای مایکت

## اجرا
```bash
npm install
npm run dev
npm run build && npx cap sync android
```

## انتشار
هر پوش به `main` نسخه امضاشده APK/AAB می‌سازد و در مخزن عمومی [Dictator-D/Zaviye-Penhan](https://github.com/Dictator-D/Zaviye-Penhan/releases) منتشر می‌کند.

Secrets: `ZAVIYE_KEYSTORE_BASE64`, `ZAVIYE_KEYSTORE_KEY`, `ZAVIYE_STORE_PASSWORD`, `ZAVIYE_KEY_PASSWORD`, `ZAVIYE_KEY_ALIAS`, `MYKET_RSA_PUBLIC_KEY`, `TAPSELL_APP_KEY`, `TAPSELL_REWARDED_ZONE_ID`, `TAPSELL_INTERSTITIAL_ZONE_ID`, `RELEASE_TOKEN`.
