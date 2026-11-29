// مزودو بيانات الأعمال: TMDB / TVmaze / iTunes / Jikan / Wikipedia + الصور + التعبئة التلقائية
'use strict';
const { Q, httpGet, httpJson } = require('./http');
const { SiteError, normText, stripHtml, pool } = require('./util');
const { categoryOf } = require('./panel');
const TMDB = 'https://api.themoviedb.org/3';
const TMDB_GENRES = { 28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama',
  10751: 'Family', 14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi',
  10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western', 10759: 'Action', 10762: 'Kids', 10765: 'Sci-Fi', 10768: 'War' };
const categoryOf0 = (media, ids, lang) => (ids || []).includes(16) ? (lang === 'ja' ? 'أنمي' : 'كرتون') : (media === 'movie' ? 'فيلم' : 'مسلسل');
const hubOf = (cat, lang = '') => cat === 'أنمي' ? 'anime' : cat === 'كرتون' ? 'cartoon' : lang === 'ar' ? 'arabic' : 'eng';

async function tmdbSearch(q, key) {
  const d = await httpJson(`${TMDB}/search/multi?api_key=${Q(key)}&language=ar-EG&include_adult=false&query=${Q(q)}`);
  const out = [];
  for (const r of d.results || []) {
    if (!['movie', 'tv'].includes(r.media_type)) continue;
    const date = r.release_date || r.first_air_date || '';
    const cat = categoryOf0(r.media_type, r.genre_ids, r.original_language);
    const gen = [];
    for (const g of r.genre_ids || []) { const n = TMDB_GENRES[g]; if (n && !gen.includes(n)) gen.push(n); }
    out.push({
      source: 'tmdb', ext_id: r.id, type: r.media_type === 'movie' ? 'movie' : 'series', title: r.title || r.name || '؟',
      year: date.slice(0, 4), overview: r.overview || '', poster: r.poster_path ? 'https://image.tmdb.org/t/p/w342' + r.poster_path : '',
      category: cat, hub: hubOf(cat, r.original_language), alt_title: r.original_title || r.original_name || '',
      rating: r.vote_average ? r.vote_average.toFixed(1) : '', backdrop: r.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + r.backdrop_path : '',
      genres: gen.join(','), language: r.original_language || '',
    });
  }
  return out;
}
async function tvmazeSearch(q) {
  const d = await httpJson('https://api.tvmaze.com/search/shows?q=' + Q(q));
  return d.map(({ show: s }) => {
    const g = s.genres || [];
    const cat = g.includes('Anime') ? 'أنمي' : s.type === 'Animation' ? 'كرتون' : 'مسلسل';
    const rate = (s.rating || {}).average;
    return { source: 'tvmaze', ext_id: s.id, type: 'series', title: s.name, year: (s.premiered || '').slice(0, 4), overview: stripHtml(s.summary),
      poster: (s.image || {}).medium || '', category: cat, hub: hubOf(cat), genres: g.join(','), rating: rate ? String(rate) : '',
      studio: ((s.network || s.webChannel || {}).name) || '' };
  });
}
async function itunesSearch(q) {
  const d = await httpJson('https://itunes.apple.com/search?media=movie&entity=movie&limit=15&term=' + Q(q));
  return (d.results || []).map(m => {
    const g = m.primaryGenreName || '';
    const cat = g === 'Anime' ? 'أنمي' : 'فيلم';
    return { source: 'itunes', ext_id: m.trackId, type: 'movie', title: m.trackName || '؟', year: (m.releaseDate || '').slice(0, 4),
      overview: m.longDescription || '', poster: (m.artworkUrl100 || '').replace('100x100', '300x300'), category: cat, hub: hubOf(cat),
      genres: g && g !== 'Anime' ? g : '', classification: m.contentAdvisoryRating || '' };
  });
}
async function jikanSearch(q) {
  const d = await httpJson('https://api.jikan.moe/v4/anime?limit=8&sfw=true&q=' + Q(q));
  return (d.data || []).map(a => {
    const year = a.year || ((a.aired || {}).from || '').slice(0, 4) || '';
    const studios = a.studios && a.studios.length ? a.studios : [{}];
    return { source: 'jikan', ext_id: a.mal_id, type: a.type === 'Movie' ? 'movie' : 'series', title: a.title_english || a.title,
      alt_title: a.title_japanese || a.title || '', year: String(year), overview: a.synopsis || '',
      poster: (((a.images || {}).jpg) || {}).large_image_url || '', category: 'أنمي', hub: 'anime',
      genres: [...new Set((a.genres || []).map(g => g.name))].join(','), rating: a.score ? a.score.toFixed(1) : '',
      studio: studios[0].name || '', classification: String(a.rating || '').split(' - ')[0].trim() };
  });
}
async function wikiSearchAr(q) {
  if (!/[\u0600-\u06FF]/.test(q)) return [];
  const u = 'https://ar.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrlimit=8&prop=pageimages|extracts' +
    '&piprop=thumbnail&pithumbsize=342&exintro=1&explaintext=1&exchars=500&origin=*&gsrsearch=' + Q(q + ' فيلم OR مسلسل OR أنمي');
  const d = await httpJson(u);
  const pages = Object.values(((d.query || {}).pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.map(p => {
    const ex = p.extract || '';
    const m = ex.match(/\b(19|20)\d{2}\b/);
    return { source: 'wikipedia', ext_id: p.pageid, type: 'series', title: (p.title || '').replace(/\s*\(.*?\)\s*$/, ''), year: m ? m[0] : '',
      overview: ex, poster: (p.thumbnail || {}).source || '', category: 'مسلسل', hub: 'arabic', genres: '' };
  });
}
function dedupe(rs) {
  const seen = new Set(), out = [];
  for (const r of rs) { const k = `${normText(r.title)}|${r.year}|${r.type}`; if (!seen.has(k)) { seen.add(k); out.push(r); } }
  return out;
}
async function searchAll(q, tmdbKey = '') {
  q = String(q ?? '').trim().slice(0, 100);
  if (q.length < 2) return { results: [], errors: [] };
  const jobs = [['TVmaze', () => tvmazeSearch(q)], ['iTunes', () => itunesSearch(q)], ['Jikan', () => jikanSearch(q)], ['Wikipedia', () => wikiSearchAr(q)]];
  if (tmdbKey) jobs.unshift(['TMDB', () => tmdbSearch(q, tmdbKey)]);
  const settled = await Promise.allSettled(jobs.map(([, f]) => f()));
  const results = [], errors = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') results.push(...s.value);
    else errors.push(`${jobs[i][0]}: ${String(s.reason?.message || s.reason).split(tmdbKey || '\0').join('***').slice(0, 120)}`);
  });
  return { results: dedupe(results).slice(0, 60), errors };
}
async function seasonsOf(source, extId, tmdbKey = '') {
  extId = String(extId ?? '');
  if (source === 'tmdb' && tmdbKey && /^\d+$/.test(extId)) {
    const d = await httpJson(`${TMDB}/tv/${extId}?api_key=${Q(tmdbKey)}&language=ar-EG`);
    const seasons = (d.seasons || []).filter(s => s.season_number);
    // المواسم بتتجاب بالتوازي (4 مع بعض) بدل واحد ورا التاني
    const out = await pool(seasons, 4, async s => {
      let eps = [];
      try {
        const sd = await httpJson(`${TMDB}/tv/${extId}/season/${s.season_number}?api_key=${Q(tmdbKey)}&language=ar-EG`);
        for (const e of sd.episodes || []) {
          const nm = (e.name || '').trim();
          eps.push({ number: e.episode_number, title: /^(episode|الحلقة|حلقة)\s*\d+$/i.test(nm) ? '' : nm });
        }
      } catch (_) { /* هنستخدم عدد الحلقات */ }
      if (!eps.length) eps = Array.from({ length: s.episode_count || 1 }, (_, i) => ({ number: i + 1, title: '' }));
      return { number: s.season_number, episodes: eps };
    });
    return out;
  }
  if (source === 'tvmaze' && /^\d+$/.test(extId)) {
    const by = {};
    for (const e of await httpJson(`https://api.tvmaze.com/shows/${extId}/episodes`))
      if (e.number != null) (by[e.season] = by[e.season] || []).push({ number: e.number, title: e.name || '' });
    return Object.keys(by).map(Number).sort((a, b) => a - b).map(n => ({ number: n, episodes: by[n] }));
  }
  return [];
}

// Jikan بيحدّ الطلبات (429): نعيد المحاولة مرتين بعد انتظار قصير بدل ما نبلع الفشل ونسيب الكاست فاضي
async function jikanJson(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await httpJson(url); }
    catch (e) { last = e; if (!/HTTP (429|5\d\d)|timeout|aborted|fetch failed/i.test(String(e && e.message))) throw e; await new Promise(r => setTimeout(r, 900 * (i + 1))); }
  }
  throw last;
}

