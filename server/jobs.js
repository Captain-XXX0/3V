// مهام طويلة على السيرفر (نشر جماعي / استخراج جماعي).
// - بتشتغل في الخلفية: قفل الصفحة أو التنقل بين الشاشات مبيوقفهاش.
// - الحالة بتتحفظ في data/jobs.json: لو وقّفتها أو السيرفر اتقفل تقدر تكمّل من مكان ما وقفت.
// - مهمة واحدة نشطة لكل نوع (publish / extract).
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./config');
const { SiteError, HUBS, uid } = require('./util');
const { store, saveStore, getCfg, findWork, progress } = require('./store');
const { toPanel } = require('./panel');
const { publishOne, withTimeout, db } = require('./publish');
const bridge = require('./bridge');
const { pickSource } = require('./sources');
const ingest = require('./ingest');
const sync = require('./sync');

const FILE = path.join(DATA_DIR, 'jobs.json');
const KINDS = ['publish', 'extract'];
const jobs = { publish: null, extract: null };
const rt = { publish: null, extract: null };               // حالة التشغيل اللحظية (مش بتتحفظ): { stop, ctrl, running }
const PUBLISH_TIMEOUT = 240_000;
const TIMEOUTS = { browse: 120_000, prepare: 300_000, extract: 900_000 };
const ACTIVE = new Set(['running', 'stopping']);

// ---------------------------------------------------------------- حفظ / تحميل
let ptimer = null;
function writeNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ publish: jobs.publish, extract: jobs.extract }), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch (e) { console.error('⚠ فشل حفظ المهام:', e.message); }
}
function persist() { if (ptimer) return; ptimer = setTimeout(() => { ptimer = null; writeNow(); }, 700); ptimer.unref(); }
function flushJobsSync() { if (ptimer) { clearTimeout(ptimer); ptimer = null; writeNow(); } }
function load() {
  let d = null;
  try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { /* مفيش */ }
  for (const k of KINDS) {
    const j = d && d[k]; if (!j || typeof j !== 'object' || !Array.isArray(j.items)) continue;
    if (ACTIVE.has(j.status)) { j.status = 'stopped'; j.msg = 'السيرفر اتقفل وانت شغّال — دوس «كمّل» وهيكمّل من مكان ما وقف'; j.endedAt = Date.now(); }
    for (const i of j.items) if (i.s === 'running') i.s = 'queued';
    j.cur = ''; jobs[k] = j;
  }
}
load();

// ---------------------------------------------------------------- أدوات
const tally = job => { const t = { ok: 0, failed: 0, skipped: 0, queued: 0, running: 0 }; for (const i of job.items) t[i.s] = (t[i.s] || 0) + 1; return t; };
const isActive = k => !!(jobs[k] && ACTIVE.has(jobs[k].status));
function view(job, full = false) {
  if (!job) return null;
  const t = tally(job), extract = job.kind === 'extract';
  const total = extract ? job.params.n : job.items.length;
  const processed = extract ? t.ok + t.failed : t.ok + t.failed + t.skipped;
  const o = { id: job.id, kind: job.kind, status: job.status, params: job.params, total, processed, ...t, msg: job.msg || '', cur: job.cur || '',
    startedAt: job.startedAt, endedAt: job.endedAt || 0, dismissed: !!job.dismissed,
    existing: (job.state && job.state.existing) || 0, canResume: !isActive(job.kind) && (job.status === 'stopped' || job.status === 'error') && (t.queued > 0 || (extract && processed < total && (job.state.queue.length || job.state.more))) };
  o.canRetry = !isActive(job.kind) && t.failed > 0;
  if (full) o.items = job.items.map(({ r, ...x }) => x);
  else o.recent = job.items.filter(i => i.s !== 'queued').slice(-6).map(({ r, ...x }) => x);
  return o;
}
const viewAll = () => ({ publish: view(jobs.publish), extract: view(jobs.extract) });

