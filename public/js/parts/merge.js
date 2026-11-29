// تحويل ودمج نتايج الاستخراج في أعمال القائمة
'use strict';
export const mkEp = n => ({ number: n, title: '', link: '', servers: [] });

/** دمج سيرفرات مستخرجة جوه عمل موجود (بنفس رقم الموسم والحلقة). بيرجّع عدد الحلقات اللي اتحدّثت. */
export function mergeScraped(w, sc, fillMeta = true) {
  let n = 0;
  for (const ss of sc.seasons || []) {
    let s = w.seasons.find(x => x.number === ss.number); if (!s) { s = { number: ss.number, episodes: [] }; w.seasons.push(s); }
    for (const se of ss.episodes || []) {
      if (!(se.servers || []).length) continue;
      let ep = s.episodes.find(x => x.number === se.number); if (!ep) { ep = mkEp(se.number); s.episodes.push(ep); }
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
export const scrapedToWork = sc => ({
  title: sc.title, type: sc.type === 'movie' ? 'movie' : 'series', category: sc.category, year: sc.year || '', overview: sc.overview || '', poster: sc.poster || '',
  rating: sc.rating || '', language: sc.language || '', actors: sc.actors || [], backdrop: sc.backdrop || '', alt_title: sc.alt_title || '', studio: sc.studio || '', genres: sc.genres || '', classification: sc.classification || '', duration: sc.duration || '',
  cast: (sc.cast && sc.cast.length ? sc.cast : (sc.actors || []).map(name => ({ name, role: 'Main', img: '' }))).map(c => ({ name: c.name, role: c.role || 'Main', img: c.img || '' })),
  seasons: (sc.seasons || []).map(s => ({ number: s.number, episodes: (s.episodes || []).map(e => ({ number: e.number, title: e.title || '', link: (e.servers || [])[0]?.url || '', servers: (e.servers || []).map(v => ({ name: v.name || '', url: v.url })) })) })),
});

/** تطبيع اسم للمقارنة (بيشيل الرموز والمسافات) */
export const normT = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** هل العمل ده (نتيجة بحث/تصفح) متضاف قبل كده؟ بيرجّع ملخص العمل من قائمتك (فيه sid لو منشور) */
export function findAdded(works, r) {
  if (!works || !r) return null;
  const yr = v => String(v || '').slice(0, 4), nt = normT(r.title);
  return (r.ext_id && works.find(w => w.ext && w.ext === r.ext_id))
    || (nt && works.find(w => normT(w.title) === nt && (!yr(w.year) || !yr(r.year) || yr(w.year) === yr(r.year)))) || null;
}

/** السيرفرات المطلوبة بس (بترتيبها 1، 2، 3…). picks = Set أو مصفوفة أرقام؛ فاضية = كل السيرفرات. */
export function pickServers(w, picks) {
  const set = new Set([...(picks || [])].map(Number).filter(n => n > 0));
  if (!set.size) return w;
  return { ...w, seasons: (w.seasons || []).map(s => ({ ...s, episodes: (s.episodes || []).map(e => ({ ...e, servers: (e.servers || []).filter((_, i) => set.has(i + 1)) })) })) };
}
export const countServers = w => (w.seasons || []).reduce((n, s) => n + (s.episodes || []).reduce((m, e) => m + (e.servers || []).length, 0), 0);
export const maxServers = w => (w.seasons || []).reduce((n, s) => (s.episodes || []).reduce((m, e) => Math.max(m, (e.servers || []).length), n), 0);
