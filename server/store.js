// التخزين المحلي (القائمة + الإعدادات): في الذاكرة، والحفظ على القرص مؤجّل ومجمّع وغير مُعطّل للسيرفر
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_FILE, DATA_DIR } = require('./config');
const { HUBS, uid } = require('./util');
const { guessHub, categoryOf, newEpisode, defaultCfg } = require('./panel');

// كائن ثابت (بنعدّل جواه بدل ما نستبدله) عشان كل الملفات تشوف نفس النسخة
const store = { settings: {}, works: [] };

function loadStore() {
  let d = null;
  try { d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (_) { /* ملف جديد أو تالف */ }
  if (!d) {                                    // لو الملف تالف جرّب آخر نسخة يومية بدل ما نبدأ فاضيين
    try {
      const dir = path.join(DATA_DIR, 'backups');
      const last = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().pop();
      if (last) d = JSON.parse(fs.readFileSync(path.join(dir, last), 'utf8'));
    } catch (_) { /* مفيش */ }
  }
  replaceStore(d || {});
}
function replaceStore(d) {
  store.settings = d.settings && typeof d.settings === 'object' ? d.settings : {};
  store.works = Array.isArray(d.works) ? d.works : [];
}

// ---------- الحفظ: تأجيل 300ms وتجميع الطلبات + كتابة ذرّية (tmp ثم rename) + نسخة يومية ----------
let timer = null, writing = Promise.resolve(), lastBackupDay = '';
function snapshot() { return JSON.stringify(store); }
function dailyBackup() {
  const day = new Date().toISOString().slice(0, 10);
  if (day === lastBackupDay || !fs.existsSync(DATA_FILE)) return;
  lastBackupDay = day;
  const dir = path.join(DATA_DIR, 'backups');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `my_list_data-${day}.json`);
    if (!fs.existsSync(f)) fs.copyFileSync(DATA_FILE, f);
    for (const old of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort().slice(0, -7)) fs.unlinkSync(path.join(dir, old));   // آخر 7 أيام بس
  } catch (_) { /* النسخة الاحتياطية مش لازم توقف الحفظ */ }
}
function flush() {
  timer = null;
  const data = snapshot();                      // لقطة وقت الاستدعاء (قبل أي await)
  writing = writing.then(async () => {
    try {
      await fs.promises.mkdir(path.dirname(DATA_FILE), { recursive: true });
      dailyBackup();
      const tmp = DATA_FILE + '.tmp';
      await fs.promises.writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmp, DATA_FILE);
    } catch (e) { console.error('⚠ فشل حفظ البيانات:', e.message); }
  });
  return writing;
}
function saveStore() { if (!timer) timer = setTimeout(flush, 300); }
function flushSync() {                          // عند الإغلاق: اكتب فوراً ومتضيّعش آخر تعديل
  if (!timer) return;
  clearTimeout(timer); timer = null;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = DATA_FILE + '.tmp'; fs.writeFileSync(tmp, snapshot(), 'utf8'); fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('⚠ فشل الحفظ عند الإغلاق:', e.message); }
}
// نسخة أمان قبل العمليات الخطرة (استرجاع / مسح من الموقع): data/backups/manual/<tag>-<وقت>.json — بنحتفظ بآخر 5 لكل نوع
function snapshotFile(tag) {
  try {
    const dir = path.join(DATA_DIR, 'backups', 'manual');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${tag}-${Date.now()}.json`), snapshot(), { encoding: 'utf8', mode: 0o600 });
    for (const old of fs.readdirSync(dir).filter(f => f.startsWith(tag + '-')).sort().slice(0, -5)) fs.unlinkSync(path.join(dir, old));
  } catch (e) { console.error('⚠ فشل عمل نسخة الأمان:', e.message); }
}
async function whenSaved() { if (timer) await flush(); await writing; }

// الإعدادات المحفوظة بتغلّب على القيم الافتراضية/متغيرات البيئة، إلا لو القيمة المحفوظة فاضية (عشان مفتاح اتحفظ فاضي مايخفيش المفتاح اللي في البيئة)
const getCfg = () => {
  const def = defaultCfg(), saved = { ...(store.settings.panel || {}) };
  // بيانات قاعدة قديمة ميتة (هوست vhubv3 القديم) مايغلّبش على القاعدة الحالية
  if (/^vhubv3-vhubv3\./i.test(String(saved.db_host || ''))) for (const k of ['db_host', 'db_port', 'db_user', 'db_password', 'db_name', 'db_ssl', 'db_ca']) delete saved[k];
  const out = { ...def, ...saved };
  for (const k of Object.keys(def)) if (typeof def[k] === 'string' && def[k] && saved[k] === '') out[k] = def[k];
  return out;
};

function normalizeWork(w) {
  w.id = w.id || uid();
  w.type = w.type === 'movie' ? 'movie' : 'series';
  w.hub = HUBS.includes(w.hub) ? w.hub : guessHub(w);
  w.category = w.category || categoryOf(w.hub, w.type);
  w.seasons = (w.seasons || []).map(s => ({ number: +s.number || 1, episodes: (s.episodes || []).map(e => {
    const servers = (e.servers || []).filter(x => x && typeof x === 'object' && String(x.url || '').trim()).map(x => ({ ...x, url: String(x.url).trim() }));
    let link = String(e.link || '').trim();
    if (!link && servers.length) link = servers[0].url;
    return { ...e, number: +e.number || 1, title: e.title || '', link, servers };
  }).sort((a, b) => a.number - b.number) })).sort((a, b) => a.number - b.number);
  if (!w.seasons.length) w.seasons = [{ number: 1, episodes: [newEpisode(1)] }];
  return w;
}
const progress = w => { let t = 0, f = 0; for (const s of w.seasons || []) for (const e of s.episodes || []) { t++; if (String(e.link || '').trim() || (e.servers || []).length) f++; } return [f, t]; };
const summary = w => {
  const [f, t] = progress(w);
  return { id: w.id, title: w.title, type: w.type, category: w.category, hub: w.hub, year: w.year, poster: w.poster,
    done: !!w.done, sid: w.sid || '', ext: w.scrape_ext || '', link_status: w.link_status || '', filled: f, total: t };
};
const findWork = id => store.works.find(x => x.id === id);

loadStore();
module.exports = { store, loadStore, replaceStore, saveStore, snapshotFile, flushSync, whenSaved, getCfg, normalizeWork, progress, summary, findWork };
