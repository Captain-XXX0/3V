// قائمتي: شبكة بوسترات + فلاتر + إضافة يدوي + نشر/تصدير
'use strict';
import { $, html, mount as paint, icon, api, run, toast, confirmDlg, posterBox, debounce, on, esc, bus, HUBS, typeLabel } from '../lib.js';
import { startJob, isActive, openJob } from '../parts/jobs.js';
import { S, getWorks } from '../state.js';
import { syncText } from './settings.js';

const F = (S.libF ||= { q: '', type: '', status: '', sort: 'new' });
const STATUS = [['', 'كل الحالات'], ['missing', 'لسه ناقص'], ['full', 'مكتمل اللينكات'], ['done', 'متعلّم "خلصت"'], ['pub', 'منشور في الموقع'], ['unpub', 'مش منشور']];
const pct = w => w.total ? w.filled / w.total : 0;

function card(w) {
  const p = Math.round(pct(w) * 100), full = w.total && w.filled === w.total;
  const badges = `${w.sid ? `<span class="badge ac">${icon('cloud').s}منشور</span>` : ''}${w.done ? `<span class="badge ok">${icon('check').s}خلصت</span>` : ''}`;
  return html`<article class="pc" data-id="${w.id}" data-hub="${w.hub || ''}">
    <div class="pc-media">${posterBox(w.poster, w.title, `<div class="badges">${badges}</div>`)}
      <a class="pc-open" href="#/work/${w.id}" aria-label="فتح ${esc(w.title)}"></a>
      <div class="pc-acts">${w.sid ? html`<button class="act site" data-sdel title="مسح من الموقع نهائي (ومن قائمتك)" aria-label="مسح من الموقع">${icon('cloudOff')}<span>من الموقع</span></button>` : ''}<button class="act" data-del title="مسح من قائمتك بس (مش بيتمسح من الموقع)" aria-label="مسح من قائمتك">${icon('trash')}<span>حذف</span></button></div></div>
    <a class="pc-t" href="#/work/${w.id}">${w.title}</a>
    <div class="pc-m"><span class="tp ${w.type === 'movie' ? 'movie' : 'series'}">${typeLabel(w.type)}</span>${HUBS[w.hub] ? html`<span class="tp hub">${HUBS[w.hub]}</span>` : ''}${w.year ? html`<span>${w.year}</span>` : ''}${w.link_status ? html`<span>• ${w.link_status}</span>` : ''}</div>
    <div class="progress" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i class="${full ? 'full' : ''}" style="width:${p}%"></i></div>
    <div class="pc-prog"><span>${w.filled}/${w.total} ${w.type === 'movie' ? 'لينك' : 'حلقة'}</span><span>${p}%</span></div></article>`;
}
function filtered(list) {
  const q = F.q.trim().toLowerCase();
  let a = list.filter(w => (!q || w.title.toLowerCase().includes(q)) && (!F.type || w.type === F.type) && (
    !F.status || (F.status === 'missing' && w.filled < w.total) || (F.status === 'full' && w.total && w.filled === w.total) || (F.status === 'done' && w.done) || (F.status === 'pub' && w.sid) || (F.status === 'unpub' && !w.sid)));
  if (F.sort === 'title') a = [...a].sort((x, y) => x.title.localeCompare(y.title, 'ar'));
  else if (F.sort === 'missing') a = [...a].sort((x, y) => pct(x) - pct(y));
  return a;
}

