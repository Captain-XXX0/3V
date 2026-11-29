// إضافة/دمج نتايج الاستخراج في قائمتك (نفس منطق الواجهة بس على السيرفر عشان المهام الجماعية تشتغل لوحدها)
'use strict';
const { HUBS, normText } = require('./util');
const { store, saveStore, normalizeWork } = require('./store');

// توحيد الاسم: حروف عربي موحّدة (أ/إ/آ=ا، ة=ه، ى=ي) وتشكيل وفواصل مشيلين — «الحلقة» و«الحلقه» نفس الاسم
const normT = s => normText(s).replace(/[^\p{L}\p{N}]+/gu, '');
const yr = v => String(v || '').slice(0, 4);

/** السيرفرات المطلوبة بس (بترتيبها 1، 2، 3…). picks فاضية = كل السيرفرات. */
function pickServers(w, picks) {
  const set = new Set((Array.isArray(picks) ? picks : []).map(Number).filter(n => n > 0));
  if (!set.size) return w;
  return { ...w, seasons: (w.seasons || []).map(s => ({ ...s, episodes: (s.episodes || []).map(e => ({ ...e, servers: (e.servers || []).filter((_, i) => set.has(i + 1)) })) })) };
}
const hasServers = w => (w.seasons || []).some(s => (s.episodes || []).some(e => (e.servers || []).length));

const scrapedToWork = sc => ({
  title: sc.title, type: sc.type === 'movie' ? 'movie' : 'series', category: sc.category, year: sc.year || '', overview: sc.overview || '', poster: sc.poster || '',
  rating: sc.rating || '', language: sc.language || '', actors: sc.actors || [], backdrop: sc.backdrop || '', alt_title: sc.alt_title || '', studio: sc.studio || '', genres: sc.genres || '', classification: sc.classification || '', duration: sc.duration || '',
  cast: (sc.cast && sc.cast.length ? sc.cast : (sc.actors || []).map(name => ({ name, role: 'Main', img: '' }))).map(c => ({ name: c.name, role: c.role || 'Main', img: c.img || '' })),
  seasons: (sc.seasons || []).map(s => ({ number: s.number, episodes: (s.episodes || []).map(e => ({ number: e.number, title: e.title || '', link: (e.servers || [])[0] && e.servers[0].url || '', servers: (e.servers || []).map(v => ({ name: v.name || '', url: v.url })) })) })),
});

/** دمج سيرفرات مستخرجة جوه عمل موجود (بنفس رقم الموسم والحلقة). بيرجّع عدد الحلقات اللي اتحدّثت. */
function mergeScraped(w, sc, fillMeta = true) {
  let n = 0;
  for (const ss of sc.seasons || []) {
    let s = w.seasons.find(x => x.number === ss.number); if (!s) { s = { number: ss.number, episodes: [] }; w.seasons.push(s); }
    for (const se of ss.episodes || []) {
      if (!(se.servers || []).length) continue;
      let ep = s.episodes.find(x => x.number === se.number); if (!ep) { ep = { number: se.number, title: '', link: '', servers: [] }; s.episodes.push(ep); }
      ep.servers = se.servers.map(v => ({ name: v.name || '', url: v.url })); ep.link = ep.servers[0].url; ep.link_status = '';
      if (se.title && !ep.title) ep.title = se.title; n++;
    }
    s.episodes.sort((a, b) => a.number - b.number);
  }
  w.seasons.sort((a, b) => a.number - b.number);
  if (fillMeta) {
    for (const k of ['poster', 'overview', 'year', 'rating', 'language']) if (sc[k] && !w[k]) w[k] = String(sc[k]);
    if (!(w.cast || []).length && (sc.actors || []).length) { w.cast = sc.actors.map(name => ({ name, role: 'Main', img: '' })); w.actors = sc.actors; }
  }
  return n;
}

/** هل نتيجة (بحث/تصفح) متضافة قبل كده في قائمتك (والقائمة فيها أعمال الموقع كمان بعد المزامنة)؟ بتقارن الاسم والاسم البديل. */
function findAdded(r) {
  if (!r) return null;
  const nt = normT(r.title);
  return (r.ext_id && store.works.find(w => w.scrape_ext && w.scrape_ext === r.ext_id))
    || (nt && store.works.find(w => (normT(w.title) === nt || (w.alt_title && normT(w.alt_title) === nt)) && (!yr(w.year) || !yr(r.year) || yr(w.year) === yr(r.year)))) || null;
}

/** بيضيف العمل لقائمتك أو بيحدّث الموجود (نفس رابط المصدر أو نفس الاسم والنوع). hub: قسم إجباري (اختياري). */
function addScraped(sc, ref, { hub } = {}) {
  const work = scrapedToWork(sc);
  if (ref && ref.ext_id) { work.scrape_ext = ref.ext_id; work.scrape_src = ref.source || ''; }
  if (hub && HUBS.includes(hub)) work.hub = hub;
  const w = normalizeWork({ ...work, id: undefined });
  const nt = normText(w.title);
  const dup = (w.scrape_ext && store.works.find(x => x.scrape_ext === w.scrape_ext))
    || store.works.find(x => nt && normText(x.title) === nt && x.type === w.type && (!yr(x.year) || !yr(w.year) || yr(x.year) === yr(w.year)));
  if (dup) {
    const merged = mergeScraped(dup, sc);
    if (w.scrape_ext && !dup.scrape_ext) { dup.scrape_ext = w.scrape_ext; dup.scrape_src = w.scrape_src; }
    if (hub && HUBS.includes(hub)) dup.hub = hub;
    dup.rev = (+dup.rev || 0) + 1; saveStore();
    return { work: dup, duplicate: true, merged };
  }
  store.works.unshift(w); saveStore();
  return { work: w, duplicate: false, merged: 0 };
}

module.exports = { pickServers, hasServers, scrapedToWork, mergeScraped, findAdded, addScraped };