// ====================================================================== تفاصيل كاملة (استوديو / مدة / عمري / كاست بالصور)
const fmtDur = m => { m = Math.round(+m || 0); if (!m) return ''; const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h ${r}m`.replace(/ 0m$/, '') : `${r}m`; };
async function detailsOf(source, extId, type, tmdbKey = '') {
  extId = String(extId ?? ''); const out = {};
  if (source === 'tmdb' && tmdbKey && /^\d+$/.test(extId)) {
    const kind = type === 'movie' ? 'movie' : 'tv';
    const extra = kind === 'movie' ? 'credits,release_dates' : 'credits,content_ratings';
    const d = await httpJson(`${TMDB}/${kind}/${extId}?api_key=${Q(tmdbKey)}&language=en-US&append_to_response=${extra}`);
    out.alt_title = d.original_title || d.original_name || '';
    if (d.title || d.name) out.en_title = d.title || d.name;
    out.rating = d.vote_average ? d.vote_average.toFixed(1) : '';
    out.genres = [...new Set((d.genres || []).map(g => g.name))].join(',');
    out.language = d.original_language || '';
    out.category = categoryOf0(kind === 'movie' ? 'movie' : 'tv', (d.genres || []).map(g => g.id), out.language);
    out.hub = hubOf(out.category, out.language);
    if (d.backdrop_path) out.backdrop = 'https://image.tmdb.org/t/p/w780' + d.backdrop_path;
    if (d.poster_path) out.poster = 'https://image.tmdb.org/t/p/w342' + d.poster_path;
    const companies = (d.production_companies || []).map(c => c.name).filter(Boolean);
    out.studio = kind === 'tv' ? ((d.networks || [])[0]?.name || companies[0] || '') : companies.slice(0, 2).join(' / ');
    out.duration = fmtDur(kind === 'movie' ? d.runtime : ((d.episode_run_time || [])[0] || (d.last_episode_to_air || {}).runtime));
    if (kind === 'movie') {
      const rs = (d.release_dates || {}).results || [];
      const pick = ['US', 'GB', 'EG'].map(c => rs.find(r => r.iso_3166_1 === c)).filter(Boolean);
      for (const r of pick.concat(rs)) { const c = (r.release_dates || []).map(x => x.certification).find(Boolean); if (c) { out.classification = c; break; } }
    } else {
      const rs = (d.content_ratings || {}).results || [];
      const r = ['US', 'GB', 'EG'].map(c => rs.find(x => x.iso_3166_1 === c && x.rating)).find(Boolean) || rs.find(x => x.rating);
      if (r) out.classification = r.rating;
    }
    out.cast = ((d.credits || {}).cast || []).slice(0, 12).map((c, i) => ({
      name: c.name, role: c.character ? String(c.character).split('/')[0].trim() : (i < 4 ? 'Main' : 'Support'),
      img: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : '' }));
    return out;
  }
  if (source === 'tvmaze' && /^\d+$/.test(extId)) {
    const d = await httpJson(`https://api.tvmaze.com/shows/${extId}?embed=cast`);
    out.studio = ((d.network || d.webChannel || {}).name) || '';
    out.duration = fmtDur(d.averageRuntime || d.runtime);
    out.cast = (((d._embedded || {}).cast) || []).slice(0, 12).map(c => ({ name: (c.person || {}).name || '', role: (c.character || {}).name || 'Main', img: ((c.person || {}).image || {}).medium || '' })).filter(c => c.name);
    return out;
  }
  if (source === 'jikan' && /^\d+$/.test(extId)) {
    // الاتنين بالتوازي ومع إعادة محاولة (Jikan بيرفض لو الطلبات اتسرّعت) — فشل واحد فيهم مبيبوّظش التاني
    const [full, chars] = await Promise.allSettled([jikanJson(`https://api.jikan.moe/v4/anime/${extId}/full`), jikanJson(`https://api.jikan.moe/v4/anime/${extId}/characters`)]);
    const d = full.status === 'fulfilled' ? (full.value.data || {}) : {};
    out.duration = String(d.duration || '').replace(/\s*per ep/i, '').replace(/ min.*/i, 'm').replace(/ hr\.? /i, 'h ');
    const ch = chars.status === 'fulfilled' ? (chars.value.data || []) : [];
    out.cast = ch.slice(0, 12).map(c => ({ name: (c.character || {}).name || '', role: c.role || 'Main', img: (((c.character || {}).images || {}).jpg || {}).image_url || '' })).filter(c => c.name);
    if (!out.cast.length && chars.status === 'rejected' && full.status === 'rejected') throw chars.reason;
    return out;
  }
  return out;
}

