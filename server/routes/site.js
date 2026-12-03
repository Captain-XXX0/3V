'use strict';
const express = require('express');
const { SiteError } = require('../util');
const { enrichWork, needsEnrich, fillCastImages, hasCast } = require('../providers');
const { toPanel, fromPanel } = require('../panel');
const { SiteDB } = require('../sitedb');
const { store, saveStore, snapshotFile, getCfg, normalizeWork, findWork } = require('../store');
const { wrap } = require('../wrap');

const router = express.Router();
const db = () => new SiteDB(getCfg());

// ---- الموقع (قاعدة البيانات)
router.get('/site/works', wrap(async (req, res) => res.json(await db().listWorks())));
router.get('/site/works/:id', wrap(async (req, res) => res.json(await db().loadWork(req.params.id))));
router.delete('/site/works/:id', wrap(async (req, res) => {
  snapshotFile('before-site-delete');                                            // نسخة أمان قبل المسح (القائمة بتتمسح منها كمان)
  await db().deleteWork(req.params.id);
  store.works = store.works.filter(w => w.sid !== req.params.id); saveStore();   // بيتمسح من قائمتك كمان
  res.json({ ok: true });
}));
// فتح عمل من الموقع للتعديل (بيتضاف/بيتحدّث في قائمتي بنفس sid)
router.post('/site/works/:id/import', wrap(async (req, res) => {
  const pw = await db().loadWork(req.params.id);
  const local = fromPanel(pw);
  const i = store.works.findIndex(w => w.sid === pw.id);
  if (i >= 0) { local.id = store.works[i].id; local.done = store.works[i].done; store.works[i] = local; } else store.works.unshift(local);
  saveStore(); res.json({ id: local.id });
}));

async function publishOne(w) {
  if (!w.enrich_v2 && needsEnrich(w)) await enrichWork(w, null, getCfg().tmdb_key, getCfg());
  if (hasCast(w) && Array.isArray(w.cast)) await fillCastImages(w.cast, getCfg());      // صور الكاست الناقصة قبل النشر
  const pw = toPanel(w);
  if (!pw.title.trim()) throw new SiteError('اسم العمل مطلوب');
  const d = db(), linked = !!pw.id;
  if (!linked) { const sid = await d.findMatch(pw); if (sid) pw.id = sid; }        // موجود في الموقع بنفس الاسم: حدّثه ومتعملش نسخة تانية
  const r = await d.saveWork(pw, linked);                                            // لو لسه مش مربوط متمسحش حلقات الموقع الناقصة عندك
  w.sid = r.id; w.published_at = new Date().toISOString();
  return { ...r, matched: !linked && !r.created };
}
router.post('/works/:id/publish', wrap(async (req, res) => {
  const w = findWork(req.params.id);
  if (!w) throw new SiteError('العمل مش موجود');
  if (req.body && req.body.work) Object.assign(w, normalizeWork({ ...w, ...req.body.work, id: w.id, rev: w.rev }));
  const r = await publishOne(w); w.rev = (+w.rev || 0) + 1; saveStore(); res.json({ ...r, work: w });
}));
// نشر الكل: رد NDJSON بتقدّم لكل عمل (start / progress / done) + مهلة لكل عمل + بيقف لو الصفحة اتقفلت
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new SiteError(msg)), ms).unref())]);
router.post('/publish-all', async (req, res) => {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let closed = false; res.on('close', () => { closed = true; });
  const write = o => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
  const out = [], errors = [], works = [...store.works];
  write({ type: 'start', total: works.length });
  try {
    for (let i = 0; i < works.length && !closed; i++) {              // واحد ورا التاني عن قصد: الكتابة على نفس القاعدة
      const w = works[i];
      try { out.push({ title: w.title, ...(await withTimeout(publishOne(w), 90_000, 'المهلة خلصت (90 ثانية)')) }); w.rev = (+w.rev || 0) + 1; }
      catch (e) { if (!(e instanceof SiteError)) console.error(e); errors.push(`${w.title}: ${e instanceof SiteError ? e.message : 'خطأ داخلي'}`); }
      write({ type: 'progress', done: i + 1, total: works.length, title: w.title });
    }
  } finally { saveStore(); }
  write({ type: 'done', published: out.length, errors, items: out, stopped: closed });
  res.end();
});
module.exports = router;
