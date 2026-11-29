// اختبار أوفلاين لمنطق الكاست والتعبئة التلقائية (بدون إنترنت): node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'vhub-t-'));

// نستبدل httpJson قبل تحميل providers (هو بياخده destructured)
const http = require('../server/http');
let routes = {}, calls = [];
http.httpJson = async url => {
  calls.push(url);
  for (const [re, fn] of routes) { const m = re.exec(url); if (m) { const r = await fn(url, m); if (r instanceof Error) throw r; return r; } }
  throw new Error('HTTP 404');
};
const P = require('../server/providers');
const setRoutes = list => { routes = list; calls = []; };
const tmdbSearchRes = (id, title, year, extra = {}) => ({ results: [{ id, media_type: extra.media || 'tv', name: title, title, first_air_date: year + '-01-01', release_date: year + '-01-01', genre_ids: extra.genres || [16], original_language: 'ja', poster_path: '/p.jpg' }] });
const tmdbDetails = cast => ({ original_name: 'Orig', vote_average: 8.1, genres: [{ id: 16, name: 'Animation' }], original_language: 'ja', networks: [{ name: 'MBS' }], episode_run_time: [24], poster_path: '/p.jpg', backdrop_path: '/b.jpg', credits: { cast }, content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-MA' }] } });

test('mergeCast: يملّي الصور من غير ما يمسح الأسماء', () => {
  const m = P.mergeCast([{ name: 'Yuji Itadori', role: 'Main', img: '' }, { name: 'ممثل يدوي', role: 'X', img: '' }], [{ name: 'yuji itadori', role: 'Hero', img: 'http://i/1.jpg' }]);
  assert.equal(m.length, 2); assert.equal(m[0].img, 'http://i/1.jpg'); assert.equal(m[1].name, 'ممثل يدوي');
  assert.deepEqual(P.mergeCast([{ name: 'A', img: 'x' }], [{ name: 'B', img: 'y' }]).map(c => c.name), ['A']);   // عنده صور: متتغيّرش
  assert.equal(P.mergeCast([], [{ name: 'B', img: 'y' }]).length, 1);
});

test('Jikan: 429 مؤقتة → بيعيد المحاولة والكاست بيترجّع', async () => {
  let n = 0;
  setRoutes([
    [/anime\/5\/full/, () => ({ data: { duration: '24 min per ep' } })],
    [/anime\/5\/characters/, () => (++n < 2 ? new Error('HTTP 429') : { data: [{ role: 'Main', character: { name: 'Gojo', images: { jpg: { image_url: 'http://i/g.jpg' } } } }] })],
  ]);
  const d = await P.detailsOf('jikan', 5, 'series', '');
  assert.equal(d.cast.length, 1); assert.equal(d.cast[0].name, 'Gojo'); assert.ok(n >= 2);
});

test('Jikan: /full فشل بس /characters تمام → الكاست لسه بيرجع', async () => {
  setRoutes([[/anime\/6\/full/, () => new Error('HTTP 404')], [/anime\/6\/characters/, () => ({ data: [{ role: 'Main', character: { name: 'Sukuna', images: {} } }] })]]);
  const d = await P.detailsOf('jikan', 6, 'series', '');
  assert.equal(d.cast[0].name, 'Sukuna');
});

test('enrichWork: المصدر الأول بدون كاست → بيجيب من بديل (TVmaze) والعمل بيتعلّم اتعبّى', async () => {
  setRoutes([
    [/search\/multi/, () => tmdbSearchRes(10, 'Jujutsu', '2020')],
    [/themoviedb\.org\/3\/tv\/10\?/, () => tmdbDetails([])],                       // TMDB: مفيش كاست
    [/tvmaze\.com\/search\/shows/, () => [{ show: { id: 77, name: 'Jujutsu', premiered: '2020-10-03', genres: ['Anime'], rating: {}, image: {} } }]],
    [/tvmaze\.com\/shows\/77/, () => ({ network: { name: 'MBS' }, averageRuntime: 24, _embedded: { cast: [{ person: { name: 'Junya Enoki', image: { medium: 'http://i/e.jpg' } }, character: { name: 'Yuji' } }] } })],
    [/itunes|jikan|wikipedia/, () => ({ results: [], data: [], query: { pages: {} } })],
  ]);
  const w = { title: 'Jujutsu', type: 'series', year: '2020', hub: 'anime', cast: [], seasons: [] };
  assert.equal(await P.enrichWork(w, null, 'KEY'), true);
  assert.equal(w.cast[0].name, 'Junya Enoki'); assert.equal(w.actors[0], 'Junya Enoki');
  assert.equal(w.enrich_v2, true); assert.equal(w.enrich_try, undefined);
});

test('enrichWork: فشل الشبكة → مبيتعلّمش enrich_v2 ويتعاد بعد فترة (مش للأبد)', async () => {
  setRoutes([[/./, () => new Error('fetch failed')]]);
  const w = { title: 'عمل قديم', type: 'series', year: '2023', cast: [], seasons: [] };
  assert.equal(await P.enrichWork(w, null, 'KEY'), false);
  assert.ok(!w.enrich_v2); assert.ok(w.enrich_try);
  assert.equal(P.enrichDue(w), false);                    // لسه في فترة الانتظار
  w.enrich_try = Date.now() - 6 * 60_000;
  assert.equal(P.enrichDue(w), true);                     // عدّت 5 دقايق → يجرّب تاني
  w.enrich_v2 = true; w.cast = [{ name: 'A', img: '' }]; delete w.enrich_try;
  assert.equal(P.enrichDue(w), false);                    // اتعبّى وفيه كاست
  w.cast = [];
  assert.equal(P.enrichDue(w), true);                     // اتعلّم قديمًا لكن الكاست فاضي → يجرّب
});

test('enrichWork: عمل متسجّل مسلسل وهو فيلم → بيلاقيه برضه', async () => {
  setRoutes([
    [/search\/multi/, () => tmdbSearchRes(99, 'Spider-Verse', '2023', { media: 'movie', genres: [16, 28] })],
    [/themoviedb\.org\/3\/movie\/99\?/, () => ({ original_title: 'Across', vote_average: 8.4, genres: [{ id: 16, name: 'Animation' }], original_language: 'en', runtime: 140, production_companies: [{ name: 'Sony' }], poster_path: '/p.jpg', backdrop_path: '/b.jpg', credits: { cast: [{ name: 'Shameik Moore', character: 'Miles', profile_path: '/m.jpg' }] }, release_dates: { results: [] } })],
    [/tvmaze|itunes|jikan|wikipedia/, () => ({ results: [], data: [], query: { pages: {} } })],
  ]);
  const w = { title: 'Spider-Verse', type: 'series', year: '2023', cast: [], seasons: [] };
  assert.equal(await P.enrichWork(w, null, 'KEY'), true);
  assert.equal(w.cast[0].name, 'Shameik Moore'); assert.equal(w.type, 'series');   // النوع المحفوظ مبيتغيّرش
});

test('findCast: مفيش نتايج خالص → cast فاضي مع سبب مفهوم', async () => {
  setRoutes([[/./, () => new Error('fetch failed')]]);
  const r = await P.findCast({ title: 'xx yy', type: 'series' }, 'K');
  assert.deepEqual(r.cast, []); assert.ok(r.source === '');
});
