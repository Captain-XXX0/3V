// نوافذ المحرر: اختيار صورة / بيانات تلقائية / سيرفرات الحلقة / لصق لينكات كتير / سحب من المصدر / تصدير IDM
'use strict';
import { $$, html, mount as paint, icon, api, run, toast, clip, download, modal, confirmDlg, on, imgSrc, firstUrl, SRC } from '../lib.js';
import { mountScraper } from './scraper.js';
import { mergeScraped, mkEp } from './merge.js';

// ---------- اختيار صورة (لينكات بس — مفيش رفع ملفات)
export function pickImage(w, field, onPick) {
  const q0 = w.alt_title && /^[\x00-\x7F]+$/.test(w.alt_title) ? w.alt_title : w.title;
  const m = modal({ title: field === 'poster' ? 'اختيار البوستر' : 'اختيار البانر', size: 'lg', body: html`<div class="stack">
    <div class="toolbar" style="margin:0"><input class="input search" id="iq" type="search" value="${q0}" aria-label="بحث عن صورة"><button class="btn primary" id="isearch">${icon('search')}بحث</button>
      <div class="seg" id="isrc"><button data-src="all" class="on">IMDb + TMDB</button><button data-src="google">Google</button><button data-src="pinterest">Pinterest</button></div></div>
    <div class="toolbar" style="margin:0"><input class="input ltr grow" id="iurl" placeholder="أو الزق لينك صورة مباشر https://…" style="flex:1"><button class="btn" id="iurlb">${icon('check')}استخدم اللينك</button></div>
    <div id="ires" class="img-grid"></div></div>` });
  let src = 'all', cur = [];
  const set = url => { m.close(); onPick(url); };
  const show = (list, errs = []) => {
    paint(m.$('#ires'), html`${errs.length ? html`<div class="note warn" style="grid-column:1/-1">${errs.map(e => html`${e}<br>`)}</div>` : ''}
      ${list.length ? list.map((i, k) => html`<div data-k="${k}" tabindex="0" role="button"><img src="${imgSrc(i.thumb || i.url)}" alt="" loading="lazy" decoding="async"><small>${i.source || ''} ${i.title || ''}</small></div>`) : (errs.length ? '' : html`<div class="empty" style="grid-column:1/-1">${icon('image')}<b>مفيش نتايج</b></div>`)}`);
    cur = list;
  };
  on(m.$('#ires'), 'click', '[data-k]', (e, d) => set(cur[+d.dataset.k].url));
  m.$('#ires').onkeydown = e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.k) set(cur[+e.target.dataset.k].url); };
  const go = () => run(m.$('#isearch'), async () => {
    paint(m.$('#ires'), html`<div class="empty" style="grid-column:1/-1"><span class="spinner lg"></span></div>`);
    try { const r = await api(`/api/images?source=${src}&q=${encodeURIComponent(m.$('#iq').value)}`); show(r.images, r.errors); } catch (e) { show([], [e.message]); }
  });
  m.$('#isearch').onclick = go; m.$('#iq').onkeydown = e => { if (e.key === 'Enter') go(); };
  on(m.$('#isrc'), 'click', 'button', (e, b) => { src = b.dataset.src; $$('#isrc button', m.el).forEach(x => x.classList.toggle('on', x === b)); go(); });
  m.$('#iurlb').onclick = () => { const u = m.$('#iurl').value.trim(); if (!/^https?:\/\//i.test(u)) return toast('الزق لينك صورة صحيح', 'err'); set(u); };
  go();
}

// ---------- بيانات تلقائية (بحث + تعبئة كاملة)
export function autoData(w, onApply) {
  let found = [];
  const m = modal({ title: 'بيانات تلقائية', size: 'lg', body: html`<div class="stack">
    <div class="toolbar" style="margin:0"><input class="input search" id="aq" type="search" value="${w.title}" aria-label="اسم العمل"><select class="select sm" id="aty" style="width:auto" aria-label="النوع"><option value="">الكل</option><option value="series">مسلسل</option><option value="movie">فيلم</option></select><button class="btn primary" id="ago">${icon('search')}بحث</button>
      <label class="switch"><input type="checkbox" id="aonly"><i></i>املى الفاضي بس</label></div><div id="ares" class="img-grid"></div></div>` });
  const apply = async (x, auto) => {
    const only = m.$('#aonly').checked;
    for (const k of ['title', 'alt_title', 'poster', 'backdrop', 'year', 'rating', 'studio', 'genres', 'classification', 'overview', 'language', 'hub']) if (x[k] && (!only || !w[k])) w[k] = String(x[k]);
    w.release_date = w.release_date || w.year;
    // تفاصيل كاملة: الاسم الأصلي / الاستوديو / المدة / العمري / التصنيفات / الكاست بالصور
    w.src_ref = { source: x.source, ext_id: x.ext_id, type: x.type };      // عشان أي تعبئة بعد كده تستخدم نفس المصدر
    let warn = '';
    const dt = await api(`/api/details?source=${x.source}&id=${encodeURIComponent(x.ext_id)}&type=${x.type}`).catch(e => { warn = e.message; return {}; });
    for (const k of ['alt_title', 'rating', 'genres', 'studio', 'duration', 'classification']) if (dt[k] && (!only || !w[k])) w[k] = String(dt[k]);
    const wantCast = !only || !(w.cast || []).some(c => c.name);
    if ((dt.cast || []).length && wantCast) { w.cast = dt.cast.map(c => ({ name: c.name, role: c.role || 'Main', img: c.img || '' })); w.actors = w.cast.map(c => c.name).filter(Boolean); }
    else if (wantCast) {                                                   // المصدر مرجّعش كاست (أو فشل) → ندوّر في مصادر تانية بالاسم
      try {
        const r = await api('/api/cast-fill', { method: 'POST', body: { work: { title: w.title, alt_title: w.alt_title, type: w.type, year: w.year, hub: w.hub, cast: only ? w.cast : [] } } });
        if (r.found) { w.cast = r.cast; w.actors = r.actors; warn = ''; } else warn = warn || r.error || 'مفيش كاست متاح للعمل ده';
      } catch (e) { warn = warn || e.message; }
    } else warn = '';
    if (x.type === 'series' && w.type === 'series' && !w.seasons.some(s => s.episodes.some(e => (e.servers || []).length))) {
      const sr = await api(`/api/seasons?source=${x.source}&id=${encodeURIComponent(x.ext_id)}`).catch(() => ({ seasons: [] }));
      if (sr.seasons.length && (auto || await confirmDlg({ title: 'هيكل المواسم', message: 'أجيب هيكل المواسم والحلقات كمان؟ (بيستبدل الحلقات الفاضية)', ok: 'هات' })))
        w.seasons = sr.seasons.map(s => ({ number: s.number, episodes: s.episodes.map(e => ({ number: e.number, title: e.title || '', link: '', servers: [] })) }));
    }
    m.close(); onApply();
    if (wantCast && !(w.cast || []).some(c => c.name)) toast('اتملت البيانات بس الكاست ملقيتوش' + (warn ? ' (' + warn + ')' : '') + ' — جرّب «جلب الكاست تلقائي» من تبويب الكاست', 'err');
    else toast('اتملت البيانات (الاستوديو / المدة / العمري / الكاست بالصور)');
  };
  const go = (auto) => run(m.$('#ago'), async () => {
    paint(m.$('#ares'), html`<div class="empty" style="grid-column:1/-1"><span class="spinner lg"></span></div>`);
    const r = await api('/api/search?q=' + encodeURIComponent(m.$('#aq').value)), ty = m.$('#aty').value;
    const list = r.results.filter(x => !ty || x.type === ty);
    paint(m.$('#ares'), list.length ? html`${list.map((x, i) => html`<div data-i="${i}" tabindex="0" role="button"><img src="${imgSrc(x.poster)}" alt="" loading="lazy" decoding="async"><small>${x.title} ${x.year} • ${SRC[x.source]}</small></div>`)}` : html`<div class="empty" style="grid-column:1/-1"><b>مفيش نتايج</b></div>`);
    found = list;
    // تلقائي: أول مرة بس بنختار أحسن نتيجة (نفس النوع، TMDB أولًا)
    if (auto && list.length) { const best = list.find(x => x.source === 'tmdb' && x.type === w.type) || list.find(x => x.type === w.type) || list[0]; return apply(best, true); }
  });
  on(m.$('#ares'), 'click', '[data-i]', (e, d) => run(null, () => apply(found[+d.dataset.i])));
  m.$('#aty').onchange = () => go(); m.$('#ago').onclick = () => go(); m.$('#aq').onkeydown = e => { if (e.key === 'Enter') go(); };
  go(true);
}

// ---------- سيرفرات الحلقة
export function serverManager(ep, label, onSave) {
  let rows = (ep.servers || []).map(x => ({ ...x }));
  const m = modal({ title: `سيرفرات ${label}`, size: 'md', body: html`<div id="svrows"></div>`, footer: html`<button class="btn primary" id="svok">${icon('check')}حفظ</button><button class="btn" id="svadd">${icon('plus')}ضيف سيرفر</button><button class="btn ghost" data-close>إلغاء</button>` });
  const draw = () => {
    paint(m.$('#svrows'), rows.length ? html`${rows.map((r, i) => html`<div class="srv-row"><button class="btn danger icon sm" data-rm="${i}" aria-label="حذف">${icon('x')}</button><input class="input sm" data-n="${i}" placeholder="الاسم (اختياري)" value="${r.name}" aria-label="اسم السيرفر"><input class="input sm ltr" data-u="${i}" placeholder="رابط المشغل" value="${r.url}" aria-label="رابط السيرفر"></div>`)}` : html`<p class="muted" style="text-align:center">مفيش سيرفرات — ضيف واحد</p>`);
  };
  on(m.body, 'input', '[data-n]', (e, t) => { rows[+t.dataset.n].name = t.value; });
  on(m.body, 'input', '[data-u]', (e, t) => { rows[+t.dataset.u].url = t.value; });
  on(m.body, 'click', '[data-rm]', (e, b) => { rows.splice(+b.dataset.rm, 1); draw(); });
  m.$('#svadd').onclick = () => { rows.push({ name: '', url: '' }); draw(); const u = $$('[data-u]', m.el); u[u.length - 1]?.focus(); };
  m.$('#svok').onclick = () => {
    const seen = new Set();
    rows = rows.map(r => ({ name: r.name.trim(), url: firstUrl(r.url).trim() })).filter(r => r.url && !seen.has(r.url) && seen.add(r.url));
    ep.servers = rows; ep.link = rows[0] ? rows[0].url : ''; ep.link_status = ''; m.close(); onSave();
  };
  draw();
}

// ---------- لصق لينكات كتير
export function bulkPaste(season, onDone) {
  const m = modal({ title: 'لصق لينكات كتير', size: 'md', body: html`<p class="muted" style="margin-bottom:10px">الزق كل اللينكات (حتى لو معاها كلام) وهتتوزع على الحلقات بالترتيب.</p><textarea class="textarea ltr" id="bt" style="min-height:220px" autofocus></textarea>
      <div class="row" style="margin-top:12px"><label for="bs">ابدأ من الحلقة رقم:</label><input id="bs" class="input sm" type="number" value="1" min="1" style="width:90px"></div>`,
    footer: html`<button class="btn primary" id="bok">توزيع</button><button class="btn ghost" data-close>إلغاء</button>` });
  m.$('#bok').onclick = () => {
    const urls = m.$('#bt').value.match(/https?:\/\/[^\s"'<>]+/g) || []; if (!urls.length) return toast('مفيش لينكات', 'err');
    let n = Math.max(1, +m.$('#bs').value || 1);
    for (const u of urls) { let ep = season.episodes.find(e => e.number === n); if (!ep) { ep = mkEp(n); season.episodes.push(ep); } setLink(ep, u); n++; }
    season.episodes.sort((a, b) => a.number - b.number); m.close(); onDone(urls.length);
  };
}
export function setLink(ep, url) {
  url = String(url || '').trim(); const rest = (ep.servers || []).slice(1);
  ep.servers = url ? [{ name: (ep.servers && ep.servers[0] && ep.servers[0].url === url ? ep.servers[0].name : '') || '', url }, ...rest.filter(s => s.url !== url)] : rest;
  ep.link = ep.servers[0] ? ep.servers[0].url : ''; ep.link_status = '';
}

// ---------- سحب لينكات من المصدر (نافذة فيها مكوّن الاستخراج)
export function importFromSource(w, onDone) {
  let cleanup = null;
  const m = modal({ title: 'سحب لينكات من المصدر', size: 'xl', body: html`<div id="aibox"></div>`, onClose: () => cleanup && cleanup() });
  cleanup = mountScraper(m.$('#aibox'), { query: w.title, auto: true, useLabel: 'ادمج في العمل', onUse: sc => { const n = mergeScraped(w, sc); m.close(); onDone(n); } }, {});
}

// ---------- تصدير IDM
export function idmExport(w, season) {
  const urls = season.episodes.map(e => e.link).filter(Boolean);
  if (!urls.length) return toast('مفيش لينكات في الموسم ده', 'err');
  download(`${(w.title || 'mylist').replace(/[\\/:*?"<>|]/g, '')}-season${season.number}.ef2`, urls.map(u => `<\r\n${u}\r\n>\r\n`).join(''));
  clip(urls.join('\n'), true);
  toast(`اتصدّر ${urls.length} لينك — في IDM: Tasks ← Import ← From text file (واللينكات اتنسخت كمان)`);
}