// ====================================================================== الكاست (مع بدائل لو المصدر الأول فشل أو رجّع فاضي)
const hasCast = w => (w.cast || []).some(c => c && String(c.name || '').trim());
// دمج الكاست الجديد في الموجود من غير ما نمسح شغل المستخدم: لو عنده صور سيبه، ولو أسماء بس كمّلها بالصور
function mergeCast(cur, fresh) {
  cur = (cur || []).filter(c => c && String(c.name || '').trim());
  fresh = (fresh || []).filter(c => c && String(c.name || '').trim());
  if (!fresh.length) return cur;
  if (!cur.length) return fresh;
  if (cur.some(c => c.img)) return cur;
  const by = new Map(fresh.map(c => [normText(c.name), c]));
  const out = cur.map(c => { const f = by.get(normText(c.name)); return f ? { ...c, img: c.img || f.img || '', role: c.role && c.role !== 'Main' ? c.role : (f.role || c.role || 'Main') } : c; });
  return out.some(c => c.img) ? out : fresh;
}
const friendlyErr = e => {
  const m = String((e && e.message) || e || '');
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network|socket/i.test(m)) return 'مفيش اتصال بالإنترنت أو المصدر مش بيرد';
  if (/timeout|aborted/i.test(m)) return 'المصدر اتأخر في الرد';
  if (/HTTP 401|HTTP 403/.test(m)) return 'مفتاح TMDB غلط أو منتهي — راجع الإعدادات';
  if (/HTTP 429/.test(m)) return 'المصدر مزحوم (حد الطلبات) — جرّب بعد دقيقة';
  return m.slice(0, 100);
};
/**
 * بيدوّر على كاست لعمل: المصدر المحفوظ (src_ref) الأول، وبعدين بحث بالاسم (العربي والأصلي) في TMDB / TVmaze / Jikan.
 * بيجرّب أحسن 4 مرشحين بالترتيب لحد ما يلاقي كاست. بيرجّع { cast, source } (cast فاضي لو ملقاش).
 */
