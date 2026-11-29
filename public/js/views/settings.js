// الإعدادات: المظهر / الاستخراج (الهبات) / البحث / القاعدة / الحساب / البيانات
'use strict';
import { $, $$, html, mount as paint, icon, api, run, toast, confirmDlg, on, applyTheme } from '../lib.js';
import { S, loadCfg } from '../state.js';

const TABS = [['look', 'palette', 'المظهر'], ['src', 'spider', 'مصادر الاستخراج'], ['search', 'key', 'البحث'], ['db', 'db', 'قاعدة الموقع'], ['acct', 'lock', 'الحساب'], ['data', 'hdd', 'البيانات']];
const PRESETS = [['#6d7bff', '#22d3ee', 'نيلي'], ['#3b82f6', '#06b6d4', 'أزرق'], ['#0ea5e9', '#22d3ee', 'سماوي'], ['#14b8a6', '#84cc16', 'تركواز'], ['#10b981', '#22d3ee', 'أخضر'], ['#22c55e', '#eab308', 'ليموني'],
  ['#eab308', '#f97316', 'ذهبي'], ['#f59e0b', '#ef4444', 'برتقالي'], ['#f97316', '#ec4899', 'غروب'], ['#ef4444', '#f59e0b', 'أحمر'], ['#e11d48', '#fb7185', 'كرزي'], ['#ec4899', '#8b5cf6', 'وردي'],
  ['#d946ef', '#6366f1', 'فوشيا'], ['#a78bfa', '#f472b6', 'بنفسجي'], ['#7c3aed', '#ec4899', 'ملكي'], ['#8b5cf6', '#22d3ee', 'نيون'], ['#64748b', '#94a3b8', 'رمادي'], ['#a16207', '#f59e0b', 'قهوة']];
const ENG_OPTS = [['auto', 'تلقائي (حسب الدومين)'], ['topcinema', 'توب سينما'], ['cimalight', 'سيما لايت'], ['mycima', 'ماي سيما'], ['wecima', 'وي سيما'], ['qfilm', 'كيو فيلم'], ['cimanow', 'سيما ناو'], ['moviz', 'موفيز لاند'],
  ['cartoon4l', 'كرتون 4L'], ['witanime', 'ويت أنمي'], ['animerco', 'أنمي إيركو'], ['anime3rb', 'أنمي عرب'], ['animephoenix', 'أنمي فينيكس']];
const RECIPES = { page: 'من صفحة العمل مباشرة', variant: 'من صفحة المشغّل (play/embed)', buttons: 'من أزرار السيرفرات', params: 'ببارامتر السيرفر', ajax: 'بطلب أجاكس', browser: 'بالمتصفح (ضغط على الأزرار)' };
const MASK = '••••••••';
/** رسالة نتيجة مزامنة «الموقع ← قائمتي» */
export const syncText = r => !r ? '' : r.pending ? 'المزامنة مع الموقع لسه شغّالة في الخلفية — حدّث قائمتك بعد شوية'
  : r.error ? `مقدرتش أزامن مع الموقع: ${r.error}`
  : `الموقع فيه ${r.total} عمل • اتضاف لقائمتك ${r.added} • اتربط ${r.linked}${r.unlinked ? ` • اتفك ربط ${r.unlinked} (مش موجودين في الموقع)` : ''}`;
const parseSrcs = d => {
  try { const a = JSON.parse(d.sources || '[]').filter(x => !/egydead|egy-?dead|ahwak|اهواك|أهواك/i.test(String(x && x.engine) + ' ' + String(x && x.base))); if (Array.isArray(a) && a.length) return a; } catch (_) { /* افتراضي */ }
  return [{ id: 'topcinema', name: 'توب سينما', engine: 'topcinema', base: 'https://topcinemaa.vip' }];
};

