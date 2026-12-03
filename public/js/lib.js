// مكتبة الواجهة المشتركة: قوالب آمنة + طلبات API + نوافذ وإشعارات + أيقونات + مظهر
'use strict';

// ============================================================ قوالب HTML آمنة
// كل قيمة بتتدخل في html`...` بتتعمل لها escape تلقائياً، إلا لو متغلّفة بـraw() أو ناتجة من html`` تانية.
export class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** رابط يتفتح بس لو http/https (روابط جاية من مواقع مسحوبة ممكن تكون javascript: أو data:) */
export const safeUrl = u => { try { const p = new URL(String(u ?? ''), location.origin); return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : ''; } catch { return ''; } };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => MAP[c]);
export const raw = s => new Safe(String(s ?? ''));
const part = v => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : (v == null || v === false) ? '' : esc(v);
export const html = (strs, ...vals) => new Safe(strs.reduce((o, s, i) => o + s + (i < vals.length ? part(vals[i]) : ''), ''));

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const mount = (el, safe) => { el.innerHTML = safe.s; hydrateImages(el); return el; };
export const fragment = safe => { const t = document.createElement('template'); t.innerHTML = safe.s; return t.content; };
/** تفويض أحداث: on(root, 'click', '[data-act]', (e, el) => ...) */
export function on(root, type, sel, fn) {
  root.addEventListener(type, e => { const el = e.target.closest(sel); if (el && root.contains(el)) fn(e, el); });
}
export const debounce = (fn, ms = 120) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(t); return d; };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// ============================================================ أيقونات (سبرايت واحد بدل إيموجي)
const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', check: '<path d="m5 12 5 5L20 7"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  cloud: '<path d="M17.5 19a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.7 1.5A4 4 0 0 0 6.5 19z"/>',
  publish: '<path d="M16 16l-4-4-4 4M12 12v9"/><path d="M20.4 18.1A5 5 0 0 0 18 9h-1.3A8 8 0 1 0 4 16.3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>', upload: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  sliders: '<path d="M4 6h8M16 6h4M4 12h2M10 12h10M4 18h10M18 18h2"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  chevL: '<path d="m15 6-6 6 6 6"/>', chevR: '<path d="m9 6 6 6-6 6"/>', chevD: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  play: '<path d="m7 4 13 8-13 8z"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8M3 3v5h5M3 12a9 9 0 0 0 15 6.7L21 16M21 21v-5h-5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4M3 12h18"/>',
  tv: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="m17 2-5 5-5-5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0M17 4.5a3.5 3.5 0 0 1 0 7M22 21a7 7 0 0 0-4-6.3"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>',
  palette: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="11" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="11" r="1"/><path d="M12 21a2 2 0 0 1 0-4h1a2 2 0 0 0 2-2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  ext: '<path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  server: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/>',
  undo: '<path d="M3 7v6h6"/><path d="M3 13a9 9 0 1 0 3-7"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.2A9.6 9.6 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.5 7.5A17 17 0 0 0 2 12s4 7 10 7a9.5 9.5 0 0 0 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  sparkle: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  hdd: '<path d="M4 12h16l-2-7H6z"/><rect x="4" y="12" width="16" height="7" rx="2"/><path d="M8 15.5h.01"/>',
  spider: '<circle cx="12" cy="13" r="3.5"/><path d="M12 9.5V5M8.7 11 4 8M8.7 15 4 18M15.3 11 20 8M15.3 15 20 18M9 13H3M15 13h6"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><path d="M7.5 7.5h.01"/>',
  wand: '<path d="M5 19 16 8"/><path d="m14 6 4 4"/><path d="M18 3v3M16.5 4.5h3M20 12v2M19 13h2M7 4v2M6 5h2"/>',
  cloudOff: '<path d="M17.5 19a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.7 1.5A4 4 0 0 0 6.5 19z"/><path d="M3 3l18 18"/>',
  userPlus: '<circle cx="10" cy="8" r="3.5"/><path d="M3 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/>',
};
export const icon = (n, cls = '') => raw(`<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`);
export function installIcons() {
  if (document.getElementById('icon-sprite')) return;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.id = 'icon-sprite'; s.setAttribute('width', '0'); s.setAttribute('height', '0'); s.style.position = 'absolute'; s.setAttribute('aria-hidden', 'true');
  s.innerHTML = Object.entries(ICONS).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('');
  document.body.prepend(s);
}
export const ICON_NAMES = Object.keys(ICONS);

