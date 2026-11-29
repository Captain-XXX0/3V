// التحويل بين شكل القائمة المحلية وشكل قاعدة الموقع + الإعدادات الافتراضية
'use strict';
const { HUBS, cleanServers, uid } = require('./util');
function guessHub(w) {
  if (HUBS.includes(w.hub)) return w.hub;
  if (w.category === 'أنمي') return 'anime';
  if (w.category === 'كرتون') return 'cartoon';
  const lang = String(w.language || '').toLowerCase();
  if (lang.startsWith('ar') || lang.includes('عرب')) return 'arabic';
  return /[\u0600-\u06FF]/.test(w.title || '') ? 'arabic' : 'eng';
}
const categoryOf = (hub, typ) => hub === 'anime' ? 'أنمي' : hub === 'cartoon' ? 'كرتون' : typ === 'movie' ? 'فيلم' : 'مسلسل';
function localCast(w) {
  if (Array.isArray(w.cast) && w.cast.length)
    return w.cast.filter(c => c && typeof c === 'object' && String(c.name ?? '').trim())
      .map(c => ({ name: String(c.name).trim(), role: c.role || 'Main', img: c.img || '' }));
  const acts = Array.isArray(w.actors) ? w.actors : [];
  return acts.filter(a => String(a).trim()).map(a => ({ name: String(a).trim(), role: 'Main', img: '' }));
}
function toPanel(w) {
  const seasons = (w.seasons || []).map(s => ({
    number: s.number,
    episodes: (s.episodes || []).map(e => {
      let servers = [];
      for (const sv of e.servers || []) {
        if (sv && typeof sv === 'object') { if (sv.enabled !== false && String(sv.url || '').trim()) servers.push({ name: sv.name || '', url: sv.url }); }
        else if (typeof sv === 'string' && sv.trim()) servers.push({ name: '', url: sv });
      }
      if (!servers.length && String(e.link || '').trim()) servers = [{ name: '', url: e.link }];
      return { number: e.number, customTitle: e.title || '', servers };
    }),
  }));
  return { id: String(w.sid || ''), hub: guessHub(w), type: w.type === 'movie' ? 'movie' : 'series', title: w.title || '', alt_title: w.alt_title || '',
    poster: w.poster || '', backdrop: w.backdrop || '', year: w.year || '', rating: w.rating || '', studio: w.studio || '', genres: w.genres || '',
    classification: w.classification || '', overview: w.overview || '', duration: w.duration || '', download: w.download || '', cast: localCast(w), seasons };
}
function newEpisode(n, title = '', servers = null) {
  const sv = servers ? cleanServers(servers) : [];
  return { number: n, title, link: sv.length ? sv[0].url : '', servers: sv };
}
function localFromFields(f, seasons = null) {
  const typ = f.type === 'movie' ? 'movie' : 'series';
  const hub = HUBS.includes(f.hub) ? f.hub : 'eng';
  if (!seasons || !seasons.length) seasons = [{ number: 1, episodes: [newEpisode(1)] }];
  const cast = Array.isArray(f.cast) ? f.cast : [];
  return { id: uid(), title: f.title || '', type: typ, category: f.category || categoryOf(hub, typ), hub, year: String(f.year ?? ''),
    release_date: String(f.year ?? ''), actors: cast.map(c => c.name).filter(Boolean), cast, overview: f.overview || '', poster: f.poster || '',
    backdrop: f.backdrop || '', rating: String(f.rating ?? ''), language: f.language || '', trailer: '', link_status: '', done: false,
    alt_title: f.alt_title || '', studio: f.studio || '', genres: f.genres || '', classification: f.classification || '', duration: f.duration || '',
    download: f.download || '', seasons };
}
function fromPanel(pw) {
  const seasons = (pw.seasons || []).map(s => {
    const eps = [];
    for (const e of s.episodes || []) eps.push(newEpisode(+e.number || eps.length + 1, pw.type === 'movie' ? '' : (e.title || ''), e.servers));
    return { number: s.number || 1, episodes: eps };
  });
  const w = localFromFields(pw, seasons);
  w.sid = pw.id || '';
  return w;
}

// ====================================================================== قاعدة بيانات الموقع (MySQL)
// المفاتيح وبيانات القاعدة ممكن تيجي من متغيرات البيئة (الأفضل على الاستضافة: متتحفظش في الكود ولا في GitHub) — اللي بتكتبه في الإعدادات بيغلّب عليها
// بيانات قاعدة Aiven الثابتة (الافتراضي الدائم): الاستضافة بتمسح ملف الإعدادات مع كل ريستارت، فالقاعدة لازم تفضل متربوطة من غير ما تتحفظ.
// أي متغير بيئة (DB_HOST / DB_PASSWORD ...) أو قيمة محفوظة من شاشة الإعدادات بتغلّب على القيم دي.
const AIVEN = { host: 'mysql-1da7ab28-captainx-ba19.k.aivencloud.com', port: '13421', user: 'avnadmin', password: 'AVNS_zkNm0a3SqsBHpLMlfjb', name: 'defaultdb' };
const _caFile = require('path').join(__dirname, '..', 'ca.pem');
const _hasCa = (() => { try { return require('fs').statSync(_caFile).size > 0; } catch (_) { return false; } })();
const defaultCfg = () => ({ tmdb_key: process.env.TMDB_KEY || '', google_key: process.env.GOOGLE_API_KEY || '', google_cx: process.env.GOOGLE_CX || '', 
  db_host: process.env.DB_HOST || AIVEN.host, db_port: process.env.DB_PORT || AIVEN.port, db_user: process.env.DB_USER || AIVEN.user,
  db_password: process.env.DB_PASSWORD || AIVEN.password, db_name: process.env.DB_NAME || AIVEN.name,
  db_ssl: process.env.DB_SSL ? process.env.DB_SSL === 'true' : true, db_ca: process.env.DB_CA !== undefined ? process.env.DB_CA : (_hasCa ? _caFile : ''),
  brand: 'V+HUB', accent: '#6d7bff', accent2: '#22d3ee', anim: true, density: '190',
  src_engine: 'auto', src_base: 'https://topcinemaa.vip', src_fast: true, src_workers: '12', src_ua: '', sources: '', src_active: '' });
const BOOLS = new Set(['db_ssl', 'anim', 'src_fast']);

module.exports = { guessHub, categoryOf, localCast, toPanel, newEpisode, localFromFields, fromPanel, defaultCfg, BOOLS };
