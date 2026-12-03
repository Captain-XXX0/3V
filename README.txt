V+HUB v3 — قائمتي + استخراج السيرفرات + لوحة النشر
===================================================

التشغيل
-------
ويندوز:  start.bat   (بيسطّب كل حاجة ويفتح http://localhost:3000)
يدوي:    pip install -r requirements.txt && python -m playwright install chromium && npm install && npm start
الباسورد من ملف .env (ADMIN_PASSWORD) — start.bat بيسألك عليه أول مرة. لو مفيش .env انسخ .env.example باسم .env واكتب باسورد قوي (8 حروف فأكتر).

الهيكل
------
server.js            نقطة الدخول (3 سطور)
server/              السيرفر مقسّم:
  config.js            الإعدادات + سر الجلسة الآمن
  store.js             التخزين (حفظ مؤجّل + نسخة يومية تلقائية)
  auth.js              الدخول والجلسات وحد المحاولات
  http.js              طلبات خارجية آمنة + كاش DNS وJSON
  providers.js         TMDB / TVmaze / iTunes / Jikan / Wikipedia والصور
  links.js  analyzer.js  panel.js  sitedb.js  sources.js  media.js (بروكسي الصور بكاش على القرص)
  bridge.js            مجموعة عمال بايثون دايمين + كاش النتايج
  routes/              auth / settings / works / site / scrape / analyzer
bridge.py            عامل بايثون دايم (--serve) أو أمر واحد
engines.py scraper.py autoprobe.py   محركات الاستخراج
net.py ttlcache.py   طبقة HTTP مشتركة (ضغط + كاش + إعادة محاولة) + كاش بانتهاء صلاحية
public/              الواجهة: style.css + js/ (main, router, lib, views/, parts/) + fonts/ (محلية) — معمل السيرفرات في #/server-lab
tests/               اختبارات أوفلاين (استخراج + أمان + جلسات + تخزين + SQL):  npm test
data/                بياناتك (my_list_data.json) + backups/ + img-cache/

الواجهة
-------
• كل شاشة ليها رابط: #/library  #/search  #/scrape  #/site  #/settings/...  #/work/ID — زرار الرجوع والتحديث بيشتغلوا.
• المحرر بقى صفحة (مش نافذة): حفظ Ctrl+S، وتحذير لو خرجت من غير حفظ.
• اختصارات: "/" أو Ctrl+K = بحث • Esc = قفل النافذة.
• وضع فاتح/غامق من الشريط العلوي، ولون الواجهة وحجم الكروت من الإعدادات.
• على الموبايل: شريط تنقل سفلي وكروت بعمودين.

الأمان (مهم لو منشور على سيرفر)
------------------------------
• ممنوع ترفع .env أو data/ أو أي zip فيه أسرارك على GitHub. ملف الـzip ده نضيف (من غير أسرار) — اكتب مفاتيحك من الإعدادات بعد التشغيل.
• SESSION_SECRET: لو فاضي أو قيمة معروفة بيتولّد سر عشوائي تلقائي (data/.session_secret).
• تسجيل الخروج وتغيير الباسورد بيبطّلوا كل الكوكيز القديمة فوراً.
• مفاتيح TMDB/Google وباسورد القاعدة بتظهر ••••••••، ومش بتتحط في النسخة الاحتياطية (/api/backup). بعد الاسترجاع على جهاز جديد اكتبها تاني.
• SSRF: أي طلب خارجي (Node وبايثون) بيرفض الشبكات الخاصة (localhost / LAN / metadata) ويفحص العنوان وقت الاتصال وبعد كل redirect.
  للتجارب المحلية بس على بايثون: VHUB_ALLOW_PRIVATE=1.
• قاعدة البيانات مع SSL: بنتحقق من الشهادة دايماً — حط ملف CA بتاع القاعدة في الإعدادات > «مسار ملف CA» (Aiven: Download CA certificate).
  للتجربة المحلية بس: DB_SSL_INSECURE=1 (مش آمن).
• ورا بروكسي (Suga/Render/nginx): الـIP والـHTTPS بيتقروا صح تلقائياً (TRUST_PROXY لو محتاج تغيّره).
• قبل الاسترجاع والمسح من الموقع بيتعمل نسخة أمان في data/backups/manual (آخر 5 لكل نوع).

ملاحظات تشغيل
-------------
• استضافة بقرص مؤقت (زي Render المجاني): فولدر data/ بيضيع مع كل نشر. استخدم Persistent Disk وحط DATA_DIR عليه، أو نزّل /api/backup بانتظام.
• كل عامل بايثون ممكن يفتح Chromium خاص بيه (3 افتراضياً). لو الذاكرة قليلة: BRIDGE_WORKERS=1 أو 2.
• تنبيه قانوني: المصادر المسحوبة غالباً مواقع بث غير مرخّصة، وتجاوز حمايات زي Cloudflare ممكن يخالف شروط الاستخدام. لو هتنشر على استضافة عامة (Render/Aiven وغيرهم) راجع شروطهم الأول.

متغيرات اختيارية في .env
-------------------------
DATA_DIR  مجلد البيانات | BRIDGE_WORKERS  عدد عمال بايثون (3) | PYTHON  مسار بايثون | SITE_ORIGIN  دومين موقعك المنشور | DB_SSL_INSECURE | VHUB_ALLOW_PRIVATE
