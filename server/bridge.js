// جسر محرك الاستخراج (بايثون): مجموعة عمال دايمين بدل عملية جديدة لكل طلب
// - العامل بيفضل شغّال: المتصفح والكاش جوّاه بيتحافظوا بين الطلبات (أسرع بكتير)
// - إلغاء لطيف (cancel) وبعده قتل إجباري لو العامل ما ردّش
// - كاش نتايج للبحث والتصفح وتحليل المسلسلات (TTL قصير)
'use strict';
const { spawn } = require('child_process');
const { ROOT } = require('./config');
const { SiteError } = require('./util');

const PY = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const MAX_WORKERS = Math.max(1, +process.env.BRIDGE_WORKERS || 3);
const IDLE_MS = 10 * 60_000;
const KILL_AFTER_CANCEL_MS = 5000;

const workers = new Set();          // كل العمال الأحياء
const idle = [];                    // الفاضيين
const waiters = [];                 // طلبات مستنية عامل فاضي
let seq = 0;

class Worker {
  constructor() {
    this.id = ++seq; this.cur = null; this.buf = ''; this.err = ''; this.dead = false; this.idleSince = Date.now();
    this.proc = spawn(PY, ['-X', 'utf8', 'bridge.py', '--serve'], { cwd: ROOT, detached: process.platform !== 'win32', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' } });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', d => this.onData(d));
    this.proc.stderr.on('data', d => { this.err = (this.err + d).slice(-2000); });
    this.proc.on('error', e => this.onExit(new SiteError('مقدرتش أشغّل بايثون: ' + e.message)));
    this.proc.on('close', code => this.onExit(new SiteError(this.err.split('\n').filter(Boolean).slice(-2).join(' ') || `المحرك وقف (${code})`)));
    workers.add(this);
  }
  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      const c = this.cur;
      if (!c || m.id !== c.id) continue;
      if (m.type === 'progress') { if (c.onProgress) c.onProgress(m.msg); continue; }
      this.finish(m.type === 'error' ? (m.cancelled ? c.cancelErr : new SiteError(m.msg || 'خطأ في المحرك')) : null, m);
    }
  }
  finish(err, msg) {
    const c = this.cur; if (!c) return;
    this.cur = null; clearTimeout(c.timer); clearTimeout(c.killTimer);
    if (c.abort && c.signal) c.signal.removeEventListener('abort', c.abort);
    if (!c.settled) { c.settled = true; err ? c.reject(err) : c.resolve(msg); }
    if (!this.dead) release(this);
  }
  onExit(err) {
    if (this.dead) return;
    this.dead = true; workers.delete(this);
    const i = idle.indexOf(this); if (i >= 0) idle.splice(i, 1);
    const c = this.cur; this.cur = null;
    if (c) { clearTimeout(c.timer); clearTimeout(c.killTimer); if (c.abort && c.signal) c.signal.removeEventListener('abort', c.abort); if (!c.settled) { c.settled = true; c.reject(err); } }
    pump();
  }
  kill() { killTree(this.proc); }
}

// بنقتل العملية وكل أولادها (متصفح Chromium) — proc.kill() لوحده كان بيسيب المتصفح يتيم، خصوصاً على ويندوز
function killTree(proc) {
  const pid = proc && proc.pid;
  if (!pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
    else { try { process.kill(-pid, 'SIGKILL'); } catch (_) { proc.kill('SIGKILL'); } }
  } catch (_) { /* خلصان */ }
}

function release(w) {
  w.idleSince = Date.now();
  const next = waiters.shift();
  if (next) return next(w);
  idle.push(w);
}
function pump() {                   // لو فيه مستنيين وفيه مكان لعامل جديد
  while (waiters.length && workers.size < MAX_WORKERS) { const next = waiters.shift(); next(new Worker()); }
}
function acquire() {
  while (idle.length) { const w = idle.pop(); if (!w.dead) return Promise.resolve(w); }
  if (workers.size < MAX_WORKERS) return Promise.resolve(new Worker());
  return new Promise(res => waiters.push(res));
}

