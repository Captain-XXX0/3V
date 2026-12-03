// بروكسي الصور: مواقع كتير بتحجب الصور لو الطلب جاي من دومين تاني (hotlink).
// بيحمّل الصورة مرة واحدة ويحفظها على القرص (data/img-cache) — فتحة الكروت التانية بتبقى فورية.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { DATA_DIR } = require('./config');
const { guardedFetch } = require('./http');
const { UA } = require('./util');
const { getCfg } = require('./store');

const DIR = path.join(DATA_DIR, 'img-cache');
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_CACHE = 300 * 1024 * 1024;
const MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

// النوع بنحدده من محتوى الملف نفسه (مش من هيدر السيرفر البعيد) — وSVG مرفوض عشان مايتنفّذش كود من نفس الدومين
function sniff(b) {
  if (b.length < 12) return '';
  if (b[0] === 0xFF && b[1] === 0xD8) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
  if (b.slice(0, 3).toString() === 'GIF') return 'gif';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (b.slice(4, 12).toString().startsWith('ftypavif')) return 'avif';
  return '';
}
const keyOf = url => crypto.createHash('sha1').update(url).digest('hex');
// فهرس الكاش في الذاكرة (key -> ext): بدل 5 فحوصات existsSync متزامنة لكل صورة
const index = new Map();
const ready = (async function scan() {
  index.clear();
  try { for (const f of await fs.promises.readdir(DIR)) { const m = f.match(/^([0-9a-f]{40})\.(jpg|png|gif|webp|avif)$/); if (m) index.set(m[1], m[2]); } } catch (_) { /* مفيش كاش لسه */ }
})();
function findCached(key) { const ext = index.get(key); return ext ? { file: path.join(DIR, `${key}.${ext}`), ext } : null; }

// قراءة الرد على دفعات مع حد أقصى: بنوقف التحميل بمجرد ما نعدّي الحد (أو لو أول البايتات مش صورة) بدل ما نحمّل كل حاجة في الذاكرة
async function readLimited(r) {
  const len = +r.headers.get('content-length');
  if (len && len > MAX_BYTES) { r.body.cancel(); return null; }
  const chunks = []; let total = 0, checked = false;
  for await (const c of r.body) {
    total += c.length; chunks.push(c);
    if (total > MAX_BYTES) { r.body.cancel(); return null; }
    if (!checked && total >= 12) { checked = true; if (!sniff(Buffer.concat(chunks))) { r.body.cancel(); return null; } }
  }
  return Buffer.concat(chunks);
}

// حد أقصى 8 تحميلات متوازية من برّه (الصفحة بتطلب عشرات الصور مرة واحدة)
let active = 0; const queue = [];
const slot = () => new Promise(res => { if (active < 8) { active++; res(); } else queue.push(res); });
const free = () => { const n = queue.shift(); if (n) n(); else active--; };

const inflight = new Map();     // key -> Promise
const misses = new Map();       // key -> وقت انتهاء "مفيش صورة" (عشان مانكررش المحاولة على صور ميتة)
async function download(url) {
  const u = new URL(url);
  const base = String(getCfg().src_base || '').replace(/\/+$/, '');
  const refs = [...new Set([u.origin + '/', base ? base + '/' : '', ''])];
  await slot();
  try {
    for (const ref of refs) {
      try {
        const h = { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8', 'Accept-Language': 'ar,en;q=0.8' };
        if (ref) h.Referer = ref;
        const { res: r } = await guardedFetch(u.href, { headers: h, signal: AbortSignal.timeout(8000) });
        if (!r.ok) { try { r.body && r.body.cancel(); } catch (_) { /* تجاهل */ } continue; }
        const buf = await readLimited(r);
        const ext = buf && sniff(buf);
        if (!ext) continue;
        const key = keyOf(url), file = path.join(DIR, `${key}.${ext}`);
        await fs.promises.mkdir(DIR, { recursive: true });
        await fs.promises.writeFile(file + '.tmp', buf); await fs.promises.rename(file + '.tmp', file);
        index.set(key, ext);
        return { file, ext };
      } catch (_) { /* جرّب الـ Referer اللي بعده */ }
    }
    return null;
  } finally { free(); }
}

// تنضيف الكاش: لو عدّى 300MB نمسح الأقدم
async function prune() {
  try {
    const files = await fs.promises.readdir(DIR);
    const stats = (await Promise.all(files.map(async f => { try { const s = await fs.promises.stat(path.join(DIR, f)); return { f, size: s.size, t: s.mtimeMs }; } catch { return null; } }))).filter(Boolean);
    let total = stats.reduce((a, x) => a + x.size, 0);
    for (const x of stats.sort((a, b) => a.t - b.t)) {
      if (total <= MAX_CACHE * 0.8) break;
      await fs.promises.unlink(path.join(DIR, x.f)).catch(() => {}); total -= x.size;
      const m = x.f.match(/^([0-9a-f]{40})\./); if (m) index.delete(m[1]);
    }
  } catch (_) { /* مفيش كاش لسه */ }
}
setTimeout(prune, 30_000).unref();
setInterval(prune, 3600_000).unref();

const router = express.Router();
router.get('/img', async (req, res) => {
  try {
    let u;
    try { u = new URL(String(req.query.u || '')); } catch { return res.status(400).end(); }
    if (!/^https?:$/.test(u.protocol)) return res.status(400).end();
    const url = u.href, key = keyOf(url);
    if (req.headers['if-none-match'] === `"${key}"`) return res.status(304).end();
    await ready;
    let hit = findCached(key);
    if (!hit) {
      if ((misses.get(key) || 0) > Date.now()) return res.status(404).end();
      if (!inflight.has(key)) inflight.set(key, download(url).finally(() => inflight.delete(key)));
      hit = await inflight.get(key);
      if (!hit) { misses.set(key, Date.now() + 5 * 60_000); if (misses.size > 2000) misses.clear(); return res.status(404).end(); }
    }
    res.setHeader('Content-Type', MIME[hit.ext]);
    res.setHeader('Cache-Control', 'private, max-age=2592000, immutable');
    res.setHeader('ETag', `"${key}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(hit.file).on('error', () => { index.delete(key); res.destroy(); }).pipe(res);
  } catch (e) { res.status(e && /خاصة/.test(e.message) ? 403 : 502).end(); }
});

module.exports = { router, sniff };
