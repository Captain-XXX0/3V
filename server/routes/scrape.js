'use strict';
const express = require('express');
const { getCfg } = require('../store');
const { normSources, pickSource } = require('../sources');
const bridge = require('../bridge');
const { wrap } = require('../wrap');
const { SiteError } = require('../util');

const router = express.Router();
router.get('/sources', wrap((req, res) => { const c = getCfg(), l = normSources(c); res.json({ current: (l.find(x => x.id === c.src_active) || l[0]).id, sources: l }); }));

const CACHEABLE = new Set(['search', 'browse', 'prepare']);
// مهلة لكل أمر (قبل كده search بس كان ليه مهلة، وأي أمر تاني يعلّق كان بيحجز عامل بايثون للأبد)
const TIMEOUTS = { search: 120_000, browse: 120_000, prepare: 300_000, extract: 900_000, probe: 150_000, ping: 30_000, status: 10_000 };
const ALLOWED = new Set(Object.keys(TIMEOUTS));
// النتايج بتتبعت سطر بسطر NDJSON (progress ... result). قفل الاتصال بيوقف الأمر على المحرك.
router.post('/scrape', async (req, res) => {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');                       // nginx: متحبسش الأسطر
  res.flushHeaders();
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());
  const write = o => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
  try {
    const c = getCfg(), { src, ...rest } = req.body || {}, { engine, base } = pickSource(src, c);
    if (!ALLOWED.has(rest.cmd)) throw new SiteError('أمر غير معروف');
    const body = { ...rest, cfg: { engine, base, ua: c.src_ua, workers: c.src_workers } };
    const msg = await (CACHEABLE.has(body.cmd) ? bridge.runCached : bridge.run)(body, { onProgress: m => write({ type: 'progress', msg: m }), signal: ctrl.signal, timeout: TIMEOUTS[body.cmd] });
    const { id, ...out } = msg; write(out);
  } catch (e) { if (!(e instanceof SiteError)) console.error(e); write({ type: 'error', msg: e instanceof SiteError ? e.message : 'خطأ في المحرك' }); }
  res.end();
});
router.post('/scrape/clear-cache', wrap(async (req, res) => { bridge.clearCache(); try { await bridge.run({ cmd: 'clear-cache' }, { timeout: 5000 }); } catch (_) { /* مش مهم */ } res.json({ ok: true }); }));
module.exports = router;