async function findCast(w, key = '', hint = null) {
  const tried = new Set(); let lastErr = null;
  const attempt = async (source, extId, type) => {
    const k = source + ':' + extId; if (tried.has(k)) return [];
    tried.add(k);
    try { return (await detailsOf(source, extId, type, key)).cast || []; } catch (e) { lastErr = e; return []; }
  };
  hint = hint || w.src_ref || null;
  if (hint && hint.source && hint.ext_id) {
    const c = await attempt(hint.source, hint.ext_id, hint.type || w.type);
    if (c.length) return { cast: c, source: hint.source };
  }
  const yr = String(w.year || ''), anime = w.hub === 'anime';
  const rank = r => (r.type === w.type ? 0 : 20) + (yr && r.year === yr ? 0 : 6) + (anime && r.source === 'jikan' ? 0 : r.source === 'tmdb' ? 1 : r.source === 'tvmaze' ? 2 : r.source === 'jikan' ? 3 : 9);
  const names = [...new Set([w.title, w.alt_title].map(x => String(x || '').trim()).filter(x => x.length >= 2))];
  for (const q of names) {
    // بحث مباشر في كل مصدر (من غير dedupe: نفس الاسم في TMDB وTVmaze لازم يفضلوا الاتنين كمرشحين)
    const jobs = [tvmazeSearch(q)];
    if (key) jobs.unshift(tmdbSearch(q.slice(0, 100), key));
    if (anime || w.category === 'أنمي') jobs.push(jikanSearch(q));
    const settled = await Promise.allSettled(jobs), rs = [];
    for (const x of settled) { if (x.status === 'fulfilled') rs.push(...x.value); else lastErr = x.reason; }
    for (const r of rs.sort((x, y) => rank(x) - rank(y)).slice(0, 4)) {
      const c = await attempt(r.source, r.ext_id, r.type || w.type);
      if (c.length) return { cast: c, source: r.source };
    }
  }
  return { cast: [], source: '', error: lastErr ? friendlyErr(lastErr) : '' };
}

