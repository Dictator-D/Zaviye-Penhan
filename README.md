<div align="center">

<img src="docs/banner.png" alt="زاویه پنهان" width="100%">

# زاویه پنهان · Zaviye Penhan

**بازی معمایی و کارآگاهی فارسی با هوش مصنوعی**

[![Latest release](https://img.shields.io/github/v/release/Dictator-D/Zaviye-Penhan?label=آخرین%20نسخه&color=7c3aed)](https://github.com/Dictator-D/Zaviye-Penhan/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Dictator-D/Zaviye-Penhan/total?color=14b8a6)](https://github.com/Dictator-D/Zaviye-Penhan/releases)
![Android](https://img.shields.io/badge/Android-7.0%2B-3ddc84?logo=android&logoColor=white)

</div>

<div dir="rtl">

هر پرونده یک ماجرای عجیب است. تو کارآگاهی هستی که با سؤال‌های بله/خیر، سرنخ‌ها و فکر کردن از زاویه‌ای متفاوت، راز ماجرا را کشف می‌کنی.

## ویژگی‌ها
- ده‌ها پرونده معمایی روی یک مسیر مارپیچ
- بازجویی هوشمند با هوش مصنوعی
- سرنخ، تمرکز، امتیاز و سطح کارآگاهی
- جایزه روزانه و گردونه شانس
- ذخیره پیشرفت با حساب گوگل
- کاملاً فارسی

## دانلود
آخرین APK امضاشده را از بخش [Releases](https://github.com/Dictator-D/Zaviye-Penhan/releases/latest) بگیرید.

</div>

<div align="center">
<img src="docs/screenshot_1_home.png" width="30%"> <img src="docs/screenshot_2_case.png" width="30%"> <img src="docs/screenshot_3_map.png" width="30%">
</div>

---

<div dir="rtl">

## 🛠️ برای توسعه‌دهنده‌ها

بازی معمایی و کارآگاهی فارسی با بازجویی هوش مصنوعی (Gemini)، ساخته‌شده با React + Vite + Capacitor.

### ساختار
- `src/` — بازی (TypeScript/React)
- `worker/` — Cloudflare Worker (پراکسی هوش مصنوعی، به‌روزرسانی محتوا از KV، حساب‌ها روی D1)
- `supabase/` — ورود با گوگل و ذخیره پیشرفت
- `content/` — اسکریپت‌های انتشار پرونده‌های جدید بدون آپدیت اپ
- `android/` — پروژه اندروید با تپسل (تبلیغات) و پرداخت درون‌برنامه‌ای مایکت

### اجرا
```bash
npm install
npm run dev
npm run build && npx cap sync android
```

### انتشار
هر پوش به `main` نسخه امضاشده APK/AAB می‌سازد و در بخش [Releases](https://github.com/Dictator-D/Zaviye-Penhan/releases) منتشر می‌کند.

Secrets: `ZAVIYE_KEYSTORE_BASE64`, `ZAVIYE_STORE_PASSWORD`, `ZAVIYE_KEY_PASSWORD`, `ZAVIYE_KEY_ALIAS`, `MYKET_RSA_PUBLIC_KEY`, `TAPSELL_APP_KEY`, `TAPSELL_REWARDED_ZONE_ID`, `TAPSELL_INTERSTITIAL_ZONE_ID`, `SUPABASE_ANON_KEY` — همه کلیدها فقط در GitHub Secrets هستند، نه در کد.

</div>
