'use strict';
const express = require('express');
const { wrap } = require('../wrap');
const { SiteError } = require('../util');
const jobs = require('../jobs');

const router = express.Router();
const kind = req => { const k = req.params.kind; if (k !== 'publish' && k !== 'extract') throw new SiteError('نوع مهمة غير معروف'); return k; };

router.get('/jobs', wrap((req, res) => res.json(jobs.viewAll())));                                   // ملخص خفيف (بيتعمله polling)
router.get('/jobs/:kind', wrap((req, res) => res.json(jobs.view(jobs.jobs[kind(req)], true))));       // التفاصيل الكاملة (كل الأعمال)
router.post('/jobs/publish', wrap((req, res) => res.json(jobs.startPublish((req.body || {}).mode))));
router.post('/jobs/extract', wrap((req, res) => res.json(jobs.startExtract(req.body || {}))));
router.post('/jobs/:kind/stop', wrap((req, res) => { jobs.stop(kind(req)); res.json(jobs.view(jobs.jobs[kind(req)])); }));
router.post('/jobs/:kind/resume', wrap((req, res) => res.json(jobs.resume(kind(req), { retryFailed: !!(req.body || {}).retryFailed }))));
router.post('/jobs/:kind/dismiss', wrap((req, res) => { jobs.dismiss(kind(req)); res.json({ ok: true }); }));
module.exports = router;
