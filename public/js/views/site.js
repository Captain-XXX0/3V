// أعمال الموقع (قاعدة البيانات): فلاتر + تعديل (استيراد لقائمتك) + حذف
'use strict';
import { $, html, mount as paint, icon, api, run, toast, confirmDlg, on, debounce, imgSrc, HUBS, typeLabel } from '../lib.js';
import { S } from '../state.js';

const F = (S.siteF ||= { q: '', hub: '', type: '', missing: false });

export function mount({ el, signal }) {
  paint(el, html`<div class="view-head"><div><h1>أعمال الموقع</h1><p class="muted" id="cnt">بقرا من قاعدة بيانات الموقع…</p></div><button class="btn" id="refresh">${icon('refresh')}تحديث</button></div><div id="body"><div class="stack">${Array.from({ length: 6 }, () => html`<div class="sk" style="height:64px"></div>`)}</div></div>`);
  const body = $('#body', el); let data = [];
  const draw = () => {
    const q = F.q.trim().toLowerCase();
    const arr = data.filter(w => (!q || (w.title + ' ' + w.alt_title).toLowerCase().includes(q)) && (!F.hub || w.hub === F.hub) && (!F.type || w.type === F.type) && (!F.missing || w.missing));
    $('#cnt', el).textContent = `${data.length} عمل في الموقع` + (arr.length !== data.length ? ` • ${arr.length} بعد الفلتر` : '');
    $('#tbl', el).innerHTML = arr.length ? html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>الاسم</th><th>القسم</th><th>النوع</th><th>حلقات</th><th>سيرفرات</th><th>ناقص</th><th></th></tr></thead><tbody>${arr.map(w => html`<tr data-id="${w.id}">
      <td>${w.poster ? html`<img src="${imgSrc(w.poster)}" alt="" loading="lazy" decoding="async">` : ''}</td>
      <td><div class="t">${w.title}</div><div class="sub">${w.year} ${w.id}</div></td><td>${HUBS[w.hub] || w.hub}</td><td>${typeLabel(w.type)}</td><td>${w.episodes}</td><td>${w.servers}</td>
      <td>${w.missing ? html`<span class="pill warn">${w.missing}</span>` : html`<span class="pill ok">${icon('check')}</span>`}</td>
      <td><div class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" data-o>${icon('edit')}تعديل</button><button class="btn danger sm icon" data-d aria-label="حذف من الموقع">${icon('trash')}</button></div></td></tr>`)}</tbody></table></div>`.s
      : html`<div class="empty">${icon('globe')}<b>مفيش أعمال بالفلتر ده</b></div>`.s;
  };
  async function load() {
    try { data = await api('/api/site/works', { signal }); }
    catch (e) { if (e.name === 'AbortError') return; paint(body, html`<div class="note bad">${icon('alert')}<span>${e.message}<br>اضبط اتصال القاعدة من <a href="#/settings/db">الإعدادات</a>.</span></div>`); $('#cnt', el).textContent = ''; return; }
    paint(body, html`<div class="toolbar"><input class="input search" id="sq" type="search" placeholder="ابحث في أعمال الموقع…" value="${F.q}" aria-label="بحث">
      <select class="select sm" id="sh" style="width:auto"><option value="">كل الأقسام</option>${Object.entries(HUBS).map(([k, v]) => html`<option value="${k}" ${F.hub === k ? 'selected' : ''}>${v}</option>`)}</select>
      <select class="select sm" id="st" style="width:auto"><option value="">الكل</option><option value="series" ${F.type === 'series' ? 'selected' : ''}>مسلسلات</option><option value="movie" ${F.type === 'movie' ? 'selected' : ''}>أفلام</option></select>
      <label class="switch"><input id="sm" type="checkbox" ${F.missing ? 'checked' : ''}><i></i>الناقص بس</label></div><div id="tbl"></div>`);
    $('#sq', el).oninput = debounce(e => { F.q = e.target.value; draw(); }, 80);
    $('#sh', el).onchange = e => { F.hub = e.target.value; draw(); }; $('#st', el).onchange = e => { F.type = e.target.value; draw(); }; $('#sm', el).onchange = e => { F.missing = e.target.checked; draw(); };
    draw();
  }
  $('#refresh', el).onclick = e => run(e.currentTarget, load);
  on(el, 'click', '[data-o]', (e, b) => run(b, async () => { const id = b.closest('tr').dataset.id; const r = await api(`/api/site/works/${encodeURIComponent(id)}/import`, { method: 'POST' }); S.works = null; location.hash = '#/work/' + r.id; }));
  on(el, 'click', '[data-d]', async (e, b) => {
    const id = b.closest('tr').dataset.id, w = data.find(x => x.id === id);
    if (!await confirmDlg({ title: 'حذف من الموقع', message: html`هيتمسح «${w.title}» من الموقع نفسه نهائياً (مع حلقاته وسيرفراته). متأكد؟`, ok: 'احذف نهائياً', danger: true })) return;
    run(b, async () => { await api('/api/site/works/' + encodeURIComponent(id), { method: 'DELETE' }); data = data.filter(x => x.id !== id); S.works = null; draw(); toast('اتمسح من الموقع'); });
  });
  load();
}