// تعبئة تلقائية لأي عمل ناقص (بتتنده عند الإضافة / الفتح / النشر) — بتملّي الفاضي بس ومبتمسحش حاجة
// enrich_v2 = اتعبّى بنجاح فعلاً. لو فشل (إنترنت / حد الطلبات / مفيش نتيجة) بنسجّل enrich_try ونعيد المحاولة بعد شوية بدل ما نبلّم العمل "خلصان" للأبد.
const ENRICH_FIELDS = ['alt_title', 'rating', 'genres', 'studio', 'duration', 'classification'];
const RETRY_MS = 5 * 60_000;
const needsEnrich = w => ENRICH_FIELDS.some(k => !String(w[k] ?? '').trim()) || !String(w.backdrop || '').trim() || w.backdrop === w.poster || !(w.cast || []).some(c => c && c.name && c.img);
const enrichDue = w => (!w.enrich_v2 || !hasCast(w)) && !(w.enrich_try && Date.now() - w.enrich_try < RETRY_MS);
async function enrichWork(w, hint = null, key = '', cfgx = null) {
  if (!w || !String(w.title || '').trim()) return false;
  const fresh = !w.enrich_v2;
  try {
    hint = hint || w.src_ref || null;
    let src = hint && hint.source && hint.ext_id ? { source: hint.source, ext_id: hint.ext_id, type: hint.type || w.type } : null;
    if (!src) {
      // نفس النوع أولاً، ولو مفيش نجرّب أي نوع (أعمال قديمة كتير متسجلة "مسلسل" وهي فيلم)
      const pickFrom = rs => {
        const yr = String(w.year || '');
        const pick = list => list.find(r => r.source === 'tmdb' && (!yr || r.year === yr)) || list.find(r => r.source === 'tmdb') || list.find(r => !yr || r.year === yr) || list[0];
        return pick(rs.filter(r => r.type === w.type)) || pick(rs.filter(r => !yr || r.year === yr));
      };
      for (const q of [w.title, w.alt_title]) {
        if (!q || String(q).trim().length < 2) continue;
        let r = key ? pickFrom(await tmdbSearch(String(q).slice(0, 100), key).catch(() => [])) : null;
        if (!r) r = pickFrom((await searchAll(q, key)).results);
        if (r) { src = r; break; }
      }
    }
    let dt = {};
    if (src) dt = await detailsOf(src.source, src.ext_id, src.type || w.type, key);
    let cast = dt.cast || [];
    if (!cast.length) cast = (await findCast(w, key, null)).cast;       // بدائل لو المصدر الأول مرجّعش كاست
    if (!src && !cast.length) { w.enrich_try = Date.now(); return false; }
    // القسم: كرتون/أنمي بدل أجنبي (لو القسم لسه الافتراضي)
    if (dt.hub && dt.hub !== 'eng' && (!w.hub || w.hub === 'eng')) { w.hub = dt.hub; w.category = dt.category || categoryOf(dt.hub, w.type); }
    if (dt.language && !String(w.language || '').trim()) w.language = dt.language;
    // البانر: لو فاضي أو نفس البوستر، أو أول مرة بنكمّل العمل → بانر TMDB الأفقي الحقيقي
    if (dt.backdrop && (fresh || !String(w.backdrop || '').trim() || w.backdrop === w.poster)) w.backdrop = dt.backdrop;
    if (dt.poster && !String(w.poster || '').trim()) w.poster = dt.poster;
    for (const k of ENRICH_FIELDS) if (dt[k] && !String(w[k] ?? '').trim()) w[k] = String(dt[k]);
    if (cast.length) {
      w.cast = mergeCast(w.cast, cast.map(c => ({ name: c.name, role: c.role || 'Main', img: c.img || '' })));
      w.actors = w.cast.map(c => c.name).filter(Boolean);
    }
    if (hasCast(w)) await fillCastImages(w.cast, { tmdb_key: key, ...(cfgx || {}) });
    if (src) w.enrich_v2 = true;
    if (cast.length) delete w.enrich_try; else w.enrich_try = Date.now();
    return true;
  } catch (e) { console.error('enrich:', e.message); w.enrich_try = Date.now(); return false; }
}


