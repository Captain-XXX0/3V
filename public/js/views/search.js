// نتايج البحث الخارجي (TMDB / TVmaze / iTunes / Jikan / Wikipedia) + إضافة للقائمة
'use strict';
import { $, html, mount as paint, icon, api, run, toast, posterBox, on, esc, SRC } from '../lib.js';
import { S, loadCfg } from '../state.js';

const skeleton = html`<div class="grid">${Array.from({ length: 10 }, () => html`<div><div class="sk poster-sk"></div><div class="sk line"></div><div class="sk line s"></div></div>`)}</div>`;

async function addResult(r, open) {
  let seasons = null;
  if (r.type === 'series') { try { seasons = (await api(`/api/seasons?source=${r.source}&id=${encodeURIComponent(r.ext_id)}`)).seasons; } catch (_) { /* هنضيفه من غير مواسم */ } }
  if (seasons) seasons = seasons.map(s => ({ number: s.number, episodes: s.episodes.map(e => ({ number: e.number, title: e.title || '', link: '', servers: [] })) }));
  const res = await api('/api/works', { method: 'POST', body: { fromResult: r, seasons } });
  S.works = null;
  toast(res.duplicate ? 'العمل موجود قبل كده في قائمتك' : 'اتضاف لقائمتك');
  if (open || res.duplicate) location.hash = '#/work/' + res.id;
}

export function mount({ el, query, signal }) {
  const q = (query.q || '').trim();
  paint(el, html`<div class="view-head"><div><h1>نتايج البحث</h1><p id="sub" class="muted"></p></div></div><div id="res"></div>`);
  const box = $('#res', el), sub = $('#sub', el);
  const draw = () => {
    const list = S.results || [], hasKey = S.cfg && S.cfg.tmdb_key;
    sub.textContent = S.searchQ ? `«${S.searchQ}» — ${list.length} نتيجة` : '';
    paint(box, html`<div class="stack">
      ${!hasKey ? html`<div class="note">${icon('info')}<span>ضيف مفتاح TMDB من <a href="#/settings/search">الإعدادات</a> عشان تظهر نتايج أدق وصور خلفية.</span></div>` : ''}
      ${(S.errors || []).length ? html`<div class="note warn">${icon('alert')}<span>${(S.errors || []).map(e => html`${e}<br>`)}</span></div>` : ''}
      <div class="grid">${list.length ? list.map((r, i) => html`<article class="pc" data-i="${i}">
        ${posterBox(r.poster, r.title, `<div class="badges"><span class="badge">${esc(SRC[r.source] || r.source)}</span></div>`)}
        <div class="pc-t">${r.title}</div><div class="pc-m"><span>${r.year}</span><span>• ${r.category}</span>${r.rating ? html`<span>• ⭐ ${r.rating}</span>` : ''}</div>
        <div class="row" style="gap:6px;margin-top:2px"><button class="btn primary sm grow" data-add>${icon('plus')}أضف</button><button class="btn sm grow" data-open>${icon('edit')}افتح</button></div></article>`)
        : html`<div class="empty">${icon('search')}<b>مفيش نتايج</b><span>جرّب اسم تاني أو بالإنجليزي</span></div>`}</div></div>`);
  };
  on(box, 'click', '[data-add],[data-open]', (e, b) => { const r = S.results[+b.closest('.pc').dataset.i]; run(b, () => addResult(r, 'open' in b.dataset)); });
  (async () => {
    if (!q) { if (S.results) return draw(); return paint(box, html`<div class="empty">${icon('search')}<b>ابحث عن عمل</b><span>اكتب الاسم في الشريط اللي فوق (واضغط /) — البحث بيجيب من TMDB وTVmaze وiTunes وJikan وWikipedia.</span></div>`); }
    S.searchQ = q;
    const gq = $('#gq'); if (gq) gq.value = q;
    if (S.cacheQ === q && S.results) return draw();            // نفس البحث: من غير طلب جديد
    paint(box, skeleton);
    try { await loadCfg(); const r = await api('/api/search?q=' + encodeURIComponent(q), { signal }); S.results = r.results; S.errors = r.errors; S.cacheQ = q; }
    catch (e) { if (e.name === 'AbortError') return; toast(e.message, 'err'); S.results = []; S.errors = []; }
    draw();
  })();
}