export function mount({ el }) {
  const skeleton = html`<div class="grid">${Array.from({ length: 10 }, () => html`<div><div class="sk poster-sk"></div><div class="sk line"></div><div class="sk line s"></div></div>`)}</div>`;
  mount_(el);
  function mount_(root) {
    paint(root, html`<div class="view-head"><div><h1>قائمتي</h1><p id="cnt" class="muted"></p></div>
      <div class="row"><button class="btn" id="manual">${icon('plus')}إضافة يدوي</button><button class="btn" id="syncSite" title="بيسحب أي عمل في الموقع مش عندك في القائمة ويعلّمه منشور">${icon('cloud')}مزامنة الموقع</button><button class="btn" id="sql">${icon('download')}تصدير SQL</button><button class="btn primary" id="pubNew" title="بينشر الأعمال اللي لسه مش في الموقع بس — واللي موجود بيتخطاه">${icon('publish')}نشر الجديد</button><button class="btn" id="pubAll" title="بيحدّث كل أعمال القائمة في الموقع (المنشور بيتحدّث واللي لسه بيتضاف)">${icon('refresh')}تحديث الكل</button></div></div>
      <div class="toolbar"><input class="input search" id="lf" type="search" placeholder="ابحث جوه قائمتك…" value="${F.q}" aria-label="بحث في القائمة">
        <div class="seg" id="lt" role="group" aria-label="النوع">${[['', 'الكل'], ['series', 'مسلسلات'], ['movie', 'أفلام']].map(([v, t]) => html`<button data-v="${v}" class="${F.type === v ? 'on' : ''}">${t}</button>`)}</div>
        <select class="select sm" id="ls" style="width:auto" aria-label="الحالة">${STATUS.map(([v, t]) => html`<option value="${v}" ${F.status === v ? 'selected' : ''}>${t}</option>`)}</select>
        <select class="select sm" id="lo" style="width:auto" aria-label="الترتيب">${[['new', 'الأحدث'], ['title', 'الاسم'], ['missing', 'الأقل اكتمالاً']].map(([v, t]) => html`<option value="${v}" ${F.sort === v ? 'selected' : ''}>${t}</option>`)}</select></div>
      <div id="lgrid">${skeleton}</div>`);
  }
  const grid = $('#lgrid', el);
  const draw = () => {
    const all = S.works || [], arr = filtered(all);
    $('#cnt', el).textContent = arr.length === all.length ? `${all.length} عمل` : `${arr.length} من ${all.length} عمل`;
    paint(grid, !all.length
      ? html`<div class="grid"><div class="empty">${icon('film')}<b>القائمة فاضية</b><span>ابحث عن عمل من الشريط اللي فوق، أو أضف عمل يدوي</span><button class="btn primary" id="manual2">${icon('plus')}إضافة يدوي</button></div></div>`
      : !arr.length ? html`<div class="grid"><div class="empty">${icon('search')}<b>مفيش أعمال بالفلتر ده</b><button class="btn" id="clr">مسح الفلاتر</button></div></div>`
      : html`<div class="grid">${arr.map(card)}</div>`);
    const m2 = $('#manual2', el); if (m2) m2.onclick = manualAdd;
    const c = $('#clr', el); if (c) c.onclick = () => { Object.assign(F, { q: '', type: '', status: '' }); mount_(el); bind(); draw(); };
  };
  function bind() {
    $('#lf', el).oninput = debounce(e => { F.q = e.target.value; draw(); }, 80);
    on($('#lt', el), 'click', 'button', (e, b) => { F.type = b.dataset.v; [...$('#lt', el).children].forEach(x => x.classList.toggle('on', x === b)); draw(); });
    $('#ls', el).onchange = e => { F.status = e.target.value; draw(); }; $('#lo', el).onchange = e => { F.sort = e.target.value; draw(); };
    $('#syncSite', el).onclick = e => run(e.currentTarget, async () => { const r = await api('/api/settings/sync', { method: 'POST' }); S.works = null; toast(syncText(r)); await getWorks(draw).then(draw); });
    $('#manual', el).onclick = manualAdd; $('#sql', el).onclick = () => { location.href = '/api/export-sql'; };
    const pub = mode => async e => {
      const btn = e.currentTarget;
      if (isActive('publish')) { toast('فيه نشر شغّال دلوقتي — دي تفاصيله'); return openJob('publish'); }
      const all = S.works || [], fresh = all.filter(w => !w.sid).length;
      const ok = mode === 'new'
        ? await confirmDlg({ title: 'نشر الجديد', message: `هينشر الأعمال اللي لسه مش في الموقع بس (${fresh} عمل مش مربوط). اللي موجود في الموقع بالفعل هيتخطّاه ومش هيتعاد رفعه. بيشتغل في الخلفية وتقدر تتنقل بين الصفحات.`, ok: 'انشر الجديد' })
        : await confirmDlg({ title: 'تحديث الكل', message: `هيتحدّث كل أعمال قائمتك (${all.length}) في الموقع: المنشور بيتحدّث واللي لسه مش منشور بيتضاف. بيشتغل في الخلفية وتقدر تتنقل بين الصفحات.`, ok: 'حدّث الكل' });
      if (!ok) return;
      run(btn, () => startJob('publish', { mode }));
    };
    $('#pubNew', el).onclick = pub('new'); $('#pubAll', el).onclick = pub('all');
  }
  bind();
  on(grid, 'click', '[data-del]', async (e, b) => {
    const id = b.closest('.pc').dataset.id, w = S.works.find(x => x.id === id);
    if (!await confirmDlg({ title: 'مسح من قائمتك', message: html`تمسح «${w.title}» من قائمتك؟ (مش بيتمسح من الموقع)`, ok: 'امسح', danger: true })) return;
    run(b, async () => { await api('/api/works/' + id, { method: 'DELETE' }); S.works = S.works.filter(x => x.id !== id); draw(); toast('اتمسح من قائمتك'); });
  });
  on(grid, 'click', '[data-sdel]', async (e, b) => {
    const id = b.closest('.pc').dataset.id, w = S.works.find(x => x.id === id);
    if (!await confirmDlg({ title: 'مسح من الموقع', message: html`هيتمسح «${w.title}» من الموقع نفسه نهائياً (مع حلقاته وسيرفراته) ومن قائمتك كمان. متأكد؟`, ok: 'امسح نهائياً', danger: true })) return;
    run(b, async () => { await api('/api/site/works/' + encodeURIComponent(w.sid), { method: 'DELETE' }); S.works = S.works.filter(x => x.id !== id); draw(); toast('اتمسح من الموقع ومن قائمتك'); });
  });
  // نعرض اللي في الكاش فوراً وبعدين نحدّث في الخلفية
  const onJob = () => { if (!document.contains(el)) return; getWorks(draw).then(draw).catch(() => {}); };
  bus.addEventListener('jobchange', onJob);
  getWorks(draw).then(draw).catch(e => paint(grid, html`<div class="note bad">${e.message}</div>`));
  return () => bus.removeEventListener('jobchange', onJob);
}

