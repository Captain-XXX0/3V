// مكوّن الاستخراج (بحث / تصفح / تحليل / استخراج السيرفرات): بيشتغل كشاشة كاملة أو جوه نافذة المحرر
// st = حالة محفوظة (بتفضل بين التنقلات). opt = { query, auto, useLabel, onUse }
'use strict';
import { $, $$, html, mount as paint, icon, safeUrl, scrapeCall, run, toast, clip, download, posterBox, on, modal, imgSrc, esc, raw, bus } from '../lib.js';
import { S, getWorks } from '../state.js';
import { findAdded, pickServers, countServers, maxServers } from './merge.js';
import { startJob, isActive, openJob } from './jobs.js';

const FLT = ['الكل', 'مسلسلات', 'أفلام', 'أنمي', 'كرتون'];
const HUB_UI = [['all', 'الكل'], ['arabic', 'عربي'], ['eng', 'أجنبي'], ['anime', 'أنمي'], ['cartoon', 'كرتون']];
const BFLT = ['الكل', 'مسلسلات', 'أفلام'];
const HUB_OVR = [['', 'تلقائي'], ['eng', 'أجنبي'], ['arabic', 'عربي'], ['anime', 'أنمي'], ['cartoon', 'كرتون']];
// السيرفرات اللي هتتضاف (فاضية = كلها). بتتحفظ في المتصفح وبتتطبّق على الاستخراج الواحد والجماعي
const SRV_KEY = 'vhub_srv';
const loadSrv = () => { try { const a = JSON.parse(localStorage.getItem(SRV_KEY) || '[]'); return Array.isArray(a) ? a.map(Number).filter(n => n > 0) : []; } catch { return []; } };
const saveSrv = set => { try { localStorage.setItem(SRV_KEY, JSON.stringify([...set])); } catch (_) { /* تجاهل */ } };
const parseSrcs = c => { try { const a = JSON.parse(c.sources || '[]'); if (Array.isArray(a) && a.length) return a.map(x => [x.id, x.name]); } catch (_) { /* افتراضي */ } return [['topcinema', 'توب سينما']]; };

const hero = m => html`<div class="hero">${posterBox(m.poster, m.title)}<div class="grow"><h2>${m.title || '—'}</h2>
  <div class="tags">${[m.kind, m.year, m.rating && '⭐ ' + m.rating, m.language].filter(Boolean).map(t => html`<span class="pill">${t}</span>`)}</div>
  <p>${m.overview || ''}</p>${m.actors && m.actors.length ? html`<p class="faint">الأبطال: ${m.actors.join('، ')}</p>` : ''}
  <div class="row" style="margin-top:10px">${safeUrl(m.trailer) ? html`<a class="btn sm" target="_blank" rel="noopener noreferrer" href="${safeUrl(m.trailer)}">${icon('play')}التريلر</a>` : ''}${m.poster ? html`<button class="btn sm" data-cp="${m.poster}">${icon('copy')}رابط البوستر</button>` : ''}</div></div></div>`;

