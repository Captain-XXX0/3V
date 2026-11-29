// اختبار المهام (النشر والاستخراج الجماعي): قاعدة ومحرك مزيفين — اتشغّل بـ: node tests/jobs.test.js
// اختبار منطق المهام بقاعدة ومحرك مزيفين
const Module = require('module'); const path = require('path'); const fs = require('fs');
process.env.DATA_DIR = fs.mkdtempSync(require('os').tmpdir() + '/vhub-jobs-');
const root = path.join(__dirname, '..', 'server') + '/';
const stubs = { mysql2: { createPool() { return {}; } }, 'mysql2/promise': { createPool() { return {}; } } };
const origLoad = Module._load;
Module._load = function (req, parent, isMain) { if (stubs[req]) return stubs[req]; return origLoad.apply(this, arguments); };
// bridge وهمي
const bridgePath = require.resolve(root + 'bridge.js');
let calls = [];
let B; require.cache[bridgePath] = { id: bridgePath, filename: bridgePath, loaded: true, exports: B = {
  warm() {}, shutdown() {}, clearCache() {},
  async runCached(b, o) { return B.run(b, o); },
  async run(b, o) {
    calls.push(b.cmd + ':' + (b.page || (b.result && b.result.ext_id) || ''));
    if (o.signal && o.signal.aborted) throw new (require(root + 'util').SiteError)('اتوقف');
    await new Promise(r => setTimeout(r, 60));
    if (b.cmd === 'browse') { const p = b.page; return { type: 'result', data: { page: p + 1, more: p < 3, items: [1, 2, 3, 4].map(i => ({ ext_id: `u${p}-${i}`, title: `Movie ${p}-${i}`, year: '2020', type: 'movie' })) } }; }
    if (b.cmd === 'prepare') {
      if (b.result.ext_id === 'u1-2') return { type: 'result', kind: 'work', data: { title: b.result.title, type: 'movie', seasons: [{ number: 1, episodes: [{ number: 1, servers: [] }] }] } };
      return { type: 'result', kind: 'work', data: { title: b.result.title, type: 'movie', year: '2020', seasons: [{ number: 1, episodes: [{ number: 1, servers: [1, 2, 3].map(i => ({ name: 'Server ' + i, url: `https://h${i}.example.com/${b.result.ext_id}` })) }] }] } };
    }
    throw new Error('unexpected ' + b.cmd);
  } } };
// publish وهمي
const pubPath = require.resolve(root + 'publish.js');
const published = [];
require.cache[pubPath] = { id: pubPath, filename: pubPath, loaded: true, exports: {
  withTimeout: p => p,
  db: () => ({ listWorks: async () => [{ id: 'eng-movie-1001' }], findMatch: async pw => pw.title === 'Existing' ? 'eng-movie-2000' : '' }),
  publishOne: async w => { published.push(w.title); if (w.title === 'Boom') throw new (require(root + 'util').SiteError)('خطأ تجريبي'); w.sid = w.sid || 'eng-movie-' + (3000 + published.length); return { id: w.sid, created: true, stats: { episodes: 1, servers: 3 } }; } } };

const assert = require('assert');
const { store } = require(root + 'store.js');
const jobs = require(root + 'jobs.js');
const wait = async (f, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 25)); } };
(async () => {
  // ---- استخراج: 5 أعمال، السيرفرين 1 و3 بس، ونشر، وقسم أنمي
  const v = jobs.startExtract({ n: 5, hub: 'all', flt: 'الكل', servers: [1, 3], publish: true, hubOverride: 'anime' });
  await wait(() => jobs.jobs.extract.status !== 'running');
  let j = jobs.view(jobs.jobs.extract, true);
  console.log(j.status, j.msg, j.ok, j.failed);
  assert.equal(j.status, 'done'); assert.equal(j.ok, 4); assert.equal(j.failed, 1);       // u1-2 مفيهوش سيرفرات
  assert.equal(store.works.length, 4);
  for (const w of store.works) { assert.equal(w.hub, 'anime'); assert.deepEqual(w.seasons[0].episodes[0].servers.map(s => s.name), ['Server 1', 'Server 3']); assert.ok(w.sid); }
  assert.equal(published.length, 4);
  // ---- كمّل بعد الإيقاف: n=8 ، نوقف بعد أول عمل
  const before = store.works.length;
  jobs.startExtract({ n: 7, hub: 'all', servers: [] });
  await wait(() => jobs.view(jobs.jobs.extract).ok >= 1 || jobs.jobs.extract.status !== 'running');
  jobs.stop('extract');
  await wait(() => jobs.jobs.extract.status === 'stopped' || jobs.jobs.extract.status === 'done');
  j = jobs.view(jobs.jobs.extract, true); console.log('after stop:', j.status, j.msg, j.ok, 'canResume', j.canResume);
  if (j.status === 'stopped') {
    assert.ok(j.canResume); jobs.resume('extract');
    await wait(() => jobs.jobs.extract.status !== 'running');
    j = jobs.view(jobs.jobs.extract, true); console.log('after resume:', j.status, j.ok);
    assert.equal(j.status, 'done'); assert.equal(j.ok + j.failed, 7);
  }
  assert.equal(new Set(store.works.map(w => w.scrape_ext)).size, store.works.length);   // مفيش تكرار
  // ---- إعادة الفاشلين
  assert.ok(jobs.view(jobs.jobs.extract).canRetry === (jobs.view(jobs.jobs.extract).failed > 0));
  // ---- نشر الجديد: واحد منشور (sid موجود)، واحد موجود بنفس الاسم، واحد بدون لينكات، وواحد جديد
  store.works.length = 0;
  const mk = (title, sid, link) => ({ id: 'w' + title, title, type: 'movie', hub: 'eng', sid, seasons: [{ number: 1, episodes: [{ number: 1, link, servers: link ? [{ name: 'S', url: link }] : [] }] }] });
  store.works.push(mk('OnSite', 'eng-movie-1001', 'https://a.example.com/1'), mk('Existing', '', 'https://a.example.com/2'), mk('NoLinks', '', ''), mk('Fresh', '', 'https://a.example.com/3'), mk('Boom', '', 'https://a.example.com/4'));
  published.length = 0;
  jobs.startPublish('new'); await wait(() => jobs.jobs.publish.status !== 'running');
  j = jobs.view(jobs.jobs.publish, true); console.log(j.status, j.msg, j.items.map(i => i.t + ':' + i.s + ':' + i.m).join(' | '));
  assert.deepEqual([...new Set(published)].sort(), ['Boom', 'Fresh']); assert.equal(store.works.find(w => w.title === 'Existing').sid, 'eng-movie-2000');
  assert.equal(j.ok, 1); assert.equal(j.failed, 1); assert.equal(j.skipped, 3);
  // ---- تحديث الكل بعد إصلاح الفاشل: يعيد الفاشل بس
  published.length = 0; store.works.find(w => w.title === 'Boom').title = 'Boom2';
  jobs.resume('publish', { retryFailed: true }); await wait(() => jobs.jobs.publish.status !== 'running');
  console.log('retry published:', published); assert.equal(published.length, 1);
  // ---- حفظ على القرص
  jobs.flushJobsSync(); assert.ok(fs.existsSync(process.env.DATA_DIR + '/jobs.json'));
  console.log('ALL OK'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