function launch(kind, fn) {
  const job = jobs[kind], R = rt[kind] = { stop: false, ctrl: new AbortController(), running: true };
  job.status = 'running'; job.endedAt = 0; job.dismissed = false; job.msg = '';
  persist();
  (async () => {
    try { await fn(job, R); }
    catch (e) {
      if (!(e instanceof SiteError)) console.error(e);
      if (!R.stop) { job.status = 'error'; job.msg = e instanceof SiteError ? e.message : 'خطأ داخلي في المهمة'; }
    } finally {
      R.running = false;
      if (ACTIVE.has(job.status)) job.status = R.stop ? 'stopped' : 'done';
      if (job.status !== 'done') for (const i of job.items) if (i.s === 'running') i.s = 'queued';
      if (job.status === 'stopped' && R.stop) { const t = tally(job); job.msg = `اتوقف — ${t.ok} خلصوا${t.failed ? ` • ${t.failed} فشلوا` : ''}${t.queued ? ` • ${t.queued} لسه` : ''} — دوس «كمّل» عشان تكمّل من مكان ما وقفت`; }
      job.endedAt = Date.now(); job.cur = ''; saveStore(); persist();
    }
  })();
}
function stop(kind) {
  const job = jobs[kind], R = rt[kind];
  if (!job || !isActive(kind) || !R) throw new SiteError('مفيش مهمة شغالة');
  R.stop = true; job.status = 'stopping'; job.msg = 'بيوقف…'; R.ctrl.abort(); persist();
}
function dismiss(kind) { const j = jobs[kind]; if (j && !isActive(kind)) { j.dismissed = true; persist(); } }
function guardFree(kind) { if (isActive(kind)) throw new SiteError(kind === 'publish' ? 'فيه نشر شغال دلوقتي — وقّفه أو استنى لما يخلص' : 'فيه استخراج شغال دلوقتي — وقّفه أو استنى لما يخلص'); }

// ---------------------------------------------------------------- النشر الجماعي
// mode = new : ينشر الأعمال اللي لسه مش في الموقع بس (واللي موجود بنفس الاسم بيتربط من غير ما يتعاد رفعه)
// mode = all : يحدّث كل القائمة (اللي منشور بيتحدّث واللي لسه بيتضاف)
function startPublish(mode) {
  guardFree('publish');
  mode = mode === 'new' ? 'new' : 'all';
  if (!store.works.length) throw new SiteError('القائمة فاضية');
  jobs.publish = { id: uid(), kind: 'publish', status: 'running', params: { mode }, items: store.works.map(w => ({ k: w.id, t: w.title, s: 'queued', m: '' })), msg: '', cur: '', startedAt: Date.now(), endedAt: 0, dismissed: false, state: {} };
  launch('publish', runPublish);
  return view(jobs.publish);
}
async function runPublish(job, R) {
  const mode = job.params.mode, d = db();
  let siteIds = null;
  if (mode === 'new') {
    job.msg = 'بقارن قائمتك بالموقع…';
    siteIds = new Set((await d.listWorks()).map(r => r.id));
  }
  let dbFails = 0;
  for (const it of job.items) {
    if (R.stop) return;
    if (it.s !== 'queued') continue;
    const w = findWork(it.k);
    if (!w) { it.s = 'skipped'; it.m = 'اتمسح من القائمة'; continue; }
    it.s = 'running'; it.m = ''; job.cur = w.title; job.msg = `بنشر: ${w.title}`;
    try {
      if (mode === 'new') {
        const [filled] = progress(w);
        if (!filled) { it.s = 'skipped'; it.m = 'مفيش لينكات'; continue; }
        if (w.sid && siteIds.has(w.sid)) { it.s = 'skipped'; it.m = 'موجود في الموقع'; continue; }
        if (!w.sid) {
          const sid = await d.findMatch(toPanel(w));
          if (sid) { w.sid = sid; saveStore(); it.s = 'skipped'; it.m = 'موجود في الموقع (اتربط من غير ما يتعاد رفعه)'; continue; }
        }
      }
      let r = null, err = null;
      for (let a = 0; a < 2 && !r; a++) {
        try { r = await withTimeout(publishOne(w), PUBLISH_TIMEOUT, 'المهلة خلصت'); }
        catch (e) { err = e; if (R.stop || /المهلة/.test(e.message) || !(e instanceof SiteError)) break; await new Promise(res => setTimeout(res, 1500)); }
      }
      if (!r) throw err || new SiteError('فشل النشر');
      w.rev = (+w.rev || 0) + 1; dbFails = 0;
      it.s = 'ok'; it.m = `${r.created ? 'اتنشر' : 'اتحدّث'} (${r.stats.episodes} حلقة • ${r.stats.servers} سيرفر)`;
    } catch (e) {
      if (!(e instanceof SiteError)) console.error(e);
      it.s = 'failed'; it.m = e instanceof SiteError ? e.message : 'خطأ داخلي';
      if (/قاعدة البيانات مش بترد/.test(it.m)) {
        if (++dbFails >= 3) { it.s = 'queued'; it.m = ''; job.status = 'error'; job.msg = 'قاعدة البيانات مش بترد — اتأكد من الإعدادات وكمّل'; saveStore(); return; }
      } else dbFails = 0;
    }
    saveStore(); persist();
  }
  const t = tally(job);
  job.msg = `خلص: ${t.ok} اتنشر${t.skipped ? ` • ${t.skipped} اتخطّى` : ''}${t.failed ? ` • ${t.failed} فشل` : ''}`;
}