export function mountScraper(box, opt = {}, st = {}) {
  if (!st.keep) Object.assign(st, { results: [], info: null, work: null, picked: new Set(), flt: 'الكل', fast: !S.cfg || S.cfg.src_fast !== false, msg: '', sel: -1, keep: true, srv: new Set(loadSrv()), mode: 'search', hub: 'all', bflt: 'الكل', bitems: [], bpage: 1, bmore: false, custom: '', bloaded: false, src: '', cached: false });
  const SRCS = parseSrcs(S.cfg || {});
  const curSrc = () => (SRCS.some(x => x[0] === st.src) ? st.src : '') || (SRCS.some(x => x[0] === (S.cfg || {}).src_active) ? S.cfg.src_active : SRCS[0][0]);

  paint(box, html`<div class="sc">
    <div class="sc-top"><div class="seg" id="modes" role="tablist"><button data-m="search" role="tab">${icon('search')}بحث</button><button data-m="browse" role="tab">${icon('folder')}تصفح</button></div>
      <div class="row" style="gap:8px"><span class="muted">المصدر:</span><div class="seg" id="srcs" role="group" aria-label="المصدر">${SRCS.map(([k, t]) => html`<button data-s="${k}">${t}</button>`)}</div></div></div>
    <form class="toolbar sc-form" style="margin:0"><input class="input search sc-q" type="search" placeholder="اسم فيلم أو مسلسل أو رابط مباشر من الموقع المختار…" value="${opt.query || st.q || ''}" autocomplete="off" aria-label="بحث في المصدر"><button class="btn primary">${icon('search')}بحث</button>
      <div class="seg" id="flt">${FLT.map(f => html`<button type="button" data-f="${f}" class="${f === st.flt ? 'on' : ''}">${f}</button>`)}</div>
      <label class="switch"><input type="checkbox" class="sc-fast" ${st.fast ? 'checked' : ''}><i></i>سريع</label></form>
    <div class="card brw" hidden style="display:grid;gap:12px"><div class="row"><div class="seg" id="bhub">${HUB_UI.map(([k, t]) => html`<button data-h="${k}">${t}</button>`)}</div><div class="seg" id="bflt">${BFLT.map(f => html`<button data-f="${f}">${f}</button>`)}</div></div>
      <form class="row br-custom" style="flex-wrap:nowrap"><input class="input sm grow" placeholder="أو الصق رابط قسم من الموقع (اختياري)…" autocomplete="off" aria-label="رابط قسم"><button class="btn sm">تصفّح الرابط</button></form>
      ${opt.modal && opt.onUse ? html`<div class="bulk br-bulk"><div class="row"><b>استخراج جماعي</b><span class="muted">عدد الأعمال</span><input class="input sm bk-n" type="number" min="1" max="200" value="50" style="width:84px" aria-label="العدد"><span class="muted bk-kind"></span></div>
        <div class="row"><span class="muted">القسم في الموقع:</span><select class="select sm bk-hub" style="width:auto" aria-label="القسم في الموقع" title="تلقائي = زي القسم اللي بتتصفحه فوق (أو بيتحدد من اسم العمل لو اخترت الكل)">${HUB_OVR.map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select><label class="switch"><input type="checkbox" class="bk-pub"><i></i>انشر في الموقع كمان</label></div>
        <div class="row"><span class="muted">السيرفرات اللي تتضاف:</span><div class="srvpick" data-max="8"></div></div>
        <div class="row"><button class="btn primary sm bk-go">${icon('bolt')}ابدأ الاستخراج الجماعي</button><span class="muted">بيشتغل في الخلفية — تقدر تتنقل وتوقّفه وتكمّله من الشريط اللي تحت.</span></div></div>` : ''}
      <div class="bgrid" id="bgrid"></div><div class="row" style="justify-content:center"><button class="btn br-more" hidden>${icon('download')}تحميل المزيد</button></div></div>
    <div class="sc-status" aria-live="polite"><div class="progress"><i></i></div><span class="msg"></span><button class="btn danger sm stop" hidden>${icon('stop')}إيقاف</button></div>
    <div class="sc-body"><div class="card sc-res"><h3>النتائج</h3><div class="sc-list muted">ابدأ بالبحث…</div></div><div class="sc-det"></div></div></div>`);
  const q = s => $(s, box);
  // اختيار السيرفرات (سيرفر 1 و3 مثلاً): فاضي = الكل
  const drawSrv = () => $$('.srvpick').forEach(el => {
    const max = Math.max(1, +el.dataset.max || 1);
    paint(el, html`<button type="button" class="chip ${st.srv.size ? '' : 'on'}" data-s="all">الكل</button>${Array.from({ length: max }, (_, i) => html`<button type="button" class="chip ${st.srv.has(i + 1) ? 'on' : ''}" data-s="${i + 1}">سيرفر ${i + 1}</button>`)}`);
  });
  const srvNote = () => { const n = $('.srv-note', det); if (n) n.textContent = st.srv.size && st.work ? `هيتضاف ${countServers(pickServers(st.work, st.srv))} سيرفر من ${countServers(st.work)}` : ''; };
  const onSrv = (e, b) => { const v = b.dataset.s; if (v === 'all') st.srv.clear(); else { const n = +v; st.srv.has(n) ? st.srv.delete(n) : st.srv.add(n); } saveSrv(st.srv); drawSrv(); srvNote(); };
  on(box, 'click', '.srvpick [data-s]', onSrv);
  let ctrl = null, popBd = null, dm = null;
  const origDet = q('.sc-det'), d = s => $(s, det);
  if (opt.modal) origDet.hidden = true;
  const added = r => findAdded(S.works, r);
  const addedMark = a => a ? `<span class="added-mark">${icon('check').s}${a.sid ? 'منشور في الموقع' : 'اتضاف للقائمة'}</span>` : '';

  let isBusy = false;
  const sync = () => {
    q('.sc-status').hidden = !(st.msg || isBusy);
    $$('.det-prog', det).forEach(p => { p.hidden = !isBusy; $('.dm', p).textContent = st.msg || ''; $('.stop2', p).hidden = !ctrl; });
    $$('.det-load .dm', det).forEach(x => { x.textContent = st.msg || 'بحلل العمل وبجيب المواسم والسيرفرات…'; });
  };
  const status = t => { st.msg = t; q('.msg').textContent = t; sync(); };
  const busy = b => { isBusy = b; q('.progress').classList.toggle('busy', b); q('.stop').hidden = !b; $$('.btn.primary', box).forEach(x => { x.disabled = b; }); $$('.btn.primary', det).forEach(x => { x.disabled = b; }); sync(); };
  q('.stop').onclick = () => ctrl && ctrl.abort();
  const call = async body => {
    ctrl = new AbortController(); busy(true);
    try { const r = await scrapeCall({ ...body, src: curSrc() }, { onMsg: m => status(m), signal: ctrl.signal }); st.cached = !!(r && r.cached); return r; }
    catch (e) { if (e.name === 'AbortError') status('اتوقف'); else { status('❌ ' + e.message); toast(e.message, 'err'); } return null; }
    finally { busy(false); ctrl = null; }
  };

  // ---------- النتايج (بحث)
  const drawList = () => {
    const l = q('.sc-list'); if (!st.results.length) return;
    l.className = 'sc-list';
    paint(l, html`${st.results.map((x, i) => html`<button class="ritem ${i === st.sel ? 'on' : ''}" data-i="${i}"><span>${x.title}${x.year ? ` (${x.year})` : ''}</span><small>${added(x) ? raw(addedMark(added(x))) : ''}${x.category || ''}</small></button>`)}`);
  };
  on(q('.sc-list'), 'click', '.ritem', (e, b) => analyze(+b.dataset.i));

  // ---------- التفاصيل (نافذة عامة فوق الشاشة لما opt.modal، وإلا لوحة جانبية)
  let det = origDet;
  const closePop = () => { det.classList.remove('pop'); if (popBd) popBd.remove(); popBd = null; };
  const openPop = () => { if (matchMedia('(max-width:860px)').matches) { det.classList.add('pop'); if (!popBd) { popBd = document.createElement('button'); popBd.className = 'overlay'; popBd.style.cssText = 'z-index:85;border:0;padding:0'; popBd.setAttribute('aria-label', 'إغلاق'); popBd.onclick = closePop; document.body.append(popBd); } } };
  const openDet = () => {
    if (!opt.modal) return openPop();
    if (dm) return;
    dm = modal({ title: 'استخراج وإضافة', size: 'lg', cls: 'sc-modal', body: html`<div class="sc-det"></div>`, onClose: () => { if (ctrl) ctrl.abort(); dm = null; det = origDet; } });
    det = dm.$('.sc-det');
    on(dm.el, 'click', '[data-cp]', (e, b) => clip(b.dataset.cp));
    on(dm.el, 'click', '[data-x]', () => dm && dm.close());
    on(dm.el, 'click', '.srvpick [data-s]', onSrv);
  };
  const closeDet = () => { closePop(); if (dm) dm.close(); };
  on(box, 'click', '[data-cp]', (e, b) => clip(b.dataset.cp));
  const prog = html`<div class="det-prog" hidden><span class="spinner"></span><span class="dm"></span><button class="btn danger sm stop2" hidden>${icon('stop')}إيقاف</button></div>`;
  const wireProg = () => { $$('.stop2', det).forEach(b => { b.onclick = () => ctrl && ctrl.abort(); }); sync(); };
  const known = () => { const a = added(st.lastR); return a ? html`<div class="note ok-note">${icon('check')}<span>${a.sid ? 'العمل ده منشور في الموقع بالفعل' : 'العمل ده موجود في قائمتك بالفعل'} — أي إضافة أو نشر هيحدّثه ومش هيعمل نسخة تانية.</span></div>` : ''; };
  // بعد الإضافة/النشر: علامة خضرا واضحة + اللي اتجاب (بانر/كاست/سيرفرات) + تحديث العلامات في الشبكة
  const refreshAdded = async () => { S.works = null; try { await getWorks(); } catch (_) { /* تجاهل */ } if (st.mode === 'browse') drawBrowse(); drawList(); };
  const showDone = (kind, r) => {
    const w = r.work || {}, cast = (w.cast || []).filter(c => c && c.name).slice(0, 8), s0 = r.stats || {};
    const box2 = d('.sc-done'); if (!box2) return;
    box2.hidden = false;
    paint(box2, html`<div class="done-h">${icon('check')}<b>${kind === 'site' ? (r.created ? 'اتنشر في الموقع' : 'اتحدّث في الموقع') + ` (${s0.episodes || 0} حلقة • ${s0.servers || 0} سيرفر)` : (r.duplicate ? `اتحدّث في قائمتك (اندمج ${r.merged || 0} حلقة)` : 'اتضاف لقائمتك بالسيرفرات')}</b></div>
      ${kind === 'site' ? html`<div class="done-b">${w.backdrop ? raw(`<img class="done-bd" src="${esc(imgSrc(w.backdrop))}" alt="" decoding="async">`) : html`<span class="pill warn">مفيش بانر</span>`}
        <div class="done-c">${cast.length ? cast.map(c => html`<span class="pill">${c.name}</span>`) : html`<span class="pill warn">مفيش كاست</span>`}</div></div>` : ''}
      <div class="row"><a class="btn sm" href="#/work/${r.id}" data-x>${icon('edit')}فتح في المحرر</a></div>`);
    const pub = d('.sc-pub'); if (pub && kind === 'site') pub.lastChild.textContent = 'تحديث في الموقع';
    refreshAdded();
  };

  function drawInfo() {
    const i = st.info, m = i.meta, rs = i.result;
    paint(det, html`<div class="card stack">${known()}${hero({ title: m.title || rs.title, kind: rs.category || 'مسلسل', year: m.year, rating: m.rating, language: m.language, poster: i.poster, overview: m.overview, actors: m.actors, trailer: m.trailer })}
      <div><h3 style="margin-bottom:10px">اختار المواسم</h3><div class="chips" id="seasons"></div></div>
      <div class="row"><button class="btn primary sc-ex">${icon('download')}استخراج المواسم المحددة</button><button class="btn sc-all">تحديد الكل</button><button class="btn ghost sc-none">إلغاء التحديد</button>${st.cached ? html`<button class="btn ghost sm sc-fresh" title="تجاهل الكاش وتحليل من جديد">${icon('refresh')}تحليل من جديد</button>` : ''}</div>${prog}</div>`);
    const draw = () => paint(d('#seasons'), html`${i.seasons.map(s => html`<button class="chip ${st.picked.has(s.number) ? 'on' : ''}" data-n="${s.number}">الموسم ${s.number} • ${s.episodes.length} حلقة</button>`)}`);
    draw(); wireProg();
    on(d('#seasons'), 'click', '.chip', (e, c) => { const n = +c.dataset.n; st.picked.has(n) ? st.picked.delete(n) : st.picked.add(n); c.classList.toggle('on'); });
    d('.sc-all').onclick = () => { st.picked = new Set(i.seasons.map(s => s.number)); draw(); }; d('.sc-none').onclick = () => { st.picked.clear(); draw(); };
    const fr = d('.sc-fresh'); if (fr) fr.onclick = () => analyze(st.sel, st.lastR, true, true);
    d('.sc-ex').onclick = async () => {
      if (!st.picked.size) return status('حدّد موسم واحد على الأقل');
      status('بستخرج السيرفرات…');
      const x = await call({ cmd: 'extract', info: st.info, seasons: [...st.picked], fast: q('.sc-fast').checked }); if (x) { st.work = x.data; drawWork(true); }
    };
  }
  function drawWork(keepInfo) {
    const w = st.work, srv = (w.seasons || []).flatMap(s => s.episodes.flatMap(e => (e.servers || []).map(v => v.url))), s0 = w.stats || {};
    const head = hero({ title: w.title, kind: w.type === 'movie' ? 'فيلم' : (w.category || 'مسلسل'), year: w.year, rating: w.rating, language: w.language, poster: w.poster, overview: w.overview, actors: w.actors, trailer: w.trailer });
    const out = html`<div class="card sc-out stack">${keepInfo && st.info ? '' : html`${known()}${head}`}
      <div class="row between"><h3>المواسم والحلقات والسيرفرات</h3><div class="row" style="gap:6px">${opt.onUse ? html`<button class="btn sc-use">${icon('plus')}${opt.useLabel || 'استخدم'}</button>` : ''}${opt.onPublish ? html`<button class="btn primary sc-pub">${icon('publish')}${added(st.lastR) && added(st.lastR).sid ? 'تحديث في الموقع' : 'نشر في الموقع'}</button>` : ''}<button class="btn sm sc-cps">${icon('copy')}كل السيرفرات</button><button class="btn sm sc-cpj">${icon('copy')}JSON</button><button class="btn sm sc-dl">${icon('download')}JSON</button></div></div>
      ${opt.onUse || opt.onPublish ? (maxServers(w) > 1 ? html`<div class="srvrow"><span class="muted">السيرفرات اللي هتتضاف:</span><div class="srvpick" data-max="${maxServers(w)}"></div><span class="muted srv-note"></span></div>` : '') : ''}
      <div class="sc-done" hidden></div>${prog}
      <div class="stats">${[[s0.seasons, 'موسم'], [s0.episodes, 'حلقة'], [s0.episodes_with_servers, 'حلقة ليها سيرفرات'], [s0.servers_total, 'سيرفر']].map(([n, l]) => html`<span class="pill ac">${n || 0} ${l}</span>`)}</div><div class="tree sc-tree"></div></div>`;
    if (keepInfo && st.info) { det.querySelector('.sc-out')?.remove(); det.insertAdjacentHTML('beforeend', out.s); } else paint(det, out);
    const tree = d('.sc-tree');
    paint(tree, html`${(w.seasons || []).map(s => html`<details ${(w.seasons || []).length === 1 ? 'open' : ''}><summary>الموسم ${s.number} <small class="faint">(${(s.episodes || []).length} حلقة)</small></summary>
      ${(s.episodes || []).map(e => html`<details><summary>${e.number}. ${e.title || 'الحلقة ' + e.number} <small class="faint">${(e.servers || []).length} سيرفر</small></summary>
        ${(e.servers || []).length ? (e.servers || []).map(v => html`<div class="srv"><b>${v.name}</b><span title="${v.url}">${v.url}</span><button class="btn sm" data-cp="${v.url}">نسخ</button>${safeUrl(v.url) ? html`<a class="btn sm" target="_blank" rel="noopener noreferrer" href="${safeUrl(v.url)}">فتح</a>` : ''}</div>`) : html`<div class="srv muted">مفيش سيرفرات اتستخرجت</div>`}</details>`)}</details>`)}`);
    wireProg(); drawSrv(); srvNote();
    d('.sc-cps').onclick = () => srv.length ? clip(srv.join('\n')) : toast('مفيش سيرفرات', 'err');
    d('.sc-cpj').onclick = () => clip(JSON.stringify(w, null, 1));
    d('.sc-dl').onclick = () => download((w.title || 'work').replace(/[\\/:*?"<>|]/g, '-') + '.json', JSON.stringify(w, null, 1), 'application/json');
    // أي إجراء بيطلّع حالة تحميل واضحة جوه النافذة + رسالة نجاح خضرا
    const act = (kind, fn, msg) => e => run(e.currentTarget, async () => {
      const wf = pickServers(w, st.srv);
      if (countServers(w) && !countServers(wf)) return toast('السيرفرات اللي اخترتها مش موجودة في العمل ده', 'err');
      busy(true); status(msg);
      try { const r = await fn(wf, st.lastR); if (!r) return; if (opt.modal) showDone(kind, r); else closePop(); status(kind === 'site' ? 'اتنشر ✓' : 'اتضاف ✓'); }
      finally { busy(false); }
    });
    if (opt.onUse) d('.sc-use').onclick = act('list', opt.onUse, 'بضيف في قائمتك…');
    if (opt.onPublish) d('.sc-pub').onclick = act('site', opt.onPublish, 'بجيب البانر والكاست وبنشر في الموقع…');
    status(`تم: ${s0.episodes || 0} حلقة • ${s0.servers_total || 0} سيرفر`);
    d('.sc-out').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  async function analyze(i, r, pop, fresh) {
    st.sel = i; st.info = st.work = null; st.lastR = r || st.results[i]; if (!r) drawList();
    if (opt.modal) openDet(); else if (pop) openPop();
    paint(det, html`<div class="card det-load"><span class="spinner lg"></span><b>${(st.lastR && st.lastR.title) || 'جاري التحميل'}</b><span class="muted dm">بحلل العمل وبجيب المواسم والسيرفرات…</span><button class="btn danger sm" id="ldstop">${icon('stop')}إيقاف</button></div>`);
    const ls = d('#ldstop'); if (ls) ls.onclick = () => ctrl && ctrl.abort();
    status('بحلل العمل وبجيب المواسم والسيرفرات…');
    const x = await call({ cmd: 'prepare', result: st.lastR, fast: q('.sc-fast').checked, fresh: !!fresh });
    if (!x) { det.innerHTML = ''; if (opt.modal) { if (dm) dm.close(); } else if (pop) closePop(); return; }
    if (x.kind === 'series') {
      st.info = x.data;
      if (!st.info.seasons.length) { st.info = null; det.innerHTML = ''; if (dm) dm.close(); return status('معرفتش أجيب مواسم (اتأكد إن Playwright متسطّب)'); }
      st.picked = new Set(st.info.seasons.map(s => s.number)); drawInfo(); status(`لقيت ${st.info.seasons.length} موسم${x.cached ? ' (من الكاش)' : ''} — اختار واضغط استخراج`);
    } else { st.work = x.data; drawWork(false); }
  }

  // ---------- تصفح
  const drawBrowse = () => {
    $$('#bhub button', box).forEach(c => c.classList.toggle('on', c.dataset.h === st.hub && !st.custom));
    $$('#bflt button', box).forEach(c => c.classList.toggle('on', c.dataset.f === st.bflt));
    markKind();
    paint(q('#bgrid'), st.bitems.length ? html`${st.bitems.map((x, i) => { const a = added(x); return html`<button class="bcard ${i === st.bsel ? 'on' : ''} ${a ? 'added' : ''}" data-i="${i}" title="${x.title}">${posterBox(x.poster, x.title, addedMark(a))}<span>${x.title}</span></button>`; })}`
      : html`<div class="empty" style="grid-column:1/-1;padding:30px;display:grid;gap:10px;justify-items:center">${st.bloaded ? 'مفيش أعمال هنا' : 'اختار القسم من فوق'}${st.bloaded ? html`<button class="btn sm br-retry">${icon('refresh')}إعادة المحاولة</button>` : ''}</div>`);
    q('.br-more').hidden = !(st.bmore && st.bitems.length);
  };
  on(q('#bgrid'), 'click', '.br-retry', () => loadBrowse(true));
  on(q('#bgrid'), 'click', '.bcard', (e, c) => { const i = +c.dataset.i; st.bsel = i; $$('.bcard', box).forEach(d => d.classList.toggle('on', d === c)); analyze(-1, st.bitems[i], true); });
  const loadBrowse = async reset => {
    if (reset) { st.bitems = []; st.bpage = 1; st.bmore = false; st.bsel = -1; st.bloaded = false; paint(q('#bgrid'), html`<div class="empty" style="grid-column:1/-1;padding:30px"><span class="spinner lg"></span></div>`); }
    status('بحمّل الأعمال…');
    const x = await call({ cmd: 'browse', hub: st.hub, flt: st.bflt, page: st.bpage, custom: st.custom }); st.bloaded = true;
    if (!x) return drawBrowse();
    const seen = new Set(st.bitems.map(i => i.ext_id));
    for (const r of x.data.items || []) if (!seen.has(r.ext_id)) st.bitems.push(r);
    st.bpage = x.data.page; st.bmore = x.data.more; drawBrowse(); status(`${st.bitems.length} عمل${st.bmore ? ' — فيه كمان' : ''}${x.cached ? ' (من الكاش)' : ''}`);
  };
  // ---------- إضافة جماعية: بيجيب أعمال القسم/الهب/النوع المختار وبيتخطى اللي اتضاف قبل كده، ويضيف كل عمل بسيرفراته كاملة
  const kindTxt = () => ({ 'مسلسلات': 'مسلسل', 'أفلام': 'فيلم' }[st.bflt] || 'عمل');
  const markKind = () => { const k = q('.bk-kind'); if (k) k.textContent = kindTxt(); };
  // الاستخراج الجماعي بقى مهمة على السيرفر (بتكمّل لوحدها، وتتوقف وتتكمّل، وتقدّمها ظاهر في الشريط العام)
  const startBulk = btn => run(btn, async () => {
    if (isActive('extract')) { toast('فيه استخراج جماعي شغّال — دي تفاصيله'); return openJob('extract'); }
    const n = Math.max(1, Math.min(200, parseInt(q('.bk-n').value, 10) || 50));
    await startJob('extract', { src: curSrc(), hub: st.hub, flt: st.bflt, custom: st.custom, n, fast: q('.sc-fast').checked, publish: !!(q('.bk-pub') && q('.bk-pub').checked),
      servers: [...st.srv].sort((a, b) => a - b), hubOverride: q('.bk-hub').value });
  });
  if (q('.bk-go')) q('.bk-go').onclick = e => startBulk(e.currentTarget);
  const setMode = m => {
    st.mode = m; const br = m === 'browse';
    $$('#modes button', box).forEach(c => { c.classList.toggle('on', c.dataset.m === m); c.setAttribute('aria-selected', c.dataset.m === m); });
    q('.brw').hidden = !br; q('.sc-form').hidden = br; q('.sc-res').hidden = br; q('.sc-body').classList.toggle('one', br || !!opt.modal);
    if (br) { drawBrowse(); if (!st.bitems.length && !st.bloaded) loadBrowse(true); }
  };
  const markSrc = () => $$('#srcs button', box).forEach(c => c.classList.toggle('on', c.dataset.s === curSrc()));
  on(q('#srcs'), 'click', 'button', (e, c) => {
    if (c.dataset.s === curSrc()) return;
    if (ctrl) ctrl.abort();
    st.src = c.dataset.s; markSrc(); closeDet();
    st.results = []; st.info = st.work = null; st.sel = -1; det.innerHTML = '';
    q('.sc-list').className = 'sc-list muted'; q('.sc-list').textContent = 'ابدأ بالبحث…';
    status('المصدر: ' + c.textContent);
    if (st.mode === 'browse') loadBrowse(true); else if ((q('.sc-q').value || '').trim()) search();
  });
  markSrc();
  on(q('#modes'), 'click', 'button', (e, c) => setMode(c.dataset.m));
  on(q('#bhub'), 'click', 'button', (e, c) => { st.hub = c.dataset.h; st.custom = ''; q('.br-custom input').value = ''; loadBrowse(true); });
  on(q('#bflt'), 'click', 'button', (e, c) => { st.bflt = c.dataset.f; loadBrowse(true); });
  q('.br-more').onclick = () => loadBrowse(false);
  q('.br-custom').onsubmit = e => { e.preventDefault(); st.custom = q('.br-custom input').value.trim(); loadBrowse(true); };
  q('.br-custom input').value = st.custom || '';
  on(q('#flt'), 'click', 'button', (e, c) => { st.flt = c.dataset.f; $$('#flt button', box).forEach(x => x.classList.toggle('on', x === c)); });
  q('.sc-fast').onchange = e => { st.fast = e.target.checked; };
  const search = async () => {
    const t = q('.sc-q').value.trim(); if (!t) return; st.q = t; status('جاري البحث…');
    const x = await call({ cmd: 'search', q: t, flt: st.flt }); if (!x) return;
    st.results = x.data || []; st.sel = -1; st.info = st.work = null; det.innerHTML = '';
    if (!st.results.length) { q('.sc-list').className = 'sc-list muted'; q('.sc-list').textContent = 'مفيش نتائج'; return status('مفيش نتائج'); }
    drawList(); status(`لقيت ${st.results.length} نتيجة${x.cached ? ' (من الكاش)' : ''}`); if (st.results.length === 1) analyze(0);
  };
  q('.sc-form').onsubmit = e => { e.preventDefault(); search(); };
  sync();
  // رجوع لنفس الحالة لما تفتح الشاشة تاني
  if (st.results.length || st.bitems.length) { if (st.results.length) drawList(); status(st.msg); if (!opt.modal) { if (st.work) drawWork(false); else if (st.info) drawInfo(); } }
  else if (opt.auto && (opt.query || '').trim()) search();
  setMode(st.mode || 'search');
  getWorks(() => { if (st.mode === 'browse') drawBrowse(); drawList(); }).catch(() => {});
  drawSrv();
  // أعمال الاستخراج الجماعي بتضاف وأنت قاعد: علامات «اتضاف» بتتحدّث لوحدها
  const onJob = () => { if (!document.contains(box)) return; getWorks().then(() => { if (st.mode === 'browse') drawBrowse(); drawList(); }).catch(() => {}); };
  bus.addEventListener('jobchange', onJob);
  return () => { if (ctrl) ctrl.abort(); closeDet(); bus.removeEventListener('jobchange', onJob); };
}
