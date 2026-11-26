# PayHub — বৈধ পেমেন্ট হাব

টাকা কখনো PayHub-এ জমা হয় না — প্রতিটা পেমেন্ট সরাসরি মার্চেন্টের নিজের bKash / Nagad / SSLCOMMERZ / aamarPay / shurjoPay অ্যাকাউন্ট বা ব্যাংকে যায়। PayHub শুধু চেকআউট, যাচাই, হিসাব, webhook ও SMS অটো-যাচাই সামলায়।

- `src/` — Cloudflare Worker (API, চেকআউট, ড্যাশবোর্ড, cron)
- `src/providers/` — bKash, Nagad (RSA), SSLCOMMERZ, aamarPay, shurjoPay, ম্যানুয়াল
- `android/` — PayHub SMS অ্যাপ (Kotlin)
- `sdk/` — PHP, Node.js, WooCommerce প্লাগইন
- `schema.sql` — D1 টেবিল

## ডিপ্লয়
```
npx wrangler d1 execute payhub --remote --file schema.sql
npx wrangler secret put MASTER_KEY     # base64, 32 bytes — হারালে সব সংরক্ষিত key অচল হবে
npx wrangler secret put SETUP_TOKEN
npx wrangler deploy
```
APK বানাতে: `cd android && ./gradlew assembleRelease` (signing: ~/.secrets/payhub-signing.properties)