// ====================================================================== صور الكاست (TMDB ← IMDb ← Google ← Wikipedia)
const personCache = new Map();                      // الاسم -> { url, t }  (النتيجة الفاضية بتتحفظ 10 دقايق عشان منعيدش الطلبات)
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms).unref())]);
const tmdbPerson = async (name, cfg) => {
  if (!cfg.tmdb_key) return '';
  const d = await httpJson(`${TMDB}/search/person?api_key=${Q(cfg.tmdb_key)}&language=en-US&include_adult=false&query=${Q(name)}`);
  const n = normText(name), list = (d.results || []).filter(x => x.profile_path);
  const hit = list.find(x => normText(x.name) === n) || (list[0] && list[0].known_for_department === 'Acting' ? list[0] : null) || list[0];
  return hit ? 'https://image.tmdb.org/t/p/w185' + hit.profile_path : '';
};
const imdbPerson = async name => {
  const t = normText(name).replace(/[^a-z0-9 ]/g, '').trim();
  if (!t) return '';
  const d = await httpJson(`https://v2.sg.media-imdb.com/suggestion/${t[0]}/${Q(t.replace(/ /g, '_')).slice(0, 60)}.json`);
  const people = (d.d || []).filter(x => String(x.id || '').startsWith('nm') && (x.i || {}).imageUrl);
  const hit = people.find(x => normText(x.l) === normText(name)) || people[0];
  return hit ? hit.i.imageUrl.replace(/\._V1_.*\.(jpg|png)$/i, '._V1_UX200_.$1') : '';
};
const googlePerson = async (name, cfg) => {
  if (!cfg.google_key || !cfg.google_cx) return '';
  const d = await httpJson(`https://www.googleapis.com/customsearch/v1?key=${Q(cfg.google_key)}&cx=${Q(cfg.google_cx)}&searchType=image&num=3&imgType=face&q=${Q(name + ' actor')}`);
  const it = (d.items || []).find(x => /^https:/.test(x.link || ''));
  return it ? it.link : '';
};
const wikiPerson = async name => {
  const lang = /[\u0600-\u06FF]/.test(name) ? 'ar' : 'en';
  const d = await httpJson(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${Q(lang === 'en' ? name + ' actor' : name)}&gsrlimit=1&prop=pageimages&piprop=thumbnail&pithumbsize=300`);
  const pg = Object.values((d.query || {}).pages || {})[0];
  return pg && pg.thumbnail ? pg.thumbnail.source : '';
};
async function personImage(name, cfg) {
  name = String(name || '').trim(); if (name.length < 2) return '';
  const c = personCache.get(name);
  if (c && (c.url || Date.now() - c.t < 600_000)) return c.url;
  let url = '';
  for (const fn of [tmdbPerson, imdbPerson, googlePerson, wikiPerson]) {
    try { url = await withTimeout(fn(name, cfg), 7000); } catch (_) { url = ''; }
    if (url) break;
  }
  personCache.set(name, { url, t: Date.now() });
  return url;
}
/** بيملّي صور الممثلين الناقصة (أول 15 اسم) — بيعدّل المصفوفة مباشرة وبيرجّع عدد اللي لقاله صورة */
async function fillCastImages(cast, cfg = {}) {
  const todo = (cast || []).filter(c => c && String(c.name || '').trim() && !String(c.img || '').trim()).slice(0, 15);
  let filled = 0, i = 0;
  const worker = async () => { while (i < todo.length) { const c = todo[i++]; const u = await personImage(c.name, cfg); if (u) { c.img = u; filled++; } } };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
  return filled;
}

// ====================================================================== بحث صور
async function imdbImages(q) {
  const t = normText(q).replace(/[^a-z0-9 ]/g, '').trim();
  if (!t) throw new SiteError('IMDb بيدعم الأسماء الإنجليزي بس');
  const d = await httpJson(`https://v2.sg.media-imdb.com/suggestion/${t[0]}/${Q(t.replace(/ /g, '_')).slice(0, 60)}.json`);
  const out = [];
  for (const x of d.d || []) {
    const img = (x.i || {}).imageUrl;
    if (img) out.push({ url: img.replace(/\._V1_.*\.(jpg|png)$/i, '._V1_UX600_.$1'), thumb: img,
      title: (x.l || '') + (x.y ? ` (${x.y})` : ''), source: 'IMDb' });
  }
  return out;
}
async function googleImages(q, key, cx) {
  const d = await httpJson(`https://www.googleapis.com/customsearch/v1?key=${Q(key)}&cx=${Q(cx)}&searchType=image&num=10&q=${Q(q + ' poster')}`);
  return (d.items || []).map(x => ({ url: x.link, thumb: (x.image || {}).thumbnailLink || x.link, title: x.title || '', source: 'Google' }));
}
async function tmdbImages(q, key) {
  const d = await httpJson(`${TMDB}/search/multi?api_key=${Q(key)}&language=ar-EG&include_adult=false&query=${Q(q)}`);
  const out = [];
  for (const r of d.results || []) {
    const t = r.title || r.name || '';
    if (r.poster_path) out.push({ url: 'https://image.tmdb.org/t/p/w780' + r.poster_path, thumb: 'https://image.tmdb.org/t/p/w185' + r.poster_path, title: t + ' (بوستر)', source: 'TMDB' });
    if (r.backdrop_path) out.push({ url: 'https://image.tmdb.org/t/p/w1280' + r.backdrop_path, thumb: 'https://image.tmdb.org/t/p/w300' + r.backdrop_path, title: t + ' (بانر)', source: 'TMDB' });
  }
  return out;
}
async function searchImages(q, cfg, source = 'all') {
  q = String(q ?? '').trim().slice(0, 100);
  if (q.length < 2) return { images: [], errors: [] };
  const jobs = [];
  if (source === 'google') {
    if (!cfg.google_key || !cfg.google_cx) throw new SiteError('بحث Google محتاج Google API key و CX من الإعدادات');
    jobs.push(['Google', () => googleImages(q, cfg.google_key, cfg.google_cx)]);
  } else if (source === 'pinterest') jobs.push(['Pinterest', () => pinterestImages(q)]);
  else {
    jobs.push(['IMDb', () => imdbImages(q)]);
    if (cfg.tmdb_key) jobs.push(['TMDB', () => tmdbImages(q, cfg.tmdb_key)]);
  }
  const settled = await Promise.allSettled(jobs.map(([, f]) => f()));
  const images = [], errors = [];
  settled.forEach((x, i) => {
    if (x.status === 'fulfilled') images.push(...x.value);
    else errors.push(`${jobs[i][0]}: ${String(x.reason?.message || x.reason).replace(cfg.google_key || '\0', '***').slice(0, 160)}`);
  });
  return { images: images.filter(i => /^https?:/.test(i.url)).slice(0, 60), errors };
}

async function pinterestImages(q) {
  const r = await httpGet('https://www.pinterest.com/search/pins/?q=' + Q(q), { timeout: 20000, maxBytes: 4 * 1024 * 1024,
    headers: { 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
  if (r.status !== 200) throw new SiteError('Pinterest رجّع كود ' + r.status);
  const html = r.body.toString('utf8').replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
  const seen = new Map();
  for (const m of html.matchAll(/https:\/\/i\.pinimg\.com\/(?:\d+x|originals)\/((?:[0-9a-f]{2}\/){3}[0-9a-f]+\.(?:jpg|png|webp))/gi)) {
    if (!seen.has(m[1])) seen.set(m[1], { url: 'https://i.pinimg.com/736x/' + m[1], thumb: 'https://i.pinimg.com/236x/' + m[1], title: 'Pinterest', source: 'Pinterest' });
  }
  if (!seen.size) throw new SiteError('Pinterest ما رجّعش صور (ممكن بيطلب تسجيل دخول أو حجب السيرفر) — جرّب Google');
  return [...seen.values()].slice(0, 40);
}

module.exports = { TMDB, TMDB_GENRES, categoryOf0, hubOf, tmdbSearch, tvmazeSearch, itunesSearch, jikanSearch, wikiSearchAr, dedupe, searchAll, seasonsOf, fmtDur, detailsOf, ENRICH_FIELDS, needsEnrich, enrichDue, enrichWork, findCast, mergeCast, hasCast, fillCastImages, personImage, imdbImages, googleImages, tmdbImages, searchImages, pinterestImages };
