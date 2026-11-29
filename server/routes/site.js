'use strict';
const express = require('express');
const { SiteError } = require('../util');
const { toPanel, fromPanel } = require('../panel');
const { SiteDB } = require('../sitedb');
const { store, saveStore, snapshotFile, getCfg, normalizeWork, findWork } = require('../store');
const { publishOne } = require('../publish');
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

router.post('/works/:id/publish', wrap(async (req, res) => {
  const w = findWork(req.params.id);
  if (!w) throw new SiteError('العمل مش موجود');
  if (req.body && req.body.work) Object.assign(w, normalizeWork({ ...w, ...req.body.work, id: w.id, rev: w.rev }));
  const r = await publishOne(w); w.rev = (+w.rev || 0) + 1; saveStore(); res.json({ ...r, work: w });
}));
// نشر الكل بقى مهمة على السيرفر (server/jobs.js + routes/jobs.js): بتكمّل حتى لو قفلت الصفحة وبتتكمّل بعد الإيقاف
module.exports = router;