// ============================================================ الشبكة
export const bus = new EventTarget();
export class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
export async function api(url, { method = 'GET', body, signal, quiet } = {}) {
  const o = { method, headers: {}, signal };
  if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, o); } catch (e) { if (e.name === 'AbortError') throw e; throw new ApiError('مفيش اتصال بالسيرفر', 0); }
  if (r.status === 401 && !url.includes('/api/login')) { if (!quiet) bus.dispatchEvent(new Event('unauth')); throw new ApiError('سجّل دخول الأول', 401); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => null) : await r.text();
  if (!r.ok) throw new ApiError((data && data.error) || 'خطأ ' + r.status, r.status);
  return data;
}
/** استخراج (NDJSON): progress ... result. بيرجّع آخر رسالة result. */
export async function scrapeCall(body, { onMsg, signal } = {}) {
  let r;
  try { r = await fetch('/api/scrape', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new ApiError('مفيش اتصال بالسيرفر', 0); }
  if (r.status === 401) { bus.dispatchEvent(new Event('unauth')); throw new ApiError('سجّل دخول الأول', 401); }
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', final = null;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === 'progress') onMsg && onMsg(m.msg); else if (m.type === 'error') throw new ApiError(m.msg, 400); else if (m.type === 'result') final = m;
    }
  }
  return final;
}

/** نشر الكل (NDJSON): onProgress({done,total,title}) وبيرجّع رسالة done. */
export async function publishAllCall({ onProgress } = {}) {
  let r;
  try { r = await fetch('/api/publish-all', { method: 'POST' }); } catch { throw new ApiError('مفيش اتصال بالسيرفر', 0); }
  if (r.status === 401) { bus.dispatchEvent(new Event('unauth')); throw new ApiError('سجّل دخول الأول', 401); }
  if (!r.ok) throw new ApiError('خطأ ' + r.status, r.status);
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', final = null;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === 'progress' || m.type === 'start') onProgress && onProgress(m); else if (m.type === 'done') final = m;
    }
  }
  if (!final) throw new ApiError('النشر اتقطع قبل ما يخلص', 0);
  return final;
}

// ============================================================ إشعارات
export function toast(msg, type = 'ok') {
  if (type === true) type = 'err';
  const box = document.getElementById('toasts'); if (!box) return;
  while (box.children.length >= 3) box.firstChild.remove();
  const d = document.createElement('div'); d.className = 'toast ' + (type === 'err' ? 'err' : 'ok');
  d.innerHTML = `${icon(type === 'err' ? 'alert' : 'check').s}<span>${esc(msg)}</span>`;
  const kill = () => { if (d.classList.contains('out')) return; d.classList.add('out'); setTimeout(() => d.remove(), 130); };
  d.onclick = kill; box.appendChild(d); setTimeout(kill, type === 'err' ? 6000 : 3000);
}

// ============================================================ نوافذ
const stack = [];
export function modal({ title = '', body = '', footer = '', size = '', cls = '', onClose } = {}) {
  const opener = document.activeElement;
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${size} ${cls}" tabindex="-1" role="dialog" aria-modal="true" ${title ? `aria-label="${esc(title)}"` : ''}>
    ${title ? `<div class="modal-h"><h2>${esc(title)}</h2><button class="btn ghost icon sm" data-close aria-label="إغلاق">${icon('x').s}</button></div>` : ''}
    <div class="modal-b">${part(body)}</div>${footer ? `<div class="modal-f">${part(footer)}</div>` : ''}</div>`;
  document.body.appendChild(ov); document.body.classList.add('nopop'); hydrateImages(ov);
  let closed = false;
  const m = {
    el: ov, box: ov.firstElementChild, body: $('.modal-b', ov), $: s => $(s, ov), $$: s => $$(s, ov),
    close() {
      if (closed) return; closed = true;
      const i = stack.indexOf(m); if (i >= 0) stack.splice(i, 1);
      if (!stack.length) document.body.classList.remove('nopop');
      ov.classList.add('out'); setTimeout(() => ov.remove(), 130);
      if (opener && opener.focus && document.contains(opener)) opener.focus({ preventScroll: true });
      onClose && onClose();
    },
  };
  ov.addEventListener('mousedown', e => { if (e.target === ov) m.close(); });
  ov.addEventListener('click', e => { if (e.target.closest('[data-close]')) m.close(); });
  stack.push(m);
  const first = $('[autofocus]', ov) || $('input:not([type=hidden]), textarea, select', m.body); (first || m.box).focus && (first || m.box).focus({ preventScroll: true });
  return m;
}
export const closeTopModal = () => { const m = stack[stack.length - 1]; if (m) { m.close(); return true; } return false; };
export function confirmDlg({ title = 'تأكيد', message = '', ok = 'تأكيد', cancel = 'إلغاء', danger = false } = {}) {
  return new Promise(res => {
    let val = false;
    const m = modal({ title, size: 'sm', body: html`<p style="line-height:1.8">${message}</p>`,
      footer: html`<button class="btn ${danger ? 'danger' : 'primary'}" data-ok autofocus>${ok}</button><button class="btn ghost" data-close>${cancel}</button>`, onClose: () => res(val) });
    $('[data-ok]', m.el).onclick = () => { val = true; m.close(); };
  });
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && closeTopModal()) e.preventDefault();
  if (e.key === 'Tab' && stack.length) {                                // حبس الفوكس جوه النافذة المفتوحة
    const f = $$('button:not(:disabled), [href], input:not([type=hidden]):not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])', stack[stack.length - 1].box).filter(x => x.offsetParent !== null);
    if (!f.length) return; const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  }
});

/** زرار بيشتغل بحالة "busy" وبيوقّع أي خطأ كإشعار */
export async function run(btn, fn) {
  if (btn) { if (btn.classList.contains('busy')) return; btn.classList.add('busy'); }
  try { return await fn(); }
  catch (e) { if (e.name !== 'AbortError') toast(e.message || 'حصل خطأ', 'err'); }
  finally { if (btn) btn.classList.remove('busy'); }
}
/** قائمة منسدلة بسيطة: menuAt(buttonEl, [{label, icon, danger, fn}]) */
export function menuAt(anchor, items) {
  document.querySelectorAll('.menu').forEach(x => x.remove());
  const wrap = anchor.closest('.menu-wrap') || anchor.parentElement; wrap.classList.add('menu-wrap');
  const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon).s : ''}${esc(it.label)}</button>`).join('');
  wrap.appendChild(m);
  const off = e => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off, true); } };
  setTimeout(() => document.addEventListener('mousedown', off, true), 0);
  m.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; m.remove(); document.removeEventListener('mousedown', off, true); items[+b.dataset.i].fn(); };
}