export async function mount({ el, params, go, signal }) {
  const tab = TABS.some(t => t[0] === params.tab) ? params.tab : 'look';
  if (!S.cfg) await loadCfg(true);
  let d = (S.draft ||= { ...S.cfg });
  const isDirty = () => JSON.stringify(d) !== JSON.stringify(S.cfg);
  const field = (k, label, { type = 'text', ph = '', cls = '', ltr = false } = {}) =>
    html`<div class="field ${cls}"><label for="k_${k}">${label}</label><input class="input ${ltr ? 'ltr' : ''}" id="k_${k}" data-k="${k}" type="${type}" value="${d[k] ?? ''}" placeholder="${ph}" autocomplete="off" spellcheck="false"></div>`;
  const sw = (k, label) => html`<label class="switch"><input type="checkbox" data-k="${k}" ${d[k] ? 'checked' : ''}><i></i>${label}</label>`;

  const panels = {
    look: () => html`<div class="card stack"><h3>المظهر</h3><div class="form">${field('brand', 'اسم الموقع', { ph: 'V+HUB' })}
        <div class="field"><label for="k_density">حجم الكروت</label><input id="k_density" data-k="density" type="range" min="140" max="280" step="10" value="${d.density || 200}"></div></div>
      <div class="field"><span class="lbl">لون الواجهة</span><div class="swatches">${PRESETS.map(([a, b, n]) => html`<button type="button" class="swatch ${d.accent === a ? 'on' : ''}" data-a="${a}" data-b="${b}" title="${n}" aria-label="${n}" style="background:linear-gradient(135deg,${a},${b})"></button>`)}
        <label class="row" style="gap:6px">أساسي <input type="color" data-k="accent" value="${d.accent || '#6d7bff'}"></label><label class="row" style="gap:6px">ثانوي <input type="color" data-k="accent2" value="${d.accent2 || '#22d3ee'}"></label></div></div>
      ${sw('anim', 'الحركات والانتقالات')}</div>`,
    src: () => { const L = parseSrcs(d), act = L.some(x => x.id === d.src_active) ? d.src_active : L[0].id;
      return html`<div class="card stack"><h3>مصادر الاستخراج (الهبات)</h3>
        <div id="srcs">${L.map((x, i) => html`<div class="srow"><label class="radio-dot" title="مصدر افتراضي"><input type="radio" name="sact" data-act="${i}" ${x.id === act ? 'checked' : ''}><i></i></label>
          <input class="input sm" data-sn="${i}" value="${x.name}" placeholder="اسم المصدر" aria-label="اسم المصدر">
          <select class="select sm s-eng" data-se="${i}" aria-label="نوع المحرك">${ENG_OPTS.map(([k, t]) => html`<option value="${k}" ${x.engine === k ? 'selected' : ''}>${t}</option>`)}</select>
          <input class="input sm ltr s-base" data-sb="${i}" value="${x.base}" placeholder="https://example.com" spellcheck="false" autocomplete="off" aria-label="رابط الموقع">
          <button type="button" class="btn sm icon" data-stest="${i}" title="اختبار المصدر" aria-label="اختبار">${icon('bolt')}</button>${L.length > 1 ? html`<button type="button" class="btn danger sm icon" data-sdel="${i}" title="حذف" aria-label="حذف">${icon('trash')}</button>` : ''}</div>`)}</div>
        <div class="row"><button class="btn" id="sadd">${icon('plus')}إضافة مصدر</button><span id="srcres" class="muted grow"></span></div>
        ${sw('src_fast', 'استخراج سريع افتراضياً')}
        <div class="note">${icon('info')}<span>كل مصدر بيظهر كزرار في شاشة الاستخراج وتبدّل بينهم بضغطة. النقطة بتحدد المصدر الافتراضي. اختار نوع المحرك المناسب لشكل صفحات الموقع، أو سيبه «تلقائي» وهيتعرف من الدومين. لو الموقع حاجب الاتصال العادي (Cloudflare) المحرك بيكمّل لوحده بالمتصفح (Playwright).</span></div></div>`; },
    search: () => html`<div class="card stack"><h3>مصادر البحث</h3><div class="form">${field('tmdb_key', 'مفتاح TMDB (نتايج أدق + بانرات)', { type: 'password' })}<div class="field"><label>&nbsp;</label><button class="btn" id="ttmdb">${icon('bolt')}اختبار المفتاح</button></div>
      ${field('google_key', 'Google API key (اختياري)', { type: 'password' })}${field('google_cx', 'Google CX (اختياري)')}</div>
      <div class="note">${icon('info')}<span>المصادر المجانية شغّالة دايماً: TVmaze • iTunes • Jikan • Wikipedia. المفاتيح بتتخزن على السيرفر ومبتتبعتش للمتصفح تاني (بتظهر مخفية).</span></div></div>`,
    db: () => html`<div class="card stack"><h3>قاعدة بيانات الموقع</h3><div class="form">${field('db_host', 'DB_HOST', { ltr: true })}${field('db_port', 'DB_PORT', { ltr: true })}${field('db_user', 'DB_USER', { ltr: true })}${field('db_password', 'DB_PASSWORD', { type: 'password' })}${field('db_name', 'DB_NAME', { ltr: true })}
      <div class="field"><label>&nbsp;</label>${sw('db_ssl', 'SSL (Aiven وأمثالها)')}</div>${field('db_ca', 'مسار ملف CA على السيرفر (اختياري)', { cls: 'full', ltr: true })}</div>
      <div class="row"><button class="btn" id="tdb">${icon('bolt')}اختبار اتصال القاعدة</button><button class="btn" id="syncdb" title="بيسحب كل أعمال الموقع لقائمتك ويعلّمها منشورة">${icon('cloud')}مزامنة الموقع ← قائمتي</button></div>
      <div class="note">${icon('info')}<span>أول ما تحفظ إعدادات القاعدة، كل أعمال الموقع بتتضاف تلقائياً لقائمتك معلّمة «منشور» (اللي موجود عندك بنفس الاسم بيتربط من غير ما نلمس لينكاتك). والاستخراج بيتخطى أي عمل موجود في قائمتك أو في الموقع.${d.site_sync && d.site_sync.at ? ` آخر مزامنة: ${new Date(d.site_sync.at).toLocaleString('ar-EG')} — ${d.site_sync.total ?? 0} عمل في الموقع.` : ''}</span></div></div>`,
    acct: () => html`<div class="card stack"><h3>الحساب</h3>${(S.me.warnings || []).includes('weak_password') ? html`<div class="note warn">${icon('alert')}<span>الباسورد الحالي ضعيف (أو افتراضي). غيّره دلوقتي، خصوصاً لو الموقع منشور على الإنترنت.</span></div>` : ''}
      <div class="form"><div class="field"><label for="pw0">الباسورد الحالي</label><input class="input" id="pw0" type="password" autocomplete="current-password"></div><div></div>
      <div class="field"><label for="pw1">الباسورد الجديد (6+ حروف)</label><input class="input" id="pw1" type="password" autocomplete="new-password"></div><div class="field"><label for="pw2">تأكيد الباسورد الجديد</label><input class="input" id="pw2" type="password" autocomplete="new-password"></div></div>
      <div class="row"><button class="btn primary" id="cpw">${icon('lock')}تغيير الباسورد</button><button class="btn danger" id="lo">${icon('logout')}خروج</button></div></div>`,
    data: () => html`<div class="card stack"><h3>البيانات</h3><p class="muted">عندك <b>${(S.works || []).length}</b> عمل في قائمتك. النسخة الاحتياطية بتشمل القائمة والإعدادات (من غير الباسورد). السيرفر بيحتفظ كمان بنسخة يومية تلقائية في <span class="ltr">data/backups</span> (آخر 7 أيام).</p>
      <div class="row"><button class="btn primary" id="bk">${icon('download')}تحميل نسخة احتياطية</button><label class="btn" tabindex="0">${icon('upload')}استرجاع من ملف<input id="rs" type="file" accept=".json" hidden></label><button class="btn" id="sqlx">${icon('download')}تصدير SQL</button><button class="btn" id="rsc">${icon('refresh')}مسح كاش الاستخراج</button></div></div>`,
  };
  const rerender = () => { d = S.draft; const f = el.cloneNode(false); el.replaceWith(f); el = f; build(f); window.scrollTo({ top: window.scrollY }); };
  function build(el) {
  const useSave = ['look', 'src', 'search', 'db'].includes(tab);
  paint(el, html`<div class="view-head"><div><h1>الإعدادات</h1></div></div>
    <div class="set-layout"><nav class="set-nav" aria-label="أقسام الإعدادات">${TABS.map(([k, ic, t]) => html`<a href="#/settings/${k}" class="${k === tab ? 'on' : ''}">${icon(ic)}${t}</a>`)}</nav>
      <div><div id="panel">${panels[tab]()}</div>
        ${useSave ? html`<div class="savebar"><button class="btn primary" id="save">${icon('save')}حفظ الإعدادات</button><button class="btn ghost" id="undo">${icon('undo')}تراجع</button><span class="dirty" id="dirty" hidden>فيه تعديلات ما اتحفظتش</span></div>` : ''}</div></div>`);
  const mark = () => { const x = $('#dirty', el); if (x) x.hidden = !isDirty(); };
  mark();
  // ---- ربط الحقول (تفويض واحد)
  on(el, 'input', '[data-k]', (e, i) => {
    const k = i.dataset.k; d[k] = i.type === 'checkbox' ? i.checked : i.value; mark();
    if (['accent', 'accent2', 'anim', 'density', 'brand'].includes(k)) applyTheme(d);
    if (k === 'accent' || k === 'accent2') $$('.swatch', el).forEach(s => s.classList.remove('on'));
  });
  $$('input[type=password][data-k]', el).forEach(i => { if (i.value === MASK) i.addEventListener('focus', () => i.select()); });
  on(el, 'click', '.swatch', (e, s) => { d.accent = s.dataset.a; d.accent2 = s.dataset.b; applyTheme(d); $$('.swatch', el).forEach(x => x.classList.toggle('on', x === s)); $$('input[type=color]', el).forEach(c => { c.value = c.dataset.k === 'accent' ? d.accent : d.accent2; }); mark(); });
  const btn = (id, fn) => { const b = $(id, el); if (b) b.onclick = e => run(e.currentTarget, fn); };
  btn('#save', async () => {
    const r = await api('/api/settings', { method: 'PUT', body: d }); await loadCfg(true); S.draft = { ...S.cfg }; applyTheme(S.cfg);
    if (r.sync) { S.works = null; toast('اتحفظت الإعدادات — ' + syncText(r.sync), r.sync.error ? 'err' : 'ok'); } else toast('اتحفظت الإعدادات');
    rerender();
  });
  btn('#syncdb', async () => {
    if (isDirty()) return toast('احفظ إعدادات القاعدة الأول وبعدين زامن', 'err');
    const r = await api('/api/settings/sync', { method: 'POST' }); S.works = null; S.cfg.site_sync = d.site_sync = S.draft.site_sync = { at: new Date().toISOString(), ...r }; toast(syncText(r)); rerender();
  });
  btn('#undo', async () => { S.draft = { ...S.cfg }; applyTheme(S.cfg); rerender(); });
  btn('#tdb', async () => { await api('/api/settings/test-db', { method: 'POST', body: d }); toast('الاتصال شغّال'); });
  btn('#ttmdb', async () => { await api('/api/settings/test-tmdb', { method: 'POST', body: { tmdb_key: d.tmdb_key } }); toast('مفتاح TMDB شغّال'); });
  // ---- المصادر
  if (tab === 'src') {
    const L = parseSrcs(d); if (!d.sources) d.sources = JSON.stringify(L);
    const set = () => { d.sources = JSON.stringify(L); mark(); };
    on(el, 'input', '[data-sn]', (e, i) => { L[+i.dataset.sn].name = i.value; set(); });
    on(el, 'input', '[data-sb]', (e, i) => { L[+i.dataset.sb].base = i.value; set(); });
    on(el, 'change', '[data-se]', (e, i) => { L[+i.dataset.se].engine = i.value; set(); });
    on(el, 'change', '[data-act]', (e, i) => { d.src_active = L[+i.dataset.act].id; set(); });
    on(el, 'click', '[data-sdel]', async (e, b) => { const x = L[+b.dataset.sdel]; if (!await confirmDlg({ title: 'حذف مصدر', message: html`تحذف المصدر «${x.name}»؟`, ok: 'احذف', danger: true })) return; L.splice(+b.dataset.sdel, 1); if (d.src_active === x.id) d.src_active = L[0].id; set(); paint($('#panel', el), panels.src()); });
    $('#sadd', el).onclick = () => { L.push({ id: 'c' + Date.now().toString(36), name: '', engine: 'auto', base: '' }); set(); paint($('#panel', el), panels.src()); const ins = $$('[data-sn]', el); ins[ins.length - 1]?.focus(); };
    on(el, 'click', '[data-stest]', (e, b) => run(b, async () => {
      const x = L[+b.dataset.stest], o = $('#srcres', el);
      o.className = 'muted grow'; o.textContent = `بيتصل بـ ${x.name}…`;
      try {
        const r = await api('/api/settings/test-source', { method: 'POST', body: { src_engine: x.engine, src_base: x.base } });
        o.className = 'ok-t grow'; o.textContent = `${x.name} شغّال • ${r.ms}ms • ${r.title || r.final || ''} — بفحص طريقة استخراج السيرفرات…`;
        const p = await api('/api/settings/probe-source', { method: 'POST', body: { src_engine: x.engine, src_base: x.base } });
        if (p.ok) { o.textContent = `${x.name} شغّال • طريقة الاستخراج: ${RECIPES[p.recipe] || p.recipe} • لقيت ${p.servers.length} سيرفر في عمل تجريبي (اتحفظت للموقع ده)`; }
        else { o.className = 'warn-t grow'; o.textContent = `${x.name} شغّال بس ${p.error || 'ملقيتش طريقة استخراج للسيرفرات'}`; }
      } catch (er) { o.className = 'bad-t grow'; o.textContent = `${x.name}: ${er.message}`; }
    }));
  }
  // ---- الحساب والبيانات
  btn('#cpw', async () => {
    const a = $('#pw0', el).value, b = $('#pw1', el).value; if (b !== $('#pw2', el).value) return toast('التأكيد مش مطابق', 'err');
    await api('/api/account/password', { method: 'POST', body: { current: a, next: b } }); toast('اتغيّر الباسورد'); ['#pw0', '#pw1', '#pw2'].forEach(x => { $(x, el).value = ''; });
  });
  btn('#lo', async () => { await api('/api/logout', { method: 'POST' }); location.reload(); });
  btn('#bk', async () => { location.href = '/api/backup'; });
  btn('#sqlx', async () => { location.href = '/api/export-sql'; });
  btn('#rsc', async () => { S.sc = {}; await api('/api/scrape/clear-cache', { method: 'POST' }); toast('اتمسح كاش الاستخراج'); });
  const rs = $('#rs', el); if (rs) rs.onchange = async () => {
    const file = rs.files[0]; if (!file) return;
    if (!await confirmDlg({ title: 'استرجاع نسخة', message: 'الاسترجاع بيستبدل قائمتك وإعداداتك الحالية (وبيتعمل نسخة منهم تلقائياً قبل كده). تكمل؟', ok: 'استرجع', danger: true })) return;
    run(null, async () => { const data = JSON.parse(await file.text()); const r = await api('/api/restore', { method: 'POST', body: { data } }); S.works = null; S.cfg = null; S.draft = null; toast(`اتسترجع ${r.works} عمل`); setTimeout(() => location.reload(), 700); });
  };
  }
  build(el);
  return () => { if (!location.hash.startsWith('#/settings') && isDirty()) applyTheme(S.cfg); };   // تجربة مظهر ما اتحفظش: نرجّع المحفوظ لو خرجت
}
