// محرر العمل: صفحة كاملة (#/work/ID) بدل نافذة — بيانات + كاست + مواسم/حلقات/سيرفرات
// الإدخال بيعدّل الموديل مباشرة من غير إعادة رسم (فمفيش فقدان للفوكس أو السكرول)، وإعادة الرسم بتحصل بس عند تغيير الهيكل.
'use strict';
import { $, $$, html, raw, mount as paint, icon, api, run, toast, confirmDlg, menuAt, on, esc, imgSrc, firstUrl, HUBS, typeLabel } from '../lib.js';
import { S } from '../state.js';
import { mkEp } from '../parts/merge.js';
import { pickImage, autoData, serverManager, bulkPaste, setLink, importFromSource, idmExport } from '../parts/editor-modals.js';

const ENRICH_KEYS = ['alt_title', 'rating', 'genres', 'studio', 'duration', 'classification', 'language', 'poster', 'backdrop', 'hub', 'category'];
const hasCast = w => (w.cast || []).some(c => c && String(c.name || '').trim());
const TABS = [['episodes', 'list', 'الحلقات والسيرفرات'], ['details', 'edit', 'بيانات العمل'], ['cast', 'users', 'الكاست']];

export async function mount({ el, params, query, go, signal }) {
  paint(el, html`<div class="ed-head"><div class="sk" style="width:96px;aspect-ratio:2/3"></div><div class="ed-info"><div class="sk line" style="width:40%;height:26px"></div><div class="sk line s"></div></div></div>`);
  let w;
  try { w = await api('/api/works/' + params.id, { signal }); }
  catch (e) { if (e.name === 'AbortError') return; paint(el, html`<div class="empty">${icon('alert')}<b>${e.message}</b><a class="btn" href="#/library">${icon('chevR')}رجوع للقائمة</a></div>`); return; }

  let justPub = false, pubTimer = null;
  let tab = TABS.some(t => t[0] === query.tab) ? query.tab : 'episodes', sIdx = 0, dirty = false, enriching = !w.enrich_v2 || !hasCast(w), alive = true;
  const markDirty = () => { if (!dirty) { dirty = true; drawBar(); } };

  // ---------- الهيكل الثابت
  paint(el, html`<div id="ehead"></div><div id="pubbar"></div><div class="ed-bar" id="ebar"></div>
    <div class="tabs" role="tablist" id="etabs">${TABS.map(([k, ic, t]) => html`<button role="tab" data-t="${k}" class="${k === tab ? 'on' : ''}">${icon(ic)}${t}</button>`)}</div><div id="epanel"></div>`);

  // ---------- الرأس + الشريط
  const drawHead = () => {
    const cast = (w.cast || []).map(c => c.name).filter(Boolean).slice(0, 3).join('، ');
    paint($('#ehead', el), html`<div class="ed-head"><div class="poster" id="pimg" role="button" tabindex="0" aria-label="تغيير البوستر" title="تغيير البوستر">${w.poster ? raw(`<img src="${esc(imgSrc(w.poster))}" alt="" decoding="async">`) : ''}<div class="ph">${icon('film')}</div></div>
      <div class="ed-info"><h1>${w.title || 'عمل جديد'}
        ${w.sid ? html`<span class="pill ok ${justPub ? 'glow' : ''}">${icon('check')}منشور في الموقع</span>` : html`<span class="pill">مش موجود في الموقع</span>`}
        ${enriching ? html`<span class="pill warn"><span class="spinner" style="width:12px;height:12px;border-width:2px"></span>بجيب باقي البيانات…</span>` : ''}</h1>
        <div class="row muted" style="gap:8px"><span>${typeLabel(w.type)}</span>${w.year ? html`<span>• ${w.year}</span>` : ''}${w.hub ? html`<span>• ${HUBS[w.hub] || w.hub}</span>` : ''}${cast ? html`<span>• ${cast}</span>` : ''}</div>
        <label class="switch"><input type="checkbox" id="edone" ${w.done ? 'checked' : ''}><i></i>خلصت اللينكات بتاعت العمل ده</label></div></div>`);
    $('#pimg', el).onclick = () => pick('poster');
    $('#edone', el).onchange = e => { w.done = e.target.checked; markDirty(); };
  };
  const drawBar = () => {
    paint($('#ebar', el), html`<a class="btn ghost" href="#/library">${icon('chevR')}القائمة</a>
      <button class="btn primary" id="esave">${icon('save')}حفظ</button>
      <button class="btn ${w.sid ? 'ok-btn' : ''}" id="epub">${icon(w.sid ? 'check' : 'publish')}${w.sid ? 'تحديث في الموقع' : 'نشر في الموقع'}</button>
      <button class="btn" id="auto">${icon('sparkle')}بيانات تلقائية</button>
      <button class="btn" id="esrc">${icon('bolt')}سحب لينكات من المصدر</button>
      ${dirty ? html`<span class="dirty">تعديلات ما اتحفظتش</span>` : ''}
      <span class="grow"></span>
      <div class="menu-wrap"><button class="btn ghost icon" id="emore" aria-label="المزيد" aria-haspopup="menu">${icon('more')}</button></div>`);
    $('#esave', el).onclick = e => run(e.currentTarget, () => save());
    $('#epub', el).onclick = e => run(e.currentTarget, async () => {
      pubBar('busy', 'جاري النشر في الموقع… بنجيب البانر والكاست وبنرفع السيرفرات');
      try {
        const r = await api(`/api/works/${w.id}/publish`, { method: 'POST', body: { work: w } });   // طلب واحد: حفظ + نشر (من غير رسالة «اتحفظ»)
        w = r.work; dirty = false; S.works = null; justPub = true; clearTimeout(pubTimer); pubTimer = setTimeout(() => { justPub = false; if (alive) drawHead(); }, 7000);
        drawHead(); drawBar(); drawPanel();
        pubBar('ok', `تم النشر في الموقع بنجاح ✓  (${r.stats.episodes} حلقة • ${r.stats.servers} سيرفر)${r.created ? '' : ' — اتحدّث العمل الموجود'}`);
      } catch (err) { pubBar(''); throw err; }
    });
    $('#auto', el).onclick = () => autoData(w, () => { markDirty(); drawHead(); tab = 'details'; drawTabs(); drawPanel(); });
    $('#esrc', el).onclick = () => importFromSource(w, n => { markDirty(); drawPanel(); toast(`اندمج ${n} حلقة بسيرفراتها — اضغط حفظ`); });
    $('#emore', el).onclick = e => menuAt(e.currentTarget, [
      ...(w.sid ? [{ label: 'مسح من الموقع نهائي', icon: 'cloud', danger: true, fn: delSite }] : []),
      { label: 'حذف من قائمتك', icon: 'trash', danger: true, fn: delLocal }]);
  };
  const pubBar = (kind, text = '') => {
    const b = $('#pubbar', el); if (!b) return; clearTimeout(pubBar.t);
    if (!kind) { b.innerHTML = ''; return; }
    paint(b, html`<div class="pub-banner ${kind}" role="status">${kind === 'busy' ? html`<span class="spinner"></span>` : icon('check')}<b>${text}</b></div>`);
    if (kind === 'ok') pubBar.t = setTimeout(() => { if (alive) b.innerHTML = ''; }, 9000);
  };
  const drawTabs = () => $$('#etabs button', el).forEach(b => { b.classList.toggle('on', b.dataset.t === tab); b.setAttribute('aria-selected', b.dataset.t === tab); });
  on($('#etabs', el), 'click', 'button', (e, b) => { tab = b.dataset.t; drawTabs(); drawPanel(); history.replaceState(null, '', `#/work/${w.id}${tab === 'episodes' ? '' : '?tab=' + tab}`); });

  // ---------- حفظ / حذف
  async function save() { const r = await api('/api/works/' + w.id, { method: 'PUT', body: w }); w = r.work; dirty = false; S.works = null; drawBar(); toast('اتحفظ'); return r; }
  async function delLocal() {
    if (!await confirmDlg({ title: 'حذف العمل', message: html`تمسح «${w.title}» من قائمتك؟ (مش بيتمسح من الموقع)`, ok: 'احذف', danger: true })) return;
    run(null, async () => { await api('/api/works/' + w.id, { method: 'DELETE' }); dirty = false; S.works = null; go('/library'); });
  }
  async function delSite() {
    if (!await confirmDlg({ title: 'مسح من الموقع', message: html`هيتمسح «${w.title}» من الموقع نفسه نهائياً ومن قائمتك كمان. متأكد؟`, ok: 'امسح نهائياً', danger: true })) return;
    run(null, async () => { await api('/api/site/works/' + encodeURIComponent(w.sid), { method: 'DELETE' }); dirty = false; S.works = null; toast('اتمسح من الموقع ومن قائمتك'); go('/library'); });
  }
  function pick(field) { pickImage(w, field, url => { w[field] = url; markDirty(); drawHead(); if (tab === 'details') drawPanel(); }); }

  // ---------- اللوحات
  const fld = (k, l, cls = '', ltr = false) => html`<div class="field ${cls}"><label for="f_${k}">${l}</label><input class="input ${ltr ? 'ltr' : ''}" id="f_${k}" data-f="${k}" value="${w[k] ?? ''}"></div>`;
  const panels = {
    details: () => html`<div class="ed-cols"><div class="ed-pics"><span class="lbl">البوستر</span><div class="poster" data-pick="poster" role="button" tabindex="0">${w.poster ? raw(`<img src="${esc(imgSrc(w.poster))}" alt="" decoding="async">`) : ''}<div class="ph">${icon('film')}</div></div>
        <span class="lbl">البانر (الخلفية)</span><div class="backdrop" data-pick="backdrop" role="button" tabindex="0">${w.backdrop ? raw(`<img src="${esc(imgSrc(w.backdrop))}" alt="" decoding="async">`) : ''}</div>
        <button class="btn sm" data-pick="poster">${icon('image')}اختيار / رفع</button></div>
      <div class="form">${fld('title', 'الاسم', 'full')}${fld('alt_title', 'الاسم الأصلي')}
        <div class="field"><label for="f_type">النوع</label><select class="select" id="f_type" data-f="type"><option value="series" ${w.type === 'series' ? 'selected' : ''}>مسلسل</option><option value="movie" ${w.type === 'movie' ? 'selected' : ''}>فيلم</option></select></div>
        <div class="field"><label for="f_hub">القسم</label><select class="select" id="f_hub" data-f="hub">${Object.entries(HUBS).map(([k, v]) => html`<option value="${k}" ${w.hub === k ? 'selected' : ''}>${v}</option>`)}</select></div>
        ${fld('year', 'السنة')}${fld('rating', 'التقييم')}${fld('studio', 'الاستوديو / القناة')}${fld('genres', 'التصنيفات (بفاصلة)')}${fld('classification', 'العمري (PG-13…)')}${fld('duration', 'المدة')}${fld('download', 'رابط التحميل', 'full', true)}${fld('poster', 'رابط البوستر', 'full', true)}${fld('backdrop', 'رابط البانر', 'full', true)}
        <div class="field full"><label for="f_overview">الوصف</label><textarea class="textarea" id="f_overview" data-f="overview">${w.overview ?? ''}</textarea></div></div></div>`,
    cast: () => { if (!Array.isArray(w.cast)) w.cast = (w.actors || []).map(n => ({ name: n, role: 'Main', img: '' }));
      return html`<div class="card"><div class="row between cast-head"><h3>${icon('users')}الكاست <small class="faint">${w.cast.length ? w.cast.length + ' ممثل' : ''}</small></h3>
          <button class="btn sm primary" id="castAuto" title="بيدوّر على الكاست بالاسم في TMDB وTVmaze وJikan">${icon('wand')}جلب الكاست تلقائي</button></div>
        ${w.cast.length ? '' : html`<div class="empty cast-empty">${icon('users')}<b>مفيش كاست لسه</b><span>اضغط «جلب الكاست تلقائي» وهدوّر عليه بالاسم، أو ضيف الممثلين بإيدك.</span></div>`}
        <div id="castrows">${w.cast.map((c, i) => html`<div class="cast-row">${c.img ? raw(`<img class="cast-av" src="${esc(imgSrc(c.img))}" alt="" loading="lazy" decoding="async">`) : html`<span class="cast-av ph">${icon('users')}</span>`}<input class="input" data-c="${i}.name" placeholder="الاسم" value="${c.name}" aria-label="اسم الممثل"><input class="input" data-c="${i}.role" placeholder="الدور" value="${c.role}" aria-label="الدور"><input class="input ltr c-img" data-c="${i}.img" placeholder="رابط صورة" value="${c.img}" aria-label="رابط الصورة"><button class="btn danger icon sm" data-cd="${i}" aria-label="حذف">${icon('x')}</button></div>`)}</div>
        <button class="btn" id="addCast">${icon('userPlus')}ممثل</button></div>`; },
    episodes: () => {
      const movie = w.type === 'movie'; if (sIdx >= w.seasons.length) sIdx = 0; const s = w.seasons[sIdx];
      return html`<div class="seasons-bar">${movie ? '' : html`<div class="seg" id="sseg">${w.seasons.map((x, i) => html`<button data-s="${i}" class="${i === sIdx ? 'on' : ''}">الموسم ${x.number}</button>`)}</div>
          <button class="btn sm" id="addS">${icon('plus')}موسم</button><button class="btn danger sm" id="delS">${icon('trash')}حذف الموسم</button><button class="btn primary sm" id="addE">${icon('plus')}حلقة جديدة</button>`}
        <span class="grow"></span><button class="btn sm" id="bulk">${icon('clipboard')}لصق لينكات كتير</button><button class="btn sm" id="echeck">${icon('link')}فحص الروابط</button><button class="btn sm" id="idm" title="تصدير لينكات الموسم لـ IDM">${icon('download')}IDM</button></div>
        <div class="eps" id="eps">${s.episodes.map((e, i) => epRow(e, i, movie))}</div>`;
    },
  };
  const stOf = e => e.link ? ((e.link_status || '').startsWith('❌') ? ['bad', e.link_status] : ['ok', e.link_status || 'شغّال']) : ['miss', 'ناقص'];
  const epRow = (e, i, movie) => { const [cls, txt] = stOf(e);
    return html`<div class="ep ${movie ? 'movie' : ''}" data-i="${i}"><span class="ep-n">${e.number}</span>
      ${movie ? html`<div class="ep-title" style="font-weight:700">${w.title}</div>` : html`<input class="input ep-title" data-et placeholder="عنوان الحلقة" value="${e.title}" aria-label="عنوان الحلقة ${e.number}">`}
      <input class="input ltr ep-link" data-ep placeholder="رابط المشغل  https://…" value="${e.link || ''}" aria-label="رابط الحلقة ${e.number}">
      <div class="ep-acts"><button class="btn icon sm" data-pa title="لصق من الحافظة" aria-label="لصق">${icon('clipboard')}</button><button class="btn icon sm" data-tr title="تجربة الرابط" aria-label="تجربة" ${e.link ? '' : 'disabled'}>${icon('play')}</button>
        <button class="btn sm srv-count" data-sv title="السيرفرات">${icon('server')}${(e.servers || []).length}</button>${movie ? '' : html`<button class="btn danger icon sm" data-de aria-label="حذف الحلقة">${icon('x')}</button>`}<span class="st ${cls}" data-st>${txt}</span></div></div>`; };
  const refreshRow = i => {
    const row = $(`.ep[data-i="${i}"]`, el); if (!row) return; const e = w.seasons[sIdx].episodes[i], [cls, txt] = stOf(e);
    const st = $('[data-st]', row); st.className = 'st ' + cls; st.textContent = txt; $('[data-tr]', row).disabled = !e.link;
    $('[data-sv]', row).innerHTML = icon('server').s + (e.servers || []).length; if (document.activeElement !== $('[data-ep]', row)) $('[data-ep]', row).value = e.link || '';
  };
  const drawPanel = () => { paint($('#epanel', el), panels[tab]()); };
  const redrawEps = () => { const y = window.scrollY; paint($('#epanel', el), panels.episodes()); window.scrollTo(0, y); };

  // ---------- تفويض الأحداث (مرة واحدة)
  on(el, 'input', '[data-f]', (e, i) => {
    const k = i.dataset.f; w[k] = i.value; markDirty();
    if (k === 'type') { if (i.value === 'movie') w.seasons = [{ number: 1, episodes: [w.seasons[0]?.episodes[0] || mkEp(1)] }]; drawHead(); }
    if (k === 'title' || k === 'year' || k === 'hub') drawHead();
    if (k === 'poster') drawHead();
  });
  on(el, 'change', 'select[data-f]', () => { drawHead(); });
  on(el, 'click', '[data-pick]', (e, b) => pick(b.dataset.pick));
  on(el, 'input', '[data-c]', (e, i) => { const [k, f] = i.dataset.c.split('.'); w.cast[+k][f] = i.value; w.actors = w.cast.map(c => c.name).filter(Boolean); markDirty(); });
  on(el, 'click', '[data-cd]', (e, b) => { w.cast.splice(+b.dataset.cd, 1); markDirty(); drawPanel(); });
  on(el, 'click', '#castAuto', (e, b) => run(b, async () => {
    const r = await api('/api/cast-fill', { method: 'POST', body: { work: { title: w.title, alt_title: w.alt_title, type: w.type, year: w.year, hub: w.hub, src_ref: w.src_ref, cast: w.cast } } });
    if (!r.found && !r.filled) return toast(r.error ? 'ملقيتش كاست — ' + r.error : (r.cast.length ? 'ملقيتش صور للممثلين (جرّب تحط مفتاح TMDB أو Google من الإعدادات)' : 'ملقيتش كاست للعمل ده — جرّب تظبط الاسم أو «بيانات تلقائية»'), 'err');
    w.cast = r.cast; w.actors = r.actors; markDirty(); drawPanel(); toast(`الكاست ${r.cast.length} ممثل • ${r.withImg} بصورة — اضغط حفظ`);
  }));
  on(el, 'click', '#addCast', () => { w.cast.push({ name: '', role: 'Main', img: '' }); markDirty(); drawPanel(); const r = $$('[data-c$=".name"]', el); r[r.length - 1]?.focus(); });
  const season = () => w.seasons[sIdx];
  const epOf = b => season().episodes[+b.closest('.ep').dataset.i];
  on(el, 'input', '[data-ep]', (e, t) => { const ep = epOf(t); setLink(ep, t.value); markDirty(); refreshRow(+t.closest('.ep').dataset.i); });
  on(el, 'input', '[data-et]', (e, t) => { epOf(t).title = t.value; markDirty(); });
  on(el, 'click', '[data-pa]', async (e, b) => {
    try { const t = await navigator.clipboard.readText(); setLink(epOf(b), firstUrl(t)); markDirty(); refreshRow(+b.closest('.ep').dataset.i); }
    catch (_) { toast('المتصفح منع القراءة من الحافظة — الزق اللينك في الخانة (Ctrl+V)', 'err'); }
  });
  on(el, 'click', '[data-tr]', (e, b) => window.open(epOf(b).link, '_blank', 'noopener'));
  on(el, 'click', '[data-sv]', (e, b) => { const ep = epOf(b), i = +b.closest('.ep').dataset.i; serverManager(ep, w.type === 'movie' ? 'الفيلم' : `الحلقة ${ep.number}`, () => { markDirty(); refreshRow(i); }); });
  on(el, 'click', '[data-de]', (e, b) => { season().episodes.splice(+b.closest('.ep').dataset.i, 1); markDirty(); redrawEps(); });
  on(el, 'click', '#sseg button', (e, b) => { sIdx = +b.dataset.s; redrawEps(); });
  on(el, 'click', '#addE', () => { const s = season(); s.episodes.push(mkEp(s.episodes.reduce((m, e) => Math.max(m, e.number), 0) + 1)); markDirty(); redrawEps(); const r = $$('[data-et]', el); r[r.length - 1]?.focus(); });
  on(el, 'click', '#addS', () => { w.seasons.push({ number: Math.max(...w.seasons.map(x => x.number)) + 1, episodes: [mkEp(1)] }); sIdx = w.seasons.length - 1; markDirty(); redrawEps(); });
  on(el, 'click', '#delS', async () => { if (w.seasons.length < 2) return toast('لازم يفضل موسم واحد على الأقل', 'err'); if (!await confirmDlg({ title: 'حذف موسم', message: `تمسح الموسم ${season().number} بكل حلقاته؟`, ok: 'احذف', danger: true })) return; w.seasons.splice(sIdx, 1); sIdx = 0; markDirty(); redrawEps(); });
  on(el, 'click', '#bulk', () => bulkPaste(season(), n => { markDirty(); redrawEps(); toast(`اتوزع ${n} لينك`); }));
  on(el, 'click', '#idm', () => idmExport(w, season()));
  on(el, 'click', '#echeck', e => run(e.target.closest('button'), async () => { await save(); const r = await api(`/api/works/${w.id}/check-links`, { method: 'POST' }); w = r.work; drawHead(); redrawEps(); toast(`${r.stats.good} شغّال • ${r.stats.bad} مش شغّال من ${r.stats.total}`, r.stats.bad > 0 ? 'err' : 'ok'); }));

  // ---------- اختصار الحفظ + حارس الخروج
  const onKey = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); run(null, async () => { await save(); if (!document.activeElement || !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { drawHead(); drawPanel(); } }); } };
  document.addEventListener('keydown', onKey);
  const guard = async () => !dirty || await confirmDlg({ title: 'تعديلات ما اتحفظتش', message: 'فيه تعديلات ما اتحفظتش. تخرج من غير حفظ؟', ok: 'اخرج من غير حفظ', cancel: 'ارجع للمحرر', danger: true });
  guard.dirty = () => dirty; S.leaveGuard = guard;

  drawHead(); drawBar(); drawPanel();

  // ---------- تعبئة تلقائية في الخلفية (المحرر بيفتح فوراً وبعدين بيتكمّل)
  if (enriching) (async () => {
    try {
      const r = await api(`/api/works/${w.id}/enrich`, { method: 'POST', signal });
      if (!alive) return;
      if (!dirty) w = r.work;
      else {
        for (const k of ENRICH_KEYS) if (!String(w[k] ?? '').trim() && r.work[k]) w[k] = r.work[k];
        if (!(w.cast || []).some(c => c.name) && (r.work.cast || []).length) { w.cast = r.work.cast; w.actors = r.work.actors; }
        w.enrich_v2 = true;
      }
      enriching = false; drawHead();
      const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (!typing) drawPanel();
      if (r.work.enrich_v2 || hasCast(w)) toast('اتجابت باقي البيانات');
    } catch (_) { enriching = false; if (alive) drawHead(); }
  })();
  return () => { alive = false; document.removeEventListener('keydown', onKey); if (S.leaveGuard === guard) S.leaveGuard = null; };
}