// ============================================================ صور
export const imgSrc = p => (/^https?:\/\//i.test(p || '') && !p.startsWith(location.origin)) ? '/api/img?u=' + encodeURIComponent(p) : (p || '');
export const posterBox = (url, alt = '', extra = '') => html`<div class="poster">${url ? raw(`<img src="${esc(imgSrc(url))}" data-o="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`) : ''}<div class="ph">${icon('film')}</div>${extra ? raw(extra) : ''}</div>`;
export function hydrateImages(root) { $$('img', root).forEach(i => { if (i.complete && i.naturalWidth) i.classList.add('ld'); }); }
document.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);
document.addEventListener('error', e => { const t = e.target; if (t.tagName === 'IMG') {
  // البروكسي معرفش يجيب الصورة (الموقع حاجبها عن السيرفر): نجرّب نحمّلها مباشرة من المتصفح من غير Referer، مرة واحدة
  if (t.dataset.o && !t.dataset.tried && t.src.includes('/api/img')) { t.dataset.tried = '1'; t.referrerPolicy = 'no-referrer'; t.src = t.dataset.o; return; }
  if (t.closest('.poster, .backdrop')) t.remove(); else t.style.visibility = 'hidden'; } }, true);

// ============================================================ مظهر
export const HUBS = { eng: 'أجنبي', arabic: 'عربي', anime: 'أنمي', cartoon: 'كرتون' };
export const SRC = { tmdb: 'TMDB', tvmaze: 'TVmaze', itunes: 'iTunes', jikan: 'Jikan', wikipedia: 'Wikipedia' };
export const typeLabel = t => t === 'movie' ? 'فيلم' : 'مسلسل';
const inkFor = hex => { let h = String(hex || '').replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); const n = parseInt(h, 16); if (isNaN(n)) return '#fff'; return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 > 0.62 ? '#111' : '#fff'; };
export const brandHTML = (n = 'V+HUB') => { const m = /^(V\+)(.*)$/i.exec(n); return m ? html`<b>${m[1]}</b>${m[2]}` : html`<b>${n}</b>`; };
export const getMode = () => document.documentElement.dataset.theme || 'dark';
export function setMode(mode) {
  document.documentElement.dataset.theme = mode;
  try { localStorage.setItem('vhub_mode', mode); } catch (_) { /* تجاهل */ }
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = mode === 'light' ? '#f3f2ef' : '#0f1012';
}
export function applyTheme(c = {}) {
  const r = document.documentElement;
  if (c.accent) { r.style.setProperty('--ac', c.accent); r.style.setProperty('--ac-ink', inkFor(c.accent)); }
  if (c.accent2) r.style.setProperty('--ac2', c.accent2);
  if (c.density) r.style.setProperty('--card-w', c.density + 'px');
  if (c.anim !== undefined) r.classList.toggle('noanim', c.anim === false || c.anim === '' || c.anim === 'false' || c.anim === 0);
  if (c.brand) { document.title = c.brand; document.querySelectorAll('.brand').forEach(h => { h.innerHTML = brandHTML(c.brand).s; }); }
  try { localStorage.setItem('vhub_theme', JSON.stringify({ accent: c.accent, accent2: c.accent2, density: c.density, anim: c.anim !== false && c.anim !== '' && c.anim !== 0, brand: c.brand })); } catch (_) { /* تجاهل */ }
}

// ============================================================ أدوات
export async function clip(text, silent) {
  if (!text) return;
  try { await navigator.clipboard.writeText(text); } catch { const a = document.createElement('textarea'); a.value = text; document.body.append(a); a.select(); try { document.execCommand('copy'); } catch (_) { /* تجاهل */ } a.remove(); }
  if (!silent) toast('اتنسخ');
}
export function download(name, text, type = 'text/plain') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const firstUrl = t => (String(t || '').match(/https?:\/\/[^\s"'<>]+/) || [String(t || '').trim()])[0];
