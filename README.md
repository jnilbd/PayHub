# PayHub — বৈধ পেমেন্ট হাব

টাকা কখনো PayHub-এ জমা হয় না — প্রতিটা পেমেন্ট সরাসরি মার্চেন্টের নিজের bKash / Nagad / SSLCOMMERZ / aamarPay / shurjoPay অ্যাকাউন্ট বা ব্যাংকে যায়। PayHub শুধু চেকআউট, যাচাই, হিসাব, webhook ও SMS অটো-যাচাই সামলায়।

- `src/` — Cloudflare Worker (API, চেকআউট, ড্যাশবোর্ড, cron)
- `src/providers/` — bKash, Nagad (RSA), SSLCOMMERZ, aamarPay, shurjoPay, ম্যানুয়াল
- `android/` — PayHub SMS অ্যাপ (Kotlin)
- `sdk/` — PHP, Node.js, WooCommerce প্লাগইন
- `src/links.js` — পেমেন্ট লিংক, ইনভয়েস, কাস্টমারের রসিদ, QR
- `schema.sql` — D1 টেবিল (নতুন ইনস্টল); `migrations/` — চালু ডাটাবেস আপগ্রেড

## ডিপ্লয়
```
npx wrangler d1 execute payhub --remote --file schema.sql                     # নতুন ইনস্টল
npx wrangler d1 execute payhub --remote --file migrations/0002_links.sql     # আগের ইনস্টল আপগ্রেড (একবার)
npx wrangler secret put MASTER_KEY     # base64, 32 bytes — হারালে সব সংরক্ষিত key অচল হবে
npx wrangler secret put SETUP_TOKEN
npx wrangler deploy
```
APK বানাতে: `cd android && ./gradlew assembleRelease` (signing: ~/.secrets/payhub-signing.properties)

## v2-এ নতুন
- **পেমেন্ট লিংক ও ইনভয়েস** — Facebook/WhatsApp-এ শেয়ারযোগ্য লিংক, আইটেমসহ ইনভয়েস, প্রিন্টযোগ্য QR
- **কাস্টমারের রসিদ** — প্রতিটা পেমেন্টের রসিদ পেজ (প্রিন্ট/PDF)
- **Telegram নোটিফিকেশন** — পেমেন্ট সফল/যাচাই দরকার/রিফান্ড, SMS ফোন অফলাইন সতর্কতা, রাত ১০টায় দৈনিক হিসাব
- **নতুন ড্যাশবোর্ড** — আয়ের চার্ট, আগের সময়ের তুলনা, সফলতার হার, সব দোকান একসাথে, তারিখ ফিল্টার, CSV এক্সপোর্ট, মোবাইল-বান্ধব
