'use strict';
const express = require('express');
const { SiteError, normalizeUrl, extractUrls, normText } = require('../util');
const { searchAll, detailsOf, seasonsOf, searchImages, enrichWork, enrichDue, findCast, mergeCast, fillCastImages } = require('../providers');
const { checkUrls, checkWorkLinks } = require('../links');
const { localFromFields } = require('../panel');
const { buildSql } = require('../sitedb');
const { store, saveStore, getCfg, normalizeWork, summary, findWork } = require('../store');
const { wrap } = require('../wrap');

const router = express.Router();
const touch = w => { w.rev = (+w.rev || 0) + 1; return w; };   // رقم تعديل: بيكشف التعديل من تابين (آخر كتابة مش بتمسح التانية بصمت)
const need = id => { const w = findWork(id); if (!w) throw new SiteError('العمل مش موجود'); return w; };

// ---- بحث وبيانات خارجية
router.get('/search', wrap(async (req, res) => res.json(await searchAll(req.query.q, getCfg().tmdb_key))));
router.get('/details', wrap(async (req, res) => res.json(await detailsOf(req.query.source, req.query.id, req.query.type, getCfg().tmdb_key))));
router.get('/seasons', wrap(async (req, res) => res.json({ seasons: await seasonsOf(req.query.source, req.query.id, getCfg().tmdb_key) })));
router.get('/images', wrap(async (req, res) => res.json(await searchImages(req.query.q, getCfg(), req.query.source))));
// جلب الكاست يدوي (زرار في تبويب الكاست + احتياطي لـ«بيانات تلقائية»): بيدوّر بالاسم في أكتر من مصدر ويدمج من غير ما يمسح اللي عندك
router.post('/cast-fill', wrap(async (req, res) => {
  const b = (req.body || {}).work || {};
  if (!String(b.title || '').trim() && !String(b.alt_title || '').trim()) throw new SiteError('اكتب اسم العمل الأول');
  const w = { title: b.title, alt_title: b.alt_title, type: b.type === 'movie' ? 'movie' : 'series', year: b.year, hub: b.hub, src_ref: b.src_ref };
  const r = await findCast(w, getCfg().tmdb_key, b.hint || null);
  const cast = mergeCast(Array.isArray(b.cast) ? b.cast : [], r.cast).map(c => ({ name: c.name, role: c.role || 'Main', img: c.img || '' }));
  const filled = await fillCastImages(cast, getCfg());                      // صور الناقص: TMDB ← IMDb ← Google ← Wikipedia
  res.json({ cast, actors: cast.map(c => c.name).filter(Boolean), source: r.source, found: r.cast.length, filled, withImg: cast.filter(c => c.img).length, error: r.error || '' });
}));
router.post('/check-urls', wrap(async (req, res) => res.json(await checkUrls(((req.body || {}).urls || []).slice(0, 200).map(normalizeUrl)))));
router.post('/parse-links', wrap((req, res) => res.json({ urls: extractUrls((req.body || {}).text) })));

// ---- قائمتي (محلي)
router.get('/works', wrap((req, res) => res.json(store.works.map(summary))));
router.get('/works/:id', wrap((req, res) => res.json(need(req.params.id))));
// تعبئة تلقائية في الخلفية (المحرر بيفتح فورًا وبعدين بينده ده)
router.post('/works/:id/enrich', wrap(async (req, res) => {
  const w = need(req.params.id);
  if (enrichDue(w)) { await enrichWork(w, null, getCfg().tmdb_key, getCfg()); touch(w); saveStore(); }
  res.json({ work: w });
}));
router.post('/works', wrap(async (req, res) => {
  const b = req.body || {};
  const w = normalizeWork(b.fromResult ? localFromFields(b.fromResult, b.seasons) : { ...(b.work || {}), id: undefined });
  if (!String(w.title).trim()) throw new SiteError('اسم العمل مطلوب');
  // نفس العمل = نفس رابط المصدر، أو نفس الاسم والنوع (والسنة لو الاتنين عندهم سنة) — قبل كده اختلاف السنة الفاضية كان بيعمل نسخة جديدة
  const yr = v => String(v || '').slice(0, 4), nt = normText(w.title);
  const dup = (w.scrape_ext && store.works.find(x => x.scrape_ext === w.scrape_ext))
    || store.works.find(x => nt && normText(x.title) === nt && x.type === w.type && (!yr(x.year) || !yr(w.year) || yr(x.year) === yr(w.year)));
  if (dup) return res.json({ id: dup.id, duplicate: true, sid: dup.sid || '' });
  if (b.fromResult && b.fromResult.source && b.fromResult.ext_id) w.src_ref = { source: b.fromResult.source, ext_id: b.fromResult.ext_id, type: b.fromResult.type || w.type };
  store.works.unshift(w); saveStore(); res.json({ id: w.id });
}));
router.put('/works/:id', wrap((req, res) => {
  const i = store.works.findIndex(x => x.id === req.params.id);
  if (i < 0) throw new SiteError('العمل مش موجود');
  const cur = store.works[i], b = req.body || {};
  if (b.rev !== undefined && (+b.rev || 0) !== (+cur.rev || 0))
    return res.status(409).json({ error: 'العمل ده اتعدّل من تاب أو جهاز تاني — حدّث الصفحة الأول عشان متضيّعش تعديلات', conflict: true });
  store.works[i] = touch(normalizeWork({ ...cur, ...b, id: req.params.id, rev: cur.rev }));
  saveStore(); res.json({ ok: true, work: store.works[i] });
}));
router.delete('/works/:id', wrap((req, res) => {
  const n = store.works.length;
  store.works = store.works.filter(x => x.id !== req.params.id);
  if (store.works.length === n) throw new SiteError('العمل مش موجود');
  saveStore(); res.json({ ok: true });
}));
router.post('/works/:id/check-links', wrap(async (req, res) => {
  const w = need(req.params.id);
  const stats = await checkWorkLinks(w); touch(w); saveStore(); res.json({ stats, work: w });
}));
router.get('/export-sql', wrap((req, res) => {
  let pick = store.works;
  if (req.query.done === '1') pick = pick.filter(w => w.done);
  const { sql, n } = buildSql(pick);
  if (!n) throw new SiteError('مفيش ولا لينك متسجل في الأعمال دي!');
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="my_list.sql"');
  res.send(sql);
}));
module.exports = router;
