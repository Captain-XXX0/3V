// اختبارات الأمان: فحص العناوين الخاصة (SSRF) • الجلسات (إبطال الكوكي) • التخزين • تصدير SQL
// node --test tests/security.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vhub-sec-'));
process.env.DATA_DIR = DIR;
process.env.ADMIN_PASSWORD = 'correct-horse-battery';

const { isPrivateIp, httpGet } = require('../server/http');

test('SSRF: كل صيغ العناوين الخاصة مرفوضة', () => {
  const bad = ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', 'fec0::1',
    '::ffff:7f00:1', '::ffff:c0a8:101', '::ffff:a9fe:a9fe', '::ffff:127.0.0.1', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not-an-ip', ''];
  for (const ip of bad) assert.ok(isPrivateIp(ip), 'لازم يترفض: ' + ip);
});
test('SSRF: العناوين العامة مقبولة', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.ok(!isPrivateIp(ip), 'لازم يتقبل: ' + ip);
});
test('SSRF: الطلب لـ localhost بكل الصيغ مرفوض فعلاً (مش بس الدالة)', async () => {
  const srv = http.createServer((q, r) => r.end('secret')).listen(0);
  const port = srv.address().port;
  try {
    for (const u of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::ffff:7f00:1]:${port}/`, `http://0x7f.1:${port}/`])
      await assert.rejects(() => httpGet(u, { timeout: 3000 }), /شبكة خاصة|مرفوض/, u);
  } finally { srv.close(); }
});

test('الجلسات: تسجيل الخروج/تغيير الباسورد بيبطّلوا الكوكي القديم', () => {
  const auth = require('../server/auth');
  const issue = () => { const res = { h: {}, setHeader(k, v) { this.h[k] = v; } }; auth.setSession({ headers: {}, secure: false }, res); return res.h['Set-Cookie'].split(';')[0]; };
  const reqWith = c => ({ headers: { cookie: c } });
  const c1 = issue();
  assert.ok(auth.authed(reqWith(c1)), 'الكوكي الجديد لازم يشتغل');
  auth.revokeSessions();
  assert.ok(!auth.authed(reqWith(c1)), 'الكوكي القديم لازم يبطل');
  const c2 = issue();
  assert.ok(auth.authed(reqWith(c2)), 'كوكي جديد بعد الإبطال بيشتغل');
  assert.ok(!auth.authed(reqWith(c2.slice(0, -3) + 'abc')), 'توقيع متعدّل مرفوض');
  assert.ok(!auth.authed({ headers: {} }), 'من غير كوكي مرفوض');
});
test('الباسورد: الصح بيعدّي والغلط لأ', () => {
  const auth = require('../server/auth');
  assert.ok(auth.passwordOk('correct-horse-battery'));
  assert.ok(!auth.passwordOk('wrong'));
  assert.ok(!auth.passwordOk(''));
});

test('التخزين: حفظ ثم تحميل + نسخة أمان بتتدوّر', async () => {
  const st = require('../server/store');
  st.store.works.push(st.normalizeWork({ title: 'اختبار', type: 'movie' }));
  st.saveStore(); await st.whenSaved();
  const file = path.join(DIR, 'my_list_data.json');
  assert.ok(fs.existsSync(file));
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).works[0].title, 'اختبار');
  for (let i = 0; i < 8; i++) { st.snapshotFile('t'); await new Promise(r => setTimeout(r, 2)); }
  const left = fs.readdirSync(path.join(DIR, 'backups', 'manual')).filter(f => f.startsWith('t-'));
  assert.strictEqual(left.length, 5);
  st.loadStore();
  assert.strictEqual(st.store.works[0].title, 'اختبار');
});

test('تصدير SQL: جداول VibeHub، بدون @wid، والـID ثابت للعمل غير المنشور', () => {
  let buildSql;
  try { ({ buildSql } = require('../server/sitedb')); } catch (e) { if (e.code === 'MODULE_NOT_FOUND') return; throw e; }   // mysql2 مش متسطّب
  const w = [{ title: "O'Brien \\ show", type: 'series', hub: 'eng', year: '2020', seasons: [{ number: 1, episodes: [{ number: 1, servers: [{ name: 'a', url: 'https://ok.ru/video/1' }] }, { number: 2, link: '' }] }] },
    { title: 'فيلم', type: 'movie', hub: 'arabic', sid: 'arabic-movie-1005', seasons: [{ number: 1, episodes: [{ number: 1, link: 'https://youtu.be/abcdefg' }] }] }];
  const a = buildSql(w), b = buildSql(w);
  assert.strictEqual(a.sql.replace(/^--.*بتاريخ.*$/m, ''), b.sql.replace(/^--.*بتاريخ.*$/m, ''), 'نفس المدخلات = نفس الـSQL');
  assert.strictEqual(a.n, 2);
  assert.ok(!/@wid/.test(a.sql));
  assert.ok(/INSERT INTO `media`/.test(a.sql) && /INSERT INTO `servers`/.test(a.sql) && !/CREATE TABLE/.test(a.sql));
  assert.ok(/eng-series-x[0-9a-f]{10}/.test(a.sql) && a.sql.includes("'arabic-movie-1005'"));
  assert.ok(a.sql.includes("O''Brien \\\\ show"), 'الاقتباس والـbackslash متهرّبين');
});
