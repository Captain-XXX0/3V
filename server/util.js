// نصوص ولينكات وثوابت مشتركة (بدون أي اعتماد على باقي السيرفر)
'use strict';
const crypto = require('crypto');

class SiteError extends Error {}

const HUBS = ['eng', 'arabic', 'anime', 'cartoon'];
const TYPES = ['series', 'movie'];
const AR_ORD = ['', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];
const ORD_NUM = Object.fromEntries(AR_ORD.map((w, i) => [w, i]).filter(([w]) => w));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const AR_FOLD = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };
function normText(s) {
  s = String(s ?? '').toLowerCase();
  s = s.replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآىةؤئ]/g, c => AR_FOLD[c]);
  s = s.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  return s.replace(/\s+/g, ' ').trim();
}
const seasonName = n => 'الموسم ' + (n > 0 && n < AR_ORD.length && AR_ORD[n] ? AR_ORD[n] : n);
function cleanGenres(g) {
  const out = [];
  for (let x of String(g ?? '').split(/[,،/]/)) { x = x.trim(); if (x && !out.includes(x)) out.push(x); }
  return out.join(',');
}
const EMBED_RULES = [
  [/^(https?:\/\/(?:www\.)?ok\.ru)\/video\/(\d+)/i, '$1/videoembed/$2'],
  [/^(https?:\/\/(?:www\.)?yourupload\.com)\/watch\/(\w+)/i, '$1/embed/$2'],
  [/^(https?:\/\/(?:www\.)?uqload\.\w+)\/(\w+)\.html$/i, '$1/embed-$2.html'],
  [/^https?:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:\S*&)?v=([\w-]{6,})\S*$/i, 'https://www.youtube.com/embed/$1'],
  [/^https?:\/\/youtu\.be\/([\w-]{6,})\S*$/i, 'https://www.youtube.com/embed/$1'],
  [/^(https?:\/\/drive\.google\.com)\/file\/d\/([\w-]+)\/(?:view|edit)\S*$/i, '$1/file/d/$2/preview'],
  [/^(https?:\/\/(?:www\.)?streamtape\.\w+)\/v\/(\w+)\S*$/i, '$1/e/$2'],
  [/^(https?:\/\/(?:www\.)?dood\w*\.\w+)\/d\/(\w+)\S*$/i, '$1/e/$2'],
  [/^(https?:\/\/(?:www\.)?mixdrop\.\w+)\/f\/(\w+)\S*$/i, '$1/e/$2'],
  [/^(https?:\/\/(?:www\.)?mp4upload\.com)\/(\w+)(?:\.html)?$/i, '$1/embed-$2.html'],
  [/^(https?:\/\/(?:www\.)?dailymotion\.com)\/video\/(\w+)\S*$/i, '$1/embed/video/$2'],
];
function normalizeUrl(u) {
  u = String(u ?? '').trim();
  if (u.startsWith('//')) u = 'https:' + u;
  else if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  for (const [rx, rep] of EMBED_RULES) { const n = u.replace(rx, rep); if (n !== u) return n; }
  return u;
}
function validUrl(u) {
  try {
    const p = new URL(u);
    return (p.protocol === 'http:' || p.protocol === 'https:') && p.hostname.includes('.') && !/\s/.test(u);
  } catch { return false; }
}
function serverName(url) {
  try {
    const parts = new URL(url).hostname.toLowerCase().split('.').filter(p => p && p !== 'www');
    return parts.length >= 2 ? parts[parts.length - 2] : (parts[0] || 'server');
  } catch { return 'server'; }
}
function cleanServers(items) {
  const seen = new Set(), out = [];
  for (const s of items || []) {
    const raw = String((s && typeof s === 'object' ? s.url : s) ?? '').trim();
    if (!raw) continue;
    const url = normalizeUrl(raw);
    if (!validUrl(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ name: s && typeof s === 'object' ? String(s.name ?? '').trim().slice(0, 60) : '', url: url.slice(0, 2000) });
  }
  return out;
}
const extractUrls = t => (String(t ?? '').match(/https?:\/\/[^\s"'<>]+/g) || []);
function seasonOfTitle(t) {
  t = String(t ?? '');
  let m = t.match(/(?:الموسم|season)\s*[:\-]?\s*(\d+)/i);
  if (m) return +m[1];
  m = t.match(/الموسم\s+([^\s\-–—]+)/);
  return m ? (ORD_NUM[m[1]] || 0) : 0;
}
function epNoOfTitle(t) {
  const m = String(t ?? '').match(/(?:الحلقة|حلقة|episode|ep)\s*[:#\-]?\s*(\d+)/i);
  return m ? +m[1] : 0;
}
function episodeTitle(sn, n, custom = '') {
  const c = String(custom ?? '').trim();
  if (c && /^(ال)?حلقة/.test(c)) return c;
  return `الحلقة ${n} - ${seasonName(sn)}`;
}
const episodeId = (sid, s, n) => (s === 1 ? `${sid}-ep-${n}` : `${sid}-s${s}-ep-${n}`);
function num(v, asInt = false) {
  const t = String(v ?? '').trim();
  if (t === '') return null;
  const f = Number(t);
  if (!Number.isFinite(f)) return null;
  return asInt ? String(Math.trunc(f)) : String(+f.toFixed(2));
}
const s_ = (v, mx) => { const t = String(v ?? '').trim(); return t ? t.slice(0, mx) : null; };
const stripHtml = s => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const uid = () => crypto.randomUUID().replace(/-/g, '');

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

module.exports = { SiteError, HUBS, TYPES, AR_ORD, ORD_NUM, UA, AR_FOLD, normText, seasonName, cleanGenres, EMBED_RULES, normalizeUrl, validUrl, serverName, cleanServers, extractUrls, seasonOfTitle, epNoOfTitle, episodeTitle, episodeId, num, s_, stripHtml, uid, pool };
