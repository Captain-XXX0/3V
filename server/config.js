// الإعدادات العامة: .env + مسارات + أسرار الجلسة
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

// ---------- .env بسيط (بدون مكتبات) ----------
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
} catch (_) { /* مفيش .env */ }

const PORT = +process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'my_list_data.json');
const PUBLIC_DIR = path.join(ROOT, 'public');
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------- سر الجلسة ----------
// القيم الافتراضية المعروفة (من .env.example) مش آمنة: أي حد يقدر يزوّر كوكي الدخول بيها.
// لو السر ناقص أو ضعيف بنولّد سر عشوائي ونحفظه في data/ عشان الجلسات متضيعش مع كل ريستارت.
const WEAK_SECRETS = new Set(['', 'mylist-secret-key-change-me-2026', 'change-me', 'secret', 'changeme']);
function resolveSecret() {
  const env = String(process.env.SESSION_SECRET || '').trim();
  if (!WEAK_SECRETS.has(env) && env.length >= 16) return { value: env, weak: false };
  // مفيش سر في البيئة: نشتقّه من باسورد الأدمن (ثابت مع كل ريستارت) بدل سر عشوائي بيتمسح مع القرص فيطلّعك من الجلسة
  if (ADMIN_PASSWORD) return { value: crypto.createHmac('sha256', 'vhub-session-secret-v1').update(ADMIN_PASSWORD).digest('hex'), weak: false };
  const f = path.join(DATA_DIR, '.session_secret');
  try { const v = fs.readFileSync(f, 'utf8').trim(); if (v.length >= 32) return { value: v, weak: true }; } catch (_) { /* هنولّد */ }
  const v = crypto.randomBytes(32).toString('hex');
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(f, v, { mode: 0o600 }); } catch (_) { /* في الذاكرة بس */ }
  return { value: v, weak: true };
}
const _secret = resolveSecret();
const SECRET = _secret.value;
const WEAK_ENV_SECRET = _secret.weak;
const WEAK_PASSWORD = !!ADMIN_PASSWORD && (ADMIN_PASSWORD.length < 8 || ['012012', 'admin', 'password', '123456', '12345678'].includes(ADMIN_PASSWORD));

module.exports = { ROOT, PORT, ADMIN_PASSWORD, DATA_DIR, DATA_FILE, PUBLIC_DIR, IS_PROD, SECRET, WEAK_ENV_SECRET, WEAK_PASSWORD };
