// نقطة بداية الواجهة: تسجيل الدخول + الهيكل (الشريط الجانبي والشريط العلوي) + تشغيل الراوتر
'use strict';
import { $, $$, html, mount, icon, installIcons, api, bus, toast, run, applyTheme, brandHTML, getMode, setMode } from './lib.js';
import { S, keepLocalTheme } from './state.js';
import { route, startRouter, stopRouter, go } from './router.js';
import { initJobs, stopJobs } from './parts/jobs.js';

route('/library', () => import('./views/library.js'));
route('/search', () => import('./views/search.js'));
route('/scrape', () => import('./views/scrape.js'));
route('/site', () => import('./views/site.js'));
route('/settings', () => import('./views/settings.js'));
route('/settings/:tab', () => import('./views/settings.js'));
route('/work/:id', () => import('./views/editor.js'));

let booted = false;

// ============================================================ تسجيل الدخول
function renderLogin(msg) {
  stopRouter(); stopJobs(); booted = false; S.leaveGuard = null;
  const app = $('#app');
  mount(app, html`<div class="login"><form class="login-card" autocomplete="on">
    <div class="brand">${brandHTML(S.me && S.me.brand || 'V+HUB')}</div><p>لوحة التحكم</p>
    <div class="field"><label for="pw">الباسورد</label><div class="pw"><input id="pw" class="input" type="password" autocomplete="current-password" autofocus><button type="button" class="btn ghost icon sm" id="eye" aria-label="إظهار الباسورد">${icon('eye')}</button></div></div>
    <div id="lerr" class="note bad" hidden></div>
    <button class="btn primary" id="go" style="width:100%;height:44px">دخول</button></form></div>`);
  const card = $('.login-card', app), pw = $('#pw', app), err = $('#lerr', app);
  if (msg) { err.hidden = false; err.textContent = msg; }
  $('#eye', app).onclick = () => { const show = pw.type === 'password'; pw.type = show ? 'text' : 'password'; $('#eye', app).innerHTML = icon(show ? 'eyeOff' : 'eye').s; };
  card.onsubmit = async e => {
    e.preventDefault(); if (!pw.value) return pw.focus();
    await run($('#go', app), async () => {
      try { await api('/api/login', { method: 'POST', body: { password: pw.value } }); }
      catch (er) { err.hidden = false; err.textContent = er.message; card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); pw.select(); throw Object.assign(new Error(''), { name: 'AbortError' }); }
      boot();
    });
  };
}

// ============================================================ الهيكل
const NAV = [['library', 'grid', 'قائمتي'], ['search', 'search', 'بحث'], ['scrape', 'bolt', 'استخراج'], ['site', 'globe', 'الموقع'], ['settings', 'sliders', 'الإعدادات']];
function renderShell() {
  const w = S.me.warnings || [];
  mount($('#app'), html`<div class="app">
    <aside class="rail"><a class="brand" href="#/library" aria-label="الرئيسية">${brandHTML(S.cfg && S.cfg.brand || S.me.brand || 'V+HUB')}</a>
      <nav class="nav" aria-label="التنقل">${NAV.map(([k, ic, t]) => html`<a href="#/${k}" data-r="${k}">${icon(ic)}<span>${t}</span></a>`)}</nav>
      <div class="rail-foot"><button id="logout" title="تسجيل الخروج">${icon('logout')}<span>خروج</span></button></div></aside>
    <div class="col">
      <header class="topbar">
        <form class="gsearch" role="search" id="gform">${icon('search')}<input id="gq" type="search" placeholder="ابحث عن فيلم أو مسلسل أو أنمي لإضافته…" autocomplete="off" aria-label="بحث"><kbd>/</kbd></form>
        <div class="top-actions">
          ${w.length ? html`<a class="btn ghost icon alert-dot" href="#/settings/acct" title="تنبيه أمان: غيّر الباسورد" aria-label="تنبيه أمان">${icon('shield')}</a>` : ''}
          <button class="btn ghost icon" id="theme" aria-label="تبديل المظهر"></button>
          <button class="btn ghost icon mobile-only" id="logout2" aria-label="خروج">${icon('logout')}</button>
        </div></header>
      <main id="slot"></main></div></div>`);
  const themeBtn = $('#theme'); const paint = () => { themeBtn.innerHTML = icon(getMode() === 'dark' ? 'sun' : 'moon').s; };
  paint(); themeBtn.onclick = () => { setMode(getMode() === 'dark' ? 'light' : 'dark'); paint(); };
  const out = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); renderLogin(); };
  $('#logout').onclick = out; $('#logout2').onclick = out;
  const gq = $('#gq'); gq.value = S.searchQ || '';
  $('#gform').onsubmit = e => { e.preventDefault(); const q = gq.value.trim(); if (q.length < 2) return toast('اكتب حرفين على الأقل', 'err'); go('/search?q=' + encodeURIComponent(q)); gq.blur(); };
}
bus.addEventListener('route', e => {
  const k = e.detail.path.split('/')[1];
  $$('.nav a').forEach(a => { const on = a.dataset.r === k || (k === 'work' && a.dataset.r === 'library'); a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  const gq = $('#gq'); if (gq && k !== 'search') gq.value = '';
});
// اختصارات: "/" أو Ctrl+K = ركّز على البحث
document.addEventListener('keydown', e => {
  const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  if (((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && $('#gq')) { e.preventDefault(); $('#gq').focus(); $('#gq').select(); }
});
window.addEventListener('beforeunload', e => { if (S.leaveGuard && S.leaveGuard.dirty && S.leaveGuard.dirty()) { e.preventDefault(); e.returnValue = ''; } });

// ============================================================ تشغيل
async function boot() {
  installIcons();
  // الثلاث طلبات بالتوازي (بدل واحد ورا التاني) = فتح أسرع
  const [me, cfg, works] = await Promise.all([
    api('/api/me', { quiet: true }).catch(() => ({})),
    api('/api/settings', { quiet: true }).catch(() => null),
    api('/api/works', { quiet: true }).catch(() => null),
  ]);
  S.me = keepLocalTheme(me); applyTheme(me);
  if (!me.authed) return renderLogin();
  S.cfg = keepLocalTheme(cfg); S.works = works; if (cfg) applyTheme(cfg);
  if (booted) return; booted = true;
  renderShell(); initJobs();
  await startRouter($('#slot'));
  // تسخين: حمّل الشاشات التقيلة في وقت الفراغ عشان التنقل يبقى فوري
  (window.requestIdleCallback || (f => setTimeout(f, 800)))(() => { import('./views/editor.js'); import('./views/scrape.js'); });
}
bus.addEventListener('unauth', () => { if (booted) renderLogin('انتهت الجلسة — سجّل دخول تاني'); });
boot();
