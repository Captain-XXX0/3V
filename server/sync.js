// مزامنة «الموقع ← قائمتي»: كل عمل في قاعدة الموقع لازم يكون موجود في قائمتك ومعلّم «منشور».
// - عمل في الموقع وفي قائمتك (نفس الـID أو نفس الاسم والنوع والسنة): بيتربط بس (sid) — مبنلمسش لينكاتك ولا تعديلاتك.
// - عمل في الموقع ومش في قائمتك: بيتضاف لقائمتك بكل حلقاته وسيرفراته وكاستّه ومعلّم منشور.
// - عمل في قائمتك معلّم منشور بس اتمسح من الموقع (أو القاعدة اتغيّرت): بيتفك الربط ويرجع «مش منشور» عشان «نشر الجديد» يرفعه تاني.
// القراءة بتتم بالكامل قبل أي تعديل: لو القاعدة وقعت في النص مفيش حاجة في قائمتك بتتغيّر.
'use strict';
const { SiteError, normText } = require('./util');
const { fromPanel } = require('./panel');
const { store, saveStore, normalizeWork } = require('./store');
const { db: siteDb } = require('./publish');

const yr = v => { const m = String(v ?? '').match(/\d{4}/); return m ? m[0] : ''; };
const titleKeys = w => [...new Set([normText(w.title), normText(w.alt_title || '')].filter(Boolean))];

/** عمل من الموقع ← أنسب عمل في قائمتك (من اللي لسه مش مربوطين)، أو null. نفس منطق SiteDB.findMatch بس في الذاكرة. */
function pickLocal(index, pw) {
  const seen = new Set(), cand = [];
  for (const k of titleKeys(pw)) for (const w of index.get(k) || []) {
    if (seen.has(w)) continue; seen.add(w);
    if ((w.type === 'movie' ? 'movie' : 'series') === pw.type && !w.sid) cand.push(w);
  }
  const y = yr(pw.year);
  return cand.find(w => y && yr(w.year) === y) || cand.find(w => !y || !yr(w.year)) || null;
}

/** بينفّذ المزامنة على قائمة أعمال الموقع (siteWorks بشكل SiteDB.loadAll). بيرجّع إحصائيات. */
function applySync(siteWorks) {
  const now = new Date().toISOString(), byId = new Map(siteWorks.map(p => [p.id, p]));
  const r = { total: siteWorks.length, added: 0, linked: 0, unlinked: 0, already: 0 };
  const claimed = new Set();
  // 1) المربوط أصلاً بنفس الـID: يفضل مربوط، والمربوط بعمل اتمسح من الموقع بيتفك
  for (const w of store.works) {
    if (!w.sid) continue;
    if (byId.has(w.sid) && !claimed.has(w.sid)) { claimed.add(w.sid); if (!w.published_at) w.published_at = now; r.already++; }
    else { delete w.sid; delete w.published_at; r.unlinked++; }        // مسح من الموقع، أو ID مكرر، أو قاعدة جديدة
  }
  // 2) فهرس الأعمال اللي لسه مش مربوطة (بالاسم والاسم البديل)
  const index = new Map();
  for (const w of store.works) if (!w.sid) for (const k of titleKeys(w)) { if (!index.has(k)) index.set(k, []); index.get(k).push(w); }
  const fresh = [];
  for (const pw of siteWorks) {
    if (claimed.has(pw.id)) continue;
    const w = pickLocal(index, pw);
    if (w) { w.sid = pw.id; w.published_at = now; claimed.add(pw.id); r.linked++; continue; }
    const nw = normalizeWork(fromPanel(pw));
    nw.published_at = now; nw.from_site = true;
    fresh.push(nw); claimed.add(pw.id); r.added++;
  }
  // الأعمال اللي جاية من الموقع بتتحط في الآخر (قائمتك الأحدث بتفضل فوق)
  if (fresh.length) store.works.push(...fresh);
  store.settings.site_sync = { at: now, ...r };
  saveStore();
  return r;
}

let inflight = null;
/** مزامنة كاملة من قاعدة الموقع. مزامنتين مع بعض = نفس التنفيذ. d (اختياري): قاعدة جاهزة (للاختبار). */
function syncFromSite(d) {
  if (inflight) return inflight;
  inflight = (async () => {
    const works = await (d || siteDb()).loadAll();       // القراءة كلها قبل أي تعديل
    return applySync(works);
  })().finally(() => { inflight = null; });
  return inflight;
}

/** نفس المزامنة بس مبترميش خطأ: بترجّع { error } — للتشغيل التلقائي (الحفظ/الإقلاع/قبل الاستخراج). */
async function trySync(d) {
  try { return await syncFromSite(d); }
  catch (e) { if (!(e instanceof SiteError)) console.error('sync:', e && e.message); return { error: e instanceof SiteError ? e.message : 'مقدرتش أزامن مع الموقع' }; }
}
const dbConfigured = cfg => !!(cfg && cfg.db_host && cfg.db_host !== '127.0.0.1' && cfg.db_user && cfg.db_password);

module.exports = { applySync, syncFromSite, trySync, pickLocal, dbConfigured };
