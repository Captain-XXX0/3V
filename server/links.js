// فحص صلاحية اللينكات
'use strict';
const { httpGet } = require('./http');
const { SiteError, normalizeUrl, validUrl, pool } = require('./util');
async function checkUrl(url, timeout = 8000) {
  try {
    let r = await httpGet(url, { timeout, method: 'HEAD' });
    if ([403, 405, 501].includes(r.status)) r = await httpGet(url, { timeout, maxBytes: 64 * 1024 }).catch(e => { if (e instanceof SiteError && /كبير/.test(e.message)) return { status: 200 }; throw e; });
    return { url, status: r.status, ok: r.status > 0 && r.status < 400 };
  } catch (e) { return { url, status: 0, ok: false, error: String(e.message || e).slice(0, 120) }; }
}
async function checkUrls(urls, workers = 8) {
  urls = [...new Set(urls.filter(validUrl))];
  const rs = await pool(urls, workers, u => checkUrl(u));
  return Object.fromEntries(rs.map(r => [r.url, r]));
}
async function checkWorkLinks(work) {
  const items = [];
  for (const s of work.seasons || []) for (const e of s.episodes || []) {
    let urls = (e.servers || []).filter(x => x && typeof x === 'object' && x.url).map(x => x.url);
    if (!urls.length && String(e.link || '').trim()) urls = [e.link.trim()];
    items.push([e, urls.map(normalizeUrl)]);
  }
  const res = await checkUrls(items.flatMap(([, us]) => us));
  let total = 0, good = 0, bad = 0;
  for (const [e, us] of items) {
    if (!us.length) continue;
    total++;
    const ok = us.some(u => res[u] && res[u].ok);
    e.link_status = ok ? '✅ Link Working' : '❌ Link Invalid';
    ok ? good++ : bad++;
  }
  work.link_status = total && !bad ? '✅ Link Working' : bad ? '❌ Link Invalid' : '';
  return { total, good, bad };
}

module.exports = { checkUrl, checkUrls, checkWorkLinks };
