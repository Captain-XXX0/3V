// شاشة الاستخراج: بحث/تصفح في المصادر → نافذة عامة للعمل → «أضف لقائمتي» أو «نشر في الموقع» مباشرة
'use strict';
import { html, mount as paint, api, toast } from '../lib.js';
import { S } from '../state.js';
import { mountScraper } from '../parts/scraper.js';
import { mergeScraped, scrapedToWork } from '../parts/merge.js';

/** بيضيف العمل لقائمتك أو بيحدّث الموجود (نفس رابط المصدر أو نفس الاسم) — مفيش نسخة تانية ومفيش سؤال */
async function ensureLocal(sc, ref) {
  const work = scrapedToWork(sc);
  if (ref && ref.ext_id) { work.scrape_ext = ref.ext_id; work.scrape_src = ref.source || ''; }
  const r = await api('/api/works', { method: 'POST', body: { work } });
  S.works = null;
  if (!r.duplicate) return { id: r.id, duplicate: false, merged: 0 };
  const w = await api('/api/works/' + r.id), n = mergeScraped(w, sc);
  if (work.scrape_ext && !w.scrape_ext) { w.scrape_ext = work.scrape_ext; w.scrape_src = work.scrape_src; }
  const u = await api('/api/works/' + r.id, { method: 'PUT', body: w });
  return { id: r.id, duplicate: true, merged: n, work: u.work };
}
async function addToList(sc, ref) {
  const r = await ensureLocal(sc, ref);
  toast(r.duplicate ? `اتحدّث في قائمتك (${r.merged} حلقة)` : 'اتضاف لقائمتك بالسيرفرات');
  return r;
}
async function publishNow(sc, ref) {
  const l = await ensureLocal(sc, ref);
  const p = await api(`/api/works/${l.id}/publish`, { method: 'POST' });     // السيرفر بيجيب البانر والكاست والبيانات الناقصة وبينشر (أو بيحدّث الموجود)
  S.works = null;
  toast(`${p.created ? 'اتنشر' : 'اتحدّث'} في الموقع (${p.stats.episodes} حلقة، ${p.stats.servers} سيرفر)`);
  return { ...l, ...p, id: l.id, work: p.work };
}

export function mount({ el }) {
  paint(el, html`<div class="view-head"><div><h1>استخراج</h1><p>اضغط على أي عمل وهتفتحلك شاشة فيها الاستخراج، ومنها تضيفه لقائمتك أو تنشره في الموقع على طول.</p></div></div><div id="scbox"></div>`);
  return mountScraper(el.querySelector('#scbox'), { modal: true, useLabel: 'أضف لقائمتي', onUse: addToList, onPublish: publishNow, query: S.searchQ }, S.sc);
}