export function manualAdd() {
  const m = modal({ title: 'إضافة عمل يدوي', size: 'md', body: html`<div class="form">
      <div class="field full"><label for="m_t">الاسم</label><input id="m_t" class="input" autofocus></div>
      <div class="field"><label for="m_ty">النوع</label><select id="m_ty" class="select"><option value="series">مسلسل</option><option value="movie">فيلم</option></select></div>
      <div class="field"><label for="m_h">القسم</label><select id="m_h" class="select">${Object.entries(HUBS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></div>
      <div class="field"><label for="m_y">السنة</label><input id="m_y" class="input" inputmode="numeric"></div>
      <div class="field" data-s><label for="m_s">عدد المواسم</label><input id="m_s" class="input" type="number" value="1" min="1"></div>
      <div class="field" data-s><label for="m_e">حلقات كل موسم</label><input id="m_e" class="input" type="number" value="10" min="1"></div></div>`,
    footer: html`<button class="btn primary" id="m_ok">إضافة وفتح</button><button class="btn ghost" data-close>إلغاء</button>` });
  const ty = m.$('#m_ty'); ty.onchange = () => m.$$('[data-s]').forEach(x => { x.hidden = ty.value === 'movie'; });
  const submit = () => run(m.$('#m_ok'), async () => {
    const title = m.$('#m_t').value.trim(); if (!title) { m.$('#m_t').focus(); return toast('اكتب الاسم', 'err'); }
    const type = ty.value, ns = type === 'movie' ? 1 : Math.min(30, +m.$('#m_s').value || 1), ne = type === 'movie' ? 1 : Math.min(500, +m.$('#m_e').value || 1);
    const seasons = Array.from({ length: ns }, (_, s) => ({ number: s + 1, episodes: Array.from({ length: ne }, (_, k) => ({ number: k + 1, title: '', link: '', servers: [] })) }));
    const r = await api('/api/works', { method: 'POST', body: { work: { title, type, hub: m.$('#m_h').value, year: m.$('#m_y').value, seasons } } });
    S.works = null; m.close(); location.hash = '#/work/' + r.id;
  });
  m.$('#m_ok').onclick = submit; m.body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') submit(); });
}
