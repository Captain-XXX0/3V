'use strict';
const express = require('express');
const { ADMIN_PASSWORD, WEAK_ENV_SECRET, WEAK_PASSWORD } = require('../config');
const { getCfg, store } = require('../store');
const { authed, configured, passwordOk, checkLimit, failAttempt, clearAttempts, setSession, clearSession, revokeSessions } = require('../auth');

const router = express.Router();
const small = express.json({ limit: '4kb' });             // قبل تسجيل الدخول: جسم صغير بس (الـ30MB بتتفعّل بعد فحص الدخول)
router.post('/login', small, (req, res) => {
  const ip = req.ip;
  if (!checkLimit(ip)) return res.status(429).json({ error: 'محاولات كتير — استنى شوية' });
  if (!configured()) return res.status(500).json({ error: 'ظبّط ADMIN_PASSWORD في ملف .env الأول' });
  if (!passwordOk((req.body || {}).password)) { failAttempt(ip); return res.status(401).json({ error: 'الباسورد غلط' }); }
  clearAttempts(ip); setSession(req, res); res.json({ ok: true });
});
router.post('/logout', (req, res) => { if (authed(req)) revokeSessions(); clearSession(res); res.json({ ok: true }); });
router.get('/me', (req, res) => {
  const c = getCfg(), ok = authed(req);
  res.json({ authed: ok, configured: configured(), fresh: !store.settings.panel, brand: c.brand, accent: c.accent, accent2: c.accent2, anim: c.anim, density: c.density,
    ...(ok && process.env.NO_AUTH !== '1' ? { warnings: [...(WEAK_PASSWORD && ADMIN_PASSWORD && !(store.settings.auth && store.settings.auth.hash) ? ['weak_password'] : []), ...(WEAK_ENV_SECRET ? ['weak_secret'] : [])] } : {}) });
});
module.exports = router;