/**
 * تشغيل أمر على المحرك. بيرجّع رسالة النتيجة {type:'result', kind?, data}.
 * opts: onProgress(msg) | signal (AbortSignal) | timeout (ms)
 */
function run(body, { onProgress, signal, timeout = 0 } = {}) {
  return new Promise(async (resolve, reject) => {
    if (signal && signal.aborted) return reject(new SiteError('اتوقف'));
    let w;
    try { w = await acquire(); } catch (e) { return reject(e); }
    if (signal && signal.aborted) { release(w); return reject(new SiteError('اتوقف')); }
    const id = ++seq;
    const c = { id, resolve, reject, onProgress, signal, settled: false, cancelErr: new SiteError('اتوقف') };
    w.cur = c;
    const cancel = (err) => {
      if (c.settled) return;
      c.settled = true; c.reject(err);                       // نرد فوراً على اللي طلب
      try { w.proc.stdin.write(JSON.stringify({ cancel: id }) + '\n'); } catch (_) { /* العامل وقع */ }
      c.killTimer = setTimeout(() => w.kill(), KILL_AFTER_CANCEL_MS);   // لو ما وقفش لطيف: نقتله (والعامل التاني بيتفتح عند الحاجة)
    };
    if (signal) { c.abort = () => cancel(new SiteError('اتوقف')); signal.addEventListener('abort', c.abort, { once: true }); }
    if (timeout) c.timer = setTimeout(() => cancel(new SiteError('المصدر مردّش في الوقت المحدد')), timeout);
    try { w.proc.stdin.write(JSON.stringify({ id, ...body }) + '\n'); }
    catch (e) { w.onExit(new SiteError('مقدرتش أبعت للمحرك: ' + e.message)); }
  });
}

// ---------- كاش النتايج ----------
const cache = new Map();            // key -> { v, exp }
const TTL = { search: 5 * 60_000, browse: 10 * 60_000, prepare: 10 * 60_000 };
function cacheKey(body) {
  const c = body.cfg || {};
  const base = { cmd: body.cmd, e: c.engine, b: c.base };
  if (body.cmd === 'search') return JSON.stringify({ ...base, q: body.q, flt: body.flt });
  if (body.cmd === 'browse') return JSON.stringify({ ...base, hub: body.hub, flt: body.flt, page: body.page, custom: body.custom });
  if (body.cmd === 'prepare' && body.result) return JSON.stringify({ ...base, id: body.result.ext_id, fast: body.fast });
  return '';
}
/** نفس run بس بيكاش search / browse / prepare (المسلسلات بس). fresh=true بيتجاهل الكاش. */
async function runCached(body, opts = {}) {
  const key = body.fresh ? '' : cacheKey(body);
  if (key) { const hit = cache.get(key); if (hit && hit.exp > Date.now()) return { ...hit.v, cached: true }; }
  const { fresh, ...clean } = body;
  const msg = await run(clean, opts);
  const k = cacheKey(clean);
  const empty = clean.cmd === 'browse' && !(msg && msg.data && msg.data.items && msg.data.items.length);   // تصفح فاضي مبيتكاشش (كان بيفضل «0 عمل من الكاش» 10 دقايق)
  if (k && !empty && (clean.cmd !== 'prepare' || msg.kind === 'series')) {
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(k, { v: msg, exp: Date.now() + TTL[clean.cmd] });
  }
  return msg;
}
function clearCache() { cache.clear(); }

// ---------- تسخين وتنضيف ----------
function warm() { if (!workers.size) { try { release(new Worker()); } catch (_) { /* مفيش بايثون */ } } }
const reaper = setInterval(() => {
  const now = Date.now();
  for (const w of [...idle]) if (now - w.idleSince > IDLE_MS) { idle.splice(idle.indexOf(w), 1); w.kill(); }   // بيحرّر ذاكرة المتصفح
}, 60_000);
reaper.unref();
function shutdown() { for (const w of [...workers]) w.kill(); }
process.on('exit', shutdown);

module.exports = { run, runCached, clearCache, warm, shutdown, PY };