// ---------------------------------------------------------------- الاستخراج الجماعي
function cleanExtractParams(b = {}) {
  const hub = b.hub === 'all' || HUBS.includes(b.hub) ? b.hub : 'all';
  const flt = ['الكل', 'مسلسلات', 'أفلام'].includes(b.flt) ? b.flt : 'الكل';
  const custom = /^https?:\/\//i.test(String(b.custom || '')) ? String(b.custom).slice(0, 500) : '';
  const servers = [...new Set((Array.isArray(b.servers) ? b.servers : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 30))].sort((a, c) => a - c);
  return { src: String(b.src || ''), hub, flt, custom, n: Math.max(1, Math.min(200, parseInt(b.n, 10) || 50)), fast: b.fast !== false, publish: !!b.publish,
    servers, hubOverride: HUBS.includes(b.hubOverride) ? b.hubOverride : '' };
}
function startExtract(body) {
  guardFree('extract');
  const p = cleanExtractParams(body);
  jobs.extract = { id: uid(), kind: 'extract', status: 'running', params: p, items: [], msg: '', cur: '', startedAt: Date.now(), endedAt: 0, dismissed: false,
    state: { page: 1, more: true, queue: [], tried: {}, existing: 0 } };
  launch('extract', runExtract);
  return view(jobs.extract);
}
class NoServers extends SiteError {}
async function runExtract(job, R) {
  const p = job.params, st = job.state, sig = R.ctrl.signal;
  const call = (body, onProgress) => {
    const c = getCfg(), { engine, base } = pickSource(p.src, c);
    const full = { ...body, cfg: { engine, base, ua: c.src_ua, workers: c.src_workers } };
    return (body.cmd === 'extract' ? bridge.run : bridge.runCached)(full, { onProgress, signal: sig, timeout: TIMEOUTS[body.cmd] });
  };
  const hub = p.hubOverride || (p.hub !== 'all' ? p.hub : '');
  // قبل ما نبدأ: نزامن قائمتك مع الموقع، عشان أي عمل في الموقع يبقى في القائمة والاستخراج يتخطّاه (بيتعمل مرة واحدة، مش عند «كمّل»)
  if (!st.synced && sync.dbConfigured(getCfg())) {
    job.msg = 'بزامن قائمتك مع الموقع قبل الاستخراج…';
    const s = await sync.trySync(); st.synced = true;
    if (s.error) st.syncErr = s.error; else st.siteAdded = (st.siteAdded || 0) + s.added;
    persist();
  }
  for (;;) {
    if (R.stop) return;
    const t = tally(job), remaining = p.n - t.ok - t.failed;
    if (remaining <= 0) break;
    // 1) املا الطابور بأعمال جديدة (مش متضافة ومش اتجرّبت)
    while (st.queue.length < remaining && st.more && st.page <= 80 && !R.stop) {
      job.cur = ''; job.msg = `بدوّر على أعمال جديدة… (صفحة ${st.page} — لقيت ${t.ok + t.failed + st.queue.length}/${p.n})`;
      let x;
      try { x = await call({ cmd: 'browse', hub: p.hub, flt: p.flt, page: st.page, custom: p.custom }); }
      catch (e) { if (R.stop) return; throw new SiteError('مقدرتش أجيب أعمال القسم: ' + e.message); }
      st.page = x.data.page || st.page + 1; st.more = !!x.data.more;
      for (const r of x.data.items || []) {
        if (st.queue.length >= remaining) break;
        if (!r || !r.ext_id || st.tried[r.ext_id]) continue;
        st.tried[r.ext_id] = 1;
        if (ingest.findAdded(r)) { st.existing++; continue; }
        st.queue.push(r); job.items.push({ k: r.ext_id, t: r.title, s: 'queued', m: '' });
      }
      persist();
    }
    const r = st.queue[0]; if (!r) break;
    const it = job.items.find(i => i.k === r.ext_id && i.s === 'queued');
    if (!it) { st.queue.shift(); continue; }
    // 2) استخراج العمل وإضافته (ونشره لو مطلوب)
    it.s = 'running'; it.m = ''; job.cur = r.title; job.msg = `بحلل: ${r.title}`; persist();
    const prog = m => { job.msg = `${r.title} — ${m}`; };
    let err = null, done = null;
    for (let a = 0; a < 2 && !done; a++) {
      try {
        const pr = await call({ cmd: 'prepare', result: r, fast: p.fast }, prog);
        let w = pr.kind === 'series' ? null : pr.data;
        if (pr.kind === 'series') {
          if (!(pr.data.seasons || []).length) throw new NoServers('معرفتش أجيب مواسم');
          job.msg = `${r.title} — بستخرج السيرفرات…`;
          const e = await call({ cmd: 'extract', info: pr.data, seasons: pr.data.seasons.map(x => x.number), fast: p.fast }, prog);
          w = e && e.data;
        }
        if (!w || !ingest.hasServers(w)) throw new NoServers('مفيش سيرفرات');
        const pw = ingest.pickServers(w, p.servers);
        if (!ingest.hasServers(pw)) throw new NoServers(`السيرفرات المختارة (${p.servers.join('، ')}) مش موجودة في العمل ده`);
        const res = ingest.addScraped(pw, r, { hub });
        const s0 = pw.stats || {};
        done = { res, txt: `${res.duplicate ? 'اتحدّث في القائمة' : 'اتضاف للقائمة'}${s0.servers_total ? ` (${s0.servers_total} سيرفر)` : ''}` };
        if (p.publish) {
          job.msg = `${r.title} — بنشر في الموقع…`;
          try { const pub = await withTimeout(publishOne(res.work), PUBLISH_TIMEOUT, 'المهلة خلصت'); res.work.rev = (+res.work.rev || 0) + 1; done.txt += ` + ${pub.created ? 'اتنشر' : 'اتحدّث'} في الموقع`; it.sid = pub.id; }
          catch (e) { done.txt += ' — بس النشر فشل: ' + (e instanceof SiteError ? e.message : 'خطأ داخلي') + ' (انشره بعدين بزرار «نشر الجديد»)'; }
        }
        saveStore();
      } catch (e) {
        if (R.stop) { it.s = 'queued'; return; }
        err = e; if (e instanceof NoServers) break;
        if (!(e instanceof SiteError)) console.error(e);
      }
    }
    st.queue.shift();
    if (done) { it.s = 'ok'; it.m = done.txt; it.wid = done.res.work.id; }
    else { it.s = 'failed'; it.m = err instanceof SiteError ? err.message : 'خطأ في المحرك'; it.r = r; }
    persist();
  }
  const t = tally(job);
  job.msg = `خلص: اتضاف ${t.ok}${t.failed ? ` • ${t.failed} فشلوا` : ''}${st.existing ? ` • اتخطّيت ${st.existing} موجودين قبل كده (في القائمة أو الموقع)` : ''}${st.syncErr ? ' • تنبيه: مقدرتش أزامن مع الموقع (' + st.syncErr + ') فالفلتر اتعمل على قائمتك بس' : ''}${t.ok + t.failed < p.n && !st.more ? ' — مفيش أعمال جديدة تانية في القسم ده' : ''}`;
}

// ---------------------------------------------------------------- كمّل / أعد الفاشلين
function resume(kind, { retryFailed = false } = {}) {
  const job = jobs[kind];
  if (!job) throw new SiteError('مفيش مهمة');
  guardFree(kind);
  if (retryFailed) {
    let n = 0;
    for (const i of job.items) if (i.s === 'failed') {
      if (kind === 'extract') { if (!i.r) continue; job.state.queue.push(i.r); delete i.r; }
      i.s = 'queued'; i.m = ''; n++;
    }
    if (!n) throw new SiteError('مفيش حاجة فاشلة تتعاد');
  } else if (job.status === 'done') throw new SiteError('المهمة خلصت');
  if (kind === 'extract') {                               // اللي كان شغّال لما وقف لسه في أول الطابور
    const q = job.state.queue; job.state.more = job.state.more !== false;
    const queuedKeys = new Set(job.items.filter(i => i.s === 'queued').map(i => i.k));
    job.state.queue = q.filter(r => queuedKeys.has(r.ext_id));
  }
  launch(kind, kind === 'publish' ? runPublish : runExtract);
  return view(job);
}

module.exports = { startPublish, startExtract, stop, resume, dismiss, viewAll, view, jobs, flushJobsSync, tally };
