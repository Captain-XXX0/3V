// تسجيل الدخول: كوكي موقّع بـHMAC + حد للمحاولات + باسورد مشفّر (scrypt) قابل للتغيير من الإعدادات
'use strict';
const crypto = require('crypto');
const { SECRET, ADMIN_PASSWORD } = require('./config');
const { store, saveStore } = require('./store');

const COOKIE = 'ml_session';
const WEEK = 7 * 24 * 3600;

const sign = v => v + '.' + crypto.createHmac('sha256', SECRET).update(v).digest('hex');
function readCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
}
// الكوكي: "<انتهاء>:<رقم إصدار الجلسات>.<توقيع>". تسجيل الخروج وتغيير الباسورد بيرفعوا الرقم فكل الكوكيز القديمة بتبطل فوراً.
const sessionVer = () => String(+store.settings.session_ver || 0);
function revokeSessions() { store.settings.session_ver = (+store.settings.session_ver || 0) + 1; saveStore(); }
const NO_AUTH = process.env.NO_AUTH === '1';          // تشغيل محلي من غير باسورد (السيرفر بيسمع على جهازك بس)
function authed(req) {
  if (NO_AUTH) return true;
  const [v, sig] = readCookie(req, COOKIE).split('.');
  if (!v || !sig) return false;
  const good = crypto.createHmac('sha256', SECRET).update(v).digest('hex');
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return false;
  const [exp, ver] = v.split(':');
  return +exp > Date.now() && ver === sessionVer();
}
const configured = () => NO_AUTH || !!ADMIN_PASSWORD || !!(store.settings.auth && store.settings.auth.hash);

const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') });
function passwordOk(pw) {
  const a = store.settings.auth, given = String(pw ?? '');
  if (a && a.hash) { const h = crypto.scryptSync(given, a.salt, 32); return crypto.timingSafeEqual(h, Buffer.from(a.hash, 'hex')); }
  if (!ADMIN_PASSWORD) return false;
  const g = Buffer.from(given), w = Buffer.from(ADMIN_PASSWORD);
  return g.length === w.length && crypto.timingSafeEqual(g, w);
}

// حد المحاولات: 8 محاولات غلط كل 15 دقيقة لكل IP، والجدول بيتنضف لوحده
const attempts = new Map();
const WINDOW = 15 * 60 * 1000;
setInterval(() => { const now = Date.now(); for (const [k, v] of attempts) if (now - v.t > WINDOW) attempts.delete(k); }, 5 * 60 * 1000).unref();
function checkLimit(ip) {
  const a = attempts.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > WINDOW) { a.n = 0; a.t = Date.now(); }
  attempts.set(ip, a);
  return a.n < 8;
}
const failAttempt = ip => { const a = attempts.get(ip); if (a) a.n++; };
const clearAttempts = ip => attempts.delete(ip);

function setSession(req, res) {
  const exp = Date.now() + WEEK * 1000;
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(sign(exp + ':' + sessionVer()))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${WEEK}${secure ? '; Secure' : ''}`);
}
const clearSession = res => res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);

module.exports = { revokeSessions, authed, configured, passwordOk, hashPw, checkLimit, failAttempt, clearAttempts, setSession, clearSession };
