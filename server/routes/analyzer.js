// معمل تحليل السيرفرات: فحص شبكي محدود وآمن مع سجل محلي.
'use strict';
const express = require('express');
const { analyzeServer, readHistory } = require('../analyzer');
const { wrap } = require('../wrap');
const router = express.Router();
router.get('/server-lab/history', wrap(async (_req, res) => res.json({ tests: await readHistory() })));
router.post('/server-lab/analyze', wrap(async (req, res) => {
  try { res.json(await analyzeServer(req.body && req.body.url)); }
  catch (e) { res.status(422).json({ error: String(e.message || e).slice(0, 240) }); }
}));
module.exports = router;
