// تجميع التطبيق: middleware + routes + تشغيل وإغلاق نضيف
'use strict';
const express = require('express');
const path = require('path');
const { PORT, PUBLIC_DIR, ADMIN_PASSWORD, WEAK_ENV_SECRET, WEAK_PASSWORD } = require('./config');
const { flushSync, whenSaved, getCfg } = require('./store');
const sync = require('./sync');
const { authed } = require('./auth');
const bridge = require('./bridge');
const { closePools } = require('./sitedb');
const { flushJobsSync } = require('./jobs');
const { router: mediaRouter } = require('./media');

let compression = null;
try { compression = require('compression'); } catch (_) { /* اختياري: لو مش متسطّب السيرفر يشتغل عادي من غير ضغط */ }

const CSP = ["default-src 'self'", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'", "script-src 'self'", "font-src 'self'",
  "connect-src 'self'", "frame-src 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');   // ورا بروكسي (Suga/Render/nginx) الـIP والـHTTPS بيتقروا صح

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', CSP);
    next();
  });
  if (compression) app.use(compression({ filter: (req, res) => !req.path.startsWith('/api/scrape') && compression.filter(req, res) }));   // NDJSON المباشر مايتضغطش

  // الملفات الثابتة: ETag + revalidate (304 سريع)، والخطوط لمدة سنة
  app.use(express.static(PUBLIC_DIR, {
    etag: true, lastModified: true,
    setHeaders(res, file) {
      res.setHeader('Cache-Control', /\.woff2?$/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));

  app.use('/api', require('./routes/auth'));
  app.use('/api', (req, res, next) => authed(req) ? next() : res.status(401).json({ error: 'سجّل دخول الأول' }));
  app.use('/api', express.json({ limit: '30mb' }));            // بعد فحص الدخول بس: مفيش حد مجهول يقدر يبعت 30MB
  app.use('/api', mediaRouter);
  app.use('/api', require('./routes/settings'));
  app.use('/api', require('./routes/works'));
  app.use('/api', require('./routes/site'));
  app.use('/api', require('./routes/scrape'));
  app.use('/api', require('./routes/jobs'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'مش موجود' }));

  // أي مسار تاني = الصفحة الرئيسية (التنقل في الواجهة بالـhash). الملفات الناقصة بترجع 404 بدل ما ترجع HTML بالغلط.
  app.get('*', (req, res) => path.extname(req.path) ? res.status(404).end() : res.sendFile(path.join(PUBLIC_DIR, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));

  // أخطاء JSON (جسم كبير / JSON بايظ) = رد JSON مفهوم
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const big = err && err.type === 'entity.too.large';
    res.status(big ? 413 : 400).json({ error: big ? 'الملف كبير قوي' : 'طلب غير صالح' });
  });
  return app;
}

function start(port = PORT) {
  const app = createApp();
  const server = app.listen(port, process.env.NO_AUTH === '1' ? '127.0.0.1' : undefined, () => {
    console.log(`V+HUB شغّال على  http://localhost:${port}`);
    if (process.env.NO_AUTH === '1') console.log('ℹ وضع محلي من غير باسورد (127.0.0.1 بس).');
    else if (!ADMIN_PASSWORD) console.log('⚠ ظبّط ADMIN_PASSWORD في ملف .env قبل ما تدخل.');
    else if (WEAK_PASSWORD) console.log('⚠ الباسورد ضعيف — غيّره من الإعدادات > الحساب (أو من ملف .env).');
    if (WEAK_ENV_SECRET) console.log('ℹ SESSION_SECRET ناقص أو افتراضي: بنستخدم سر عشوائي محفوظ في data/.session_secret.');
    bridge.warm();                                    // سخّن محرك بايثون عشان أول بحث يبقى فوري
    // لو القاعدة مظبوطة (إعدادات أو متغيرات بيئة): زامن قائمتك مع الموقع في الخلفية — كمان بيرجّع القائمة لو السيرفر اتفتح على بيانات فاضية
    if (process.env.NODE_TEST !== '1') setTimeout(async () => {
      if (!sync.dbConfigured(getCfg())) return;
      const r = await sync.trySync();
      console.log(r.error ? `ℹ مزامنة الموقع: ${r.error}` : `✓ مزامنة الموقع: ${r.total} عمل في الموقع • اتضاف ${r.added} • اتربط ${r.linked} • اتفك ربط ${r.unlinked}`);
    }, 4000).unref();
  });
  let closing = false;
  const stop = async () => {
    if (closing) return; closing = true;
    server.close();
    try { await whenSaved(); } catch (_) { /* نكمّل */ }
    flushSync(); flushJobsSync(); bridge.shutdown(); await closePools().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('exit', () => { flushSync(); flushJobsSync(); });
  return server;
}
module.exports = { createApp, start };
