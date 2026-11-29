// اختبار مزامنة «الموقع ← قائمتي» ومنع تكرار الاستخراج — اتشغّل بـ: node tests/sync.test.js
const path = require('path'); const fs = require('fs'); const assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(require('os').tmpdir() + '/vhub-sync-');
const root = path.join(__dirname, '..', 'server') + '/';
const { store } = require(root + 'store.js');
const { applySync, syncFromSite } = require(root + 'sync.js');
const ingest = require(root + 'ingest.js');

const site = (id, title, o = {}) => ({ id, hub: 'eng', type: 'movie', title, alt_title: '', year: '2020', seasons: [{ number: 1, episodes: [{ number: 1, servers: [{ name: 'S', url: 'https://a.example.com/' + id }] }] }], cast: [], ...o });
const local = (title, o = {}) => ({ id: 'l' + title, title, type: 'movie', hub: 'eng', year: '2020', seasons: [{ number: 1, episodes: [{ number: 1, link: 'https://mine.example.com/x', servers: [{ name: 'M', url: 'https://mine.example.com/x' }] }] }], ...o });

(async () => {
  store.works.push(
    local('Linked', { sid: 'eng-movie-1001' }),                 // مربوط ولسه في الموقع
    local('الحلقة الأولى'),                                      // نفس اسم عمل الموقع بس بحروف مختلفة
    local('Gone', { sid: 'eng-movie-9999', published_at: 'x' }), // اتمسح من الموقع
    local('OnlyMine'));                                          // مش في الموقع
  const r = applySync([
    site('eng-movie-1001', 'Linked'),
    site('eng-movie-1002', 'الحلقه الاولي'),
    site('eng-movie-1003', 'Brand New', { type: 'series', hub: 'anime', year: '2019',
      seasons: [{ number: 1, episodes: [{ number: 1, id: 'e1', title: 'الحلقة 1', servers: [{ name: 'A', url: 'https://s.example.com/1' }] }] }], cast: [{ name: 'Actor', role: 'Main', img: '' }] })]);
  console.log(r);
  assert.deepEqual([r.total, r.added, r.linked, r.unlinked, r.already], [3, 1, 1, 1, 1]);
  const by = t => store.works.find(w => w.title === t);
  assert.equal(by('Linked').sid, 'eng-movie-1001');
  assert.equal(by('الحلقة الأولى').sid, 'eng-movie-1002');                                   // اتربط بدل ما يتكرر
  assert.equal(by('الحلقة الأولى').seasons[0].episodes[0].link, 'https://mine.example.com/x'); // لينكاتي ماتلمستش
  assert.ok(!by('Gone').sid && !by('Gone').published_at);                                        // فك الربط
  assert.ok(!by('OnlyMine').sid);
  const nw = by('Brand New');
  assert.equal(nw.sid, 'eng-movie-1003'); assert.ok(nw.published_at); assert.equal(nw.hub, 'anime'); assert.equal(nw.type, 'series');
  assert.equal(nw.seasons[0].episodes[0].servers[0].url, 'https://s.example.com/1'); assert.equal(nw.cast[0].name, 'Actor');
  assert.equal(store.works.length, 5);
  // تاني مرة = مفيش تغيير ومفيش تكرار
  const r2 = applySync([site('eng-movie-1001', 'Linked'), site('eng-movie-1002', 'الحلقه الاولي'), site('eng-movie-1003', 'Brand New', { type: 'series' })]);
  assert.deepEqual([r2.added, r2.linked, r2.unlinked, r2.already], [0, 0, 0, 3]); assert.equal(store.works.length, 5);
  // قاعدة جديدة فاضية: كل الربط بيتفك والقائمة مبتتمسحش
  const r3 = applySync([]); assert.equal(r3.unlinked, 3); assert.equal(store.works.length, 5); assert.ok(store.works.every(w => !w.sid));
  // فشل القراءة مبيغيّرش حاجة
  const snap = JSON.stringify(store.works);
  await assert.rejects(syncFromSite({ loadAll: async () => { throw new Error('boom'); } })); assert.equal(JSON.stringify(store.works), snap);
  // ---- الاستخراج: بيتخطى الموجود في القائمة (أعمال الموقع منهم) بالاسم حتى لو الحروف مختلفة
  applySync([site('eng-movie-1001', 'Linked'), site('eng-movie-1004', 'Inception', { alt_title: 'استهلال' })]);
  assert.ok(ingest.findAdded({ ext_id: 'u1', title: 'Inception', year: '2020' }));
  assert.ok(ingest.findAdded({ ext_id: 'u2', title: 'استهلال', year: '' }));              // بالاسم البديل
  assert.ok(ingest.findAdded({ ext_id: 'u3', title: 'الحلقه الاولي', year: '2020' }));
  assert.ok(!ingest.findAdded({ ext_id: 'u4', title: 'Inception', year: '1999' }));        // سنة مختلفة = عمل تاني
  assert.ok(!ingest.findAdded({ ext_id: 'u5', title: 'Never Seen' }));
  console.log('SYNC OK'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
