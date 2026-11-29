// راوتر بالـhash: كل شاشة ليها رابط (#/library , #/work/ID ...) — زرار الرجوع والتحديث بيشتغلوا صح
'use strict';
import { bus } from './lib.js';
import { S } from './state.js';

const routes = [];
let current = null, lastHash = '', slot = null; const scrolls = new Map();
export const route = (pattern, load) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  routes.push({ re, keys, load });
};
export function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/library';
  const [path, qs] = h.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export function go(path, { replace } = {}) {
  const h = '#' + path;
  if (location.hash === h) return;
  if (replace) { history.replaceState(null, '', h); onHash(); } else location.hash = h;
}
export const here = () => parseHash();

async function onHash() {
  const { path, query } = parseHash(), hash = location.hash || '#/library';
  if (current && S.leaveGuard && hash !== lastHash) {
    const ok = await S.leaveGuard();
    if (!ok) { history.replaceState(null, '', lastHash || '#/library'); return; }
  }
  if (lastHash) scrolls.set(lastHash, window.scrollY);
  const hit = routes.map(r => ({ r, m: r.re.exec(path) })).find(x => x.m);
  if (!hit) return go('/library', { replace: true });
  const params = Object.fromEntries(hit.r.keys.map((k, i) => [k, decodeURIComponent(hit.m[i + 1])]));
  if (current) { try { current.cleanup && current.cleanup(); } catch (_) { /* تجاهل */ } current.ctrl.abort(); }
  S.leaveGuard = null;
  const ctrl = new AbortController(), el = document.createElement('div'); el.className = 'view';
  const me = current = { ctrl, cleanup: null };
  slot.replaceChildren(el); lastHash = hash;
  bus.dispatchEvent(new CustomEvent('route', { detail: { path, query } }));
  const timer = setTimeout(() => { if (current === me && !el.firstChild) el.innerHTML = '<div class="empty"><span class="spinner lg"></span></div>'; }, 150);
  try {
    const mod = await hit.r.load();
    if (current !== me) return;
    el.replaceChildren();
    const cleanup = await mod.mount({ el, params, query, signal: ctrl.signal, go });
    if (current === me && typeof cleanup === 'function') me.cleanup = cleanup;
  } catch (e) {
    if (current === me && e.name !== 'AbortError') el.innerHTML = `<div class="empty"><b>تعذّر فتح الشاشة</b><span>${String(e.message || e).replace(/[<>&]/g, '')}</span></div>`;
  } finally { clearTimeout(timer); }
  if (current === me) window.scrollTo(0, scrolls.get(hash) || 0);
}
export function startRouter(container) { slot = container; window.addEventListener('hashchange', onHash); return onHash(); }
export function stopRouter() { window.removeEventListener('hashchange', onHash); current = null; lastHash = ''; }
