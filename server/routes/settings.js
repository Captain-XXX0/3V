'use strict';
const express = require('express');
const { SiteError, normalizeUrl } = require('../util');
const { httpJson, Q } = require('../http');
const { store, replaceStore, saveStore, getCfg, normalizeWork, snapshotFile } = require('../store');
const { defaultCfg, BOOLS } = require('../panel');
const { SiteDB, closePools } = require('../sitedb');
const { normSources, cleanBase } = require('../sources');
const { passwordOk, hashPw, revokeSessions, setSession } = require('../auth');
const bridge = require('../bridge');
const { trySync, syncFromSite } = require('../sync');
const { wrap } = require('../wrap');

const MASK = '••••••••';
const SECRET_KEYS = ['tmdb_key', 'google_key', 'db_password'];
const DB_KEYS = ['db_host', 'db_port', 'db_user', 'db_password', 'db_name', 'db_ssl', 'db_ca'];
// المفاتيح السرية عمرها ما بترجع للمتصفح: بترجع قناع بس، ولو القناع رجع من الواجهة معناها "متغيّرتش"
const unmask = (draft, cur) => { const o = { ...draft }; for (const k of SECRET_KEYS) if (o[k] === MASK) o[k] = cur[k]; return o; };

const router = express.Router();
router.get('/settings', wrap((req, res) => {
  const c = getCfg(), list = normSources(c), out = { ...c };
  for (const k of SECRET_KEYS) out[k] = c[k] ? MASK : '';
  res.json({ ...out, fresh: !store.settings.panel, site_sync: store.settings.site_sync || null, sources: JSON.stringify(list), src_active: (list.find(x => x.id === c.src_active) || list[0]).id });
}));
router.put('/settings', wrap(async (req, res) => {
  const cur = getCfg(), b = unmask(req.body || {}, cur), next = {};
  for (const k of Object.keys(defaultCfg())) next[k] = BOOLS.has(k) ? (b[k] === undefined ? !!cur[k] : !!b[k]) : String(b[k] ?? cur[k] ?? '').trim();
  if (next.src_base && !/^https?:\/\//i.test(next.src_base)) next.src_base = 'https://' + next.src_base;
  next.src_base = next.src_base.replace(/\/+$/, '');
  next.src_workers = String(Math.max(1, Math.min(32, +next.src_workers || 12)));
  const list = normSources(next); next.sources = JSON.stringify(list);
  const act = list.find(x => x.id === next.src_active) || list[0];
  next.src_active = act.id; next.src_engine = act.engine; next.src_base = act.base;
  const dbChanged = DB_KEYS.some(k => String(cur[k] ?? '') !== String(next[k] ?? ''));
  store.settings.panel = next; saveStore();
  bridge.clearCache();                                   // المصدر ممكن يكون اتغيّر
  // اتصلت بقاعدة موقع (أو غيّرت بياناتها): اسحب كل أعمال الموقع لقائمتك وعلّمها منشورة. فشل المزامنة مبيفشّلش الحفظ.
  let sync = null;
  if (dbChanged && next.db_host) {
    await closePools();                                  // اتصال قديم بالبيانات القديمة مايتعاد استخدامه
    sync = await Promise.race([trySync(), new Promise(r => setTimeout(() => r({ pending: true }), 45_000).unref())]);
  }
  res.json({ ok: true, sync });
}));
// مزامنة يدوية: «الموقع ← قائمتي»
router.post('/settings/sync', wrap(async (req, res) => res.json(await syncFromSite())));
router.post('/settings/test-db', wrap(async (req, res) => {
  const d = new SiteDB(unmask({ ...getCfg(), ...(req.body || {}) }, getCfg()), true);
  try { await d.ping(); } finally { await d.close(); }
  res.json({ ok: true });
}));
router.post('/settings/test-source', wrap(async (req, res) => {
  const b = req.body || {}, c = getCfg();
  const m = await bridge.run({ cmd: 'ping', cfg: { engine: b.src_engine ?? c.src_engine, base: b.src_base ?? c.src_base, ua: b.src_ua ?? c.src_ua } }, { timeout: 25000 });
  res.json(m.data);
}));
// فحص مصدر جديد: بيكتشف طريقة استخراج السيرفرات الصح من الموقع نفسه ويحفظها (data/site_profiles.json)
router.post('/settings/probe-source', wrap(async (req, res) => {
  const b = req.body || {}, c = getCfg(), base = cleanBase(b.src_base ?? c.src_base);
  if (!base) throw new SiteError('اكتب رابط المصدر الأول');
  const m = await bridge.run({ cmd: 'probe', base, forget: !!b.forget, cfg: { engine: b.src_engine ?? c.src_engine, base, ua: b.src_ua ?? c.src_ua } }, { timeout: 150000 });
  res.json(m.data);
}));
router.post('/settings/test-tmdb', wrap(async (req, res) => {
  const given = String((req.body || {}).tmdb_key || '').trim();
  const key = (given && given !== MASK ? given : String(getCfg().tmdb_key || '')).trim();
  if (!key) throw new SiteError('اكتب مفتاح TMDB الأول');
  try { await httpJson(`https://api.themoviedb.org/3/configuration?api_key=${Q(key)}`, { ttl: 0 }); } catch (e) { throw new SiteError('المفتاح مش شغّال: ' + e.message); }
  res.json({ ok: true });
}));

// ---- الحساب: تغيير الباسورد (متخزن مشفّر وبيتغلّب على ADMIN_PASSWORD)
router.post('/account/password', wrap((req, res) => {
  const { current, next } = req.body || {};
  if (!passwordOk(current)) throw new SiteError('الباسورد الحالي غلط');
  if (String(next || '').length < 8) throw new SiteError('الباسورد الجديد لازم 8 حروف على الأقل');
  store.settings.auth = hashPw(String(next)); revokeSessions();     // أي كوكي قديم بيبطل
  setSession(req, res); saveStore(); res.json({ ok: true });         // وبنصدر كوكي جديد للجلسة الحالية
}));

// ---- نسخة احتياطية واسترجاع
router.get('/backup', wrap((req, res) => {
  res.setHeader('Content-Disposition', `attachment; filename="vhub-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  // النسخة الاحتياطية مفيهاش أي أسرار (مفاتيح API وباسورد القاعدة وهاش الباسورد) — هتحتاج تكتبهم تاني بعد الاسترجاع على جهاز جديد
  const copy = JSON.parse(JSON.stringify(store));
  if (copy.settings) { delete copy.settings.auth; delete copy.settings.session_ver; if (copy.settings.panel) for (const k of SECRET_KEYS) delete copy.settings.panel[k]; }
  res.json(copy);
}));
router.post('/restore', wrap(async (req, res) => {
  const d = (req.body || {}).data;
  if (!d || !Array.isArray(d.works)) throw new SiteError('الملف مش نسخة احتياطية صحيحة');
  snapshotFile('before-restore');                                   // نسخة أمان (بتتمسح الأقدم لوحدها)
  const keepAuth = store.settings.auth, keepVer = store.settings.session_ver, curPanel = store.settings.panel || {};
  const settings = { ...(d.settings || {}), ...(keepAuth ? { auth: keepAuth } : {}), ...(keepVer ? { session_ver: keepVer } : {}) };
  if (settings.panel && typeof settings.panel === 'object') { settings.panel = { ...settings.panel }; for (const k of SECRET_KEYS) if (!settings.panel[k] && curPanel[k]) settings.panel[k] = curPanel[k]; }   // الأسرار الحالية مبتتمسحش
  replaceStore({ settings, works: d.works.map(normalizeWork) });
  saveStore(); await closePools(); bridge.clearCache();
  res.json({ ok: true, works: store.works.length });
}));
module.exports = router;
