// HTTP خارجي آمن: بيرفض الشبكات الخاصة (حتى بعد التحويلات redirect) + كاش DNS + كاش JSON قصير
'use strict';
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const dns = require('dns').promises;
const { SiteError, UA } = require('./util');

// ---------- فحص العناوين الخاصة (BlockList: بيغطي كل صيغ IPv4/IPv6 بما فيها ::ffff:7f00:1 و ::127.0.0.1) ----------
const BLOCK = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) BLOCK.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) BLOCK.addSubnet(a, n, 'ipv6');

function isPrivateIp(ip) {
  ip = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v = net.isIP(ip);
  if (!v) return true;                               // أي حاجة مش IP صالح = نرفضها
  return BLOCK.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

// lookup بيتنفّذ وقت الاتصال الفعلي: العنوان اللي اتفحص هو نفسه اللي بيتوصّل بيه (بيقفل DNS rebinding)
function safeLookup(hostname, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  dns.lookup(hostname, { all: true, family: (opts && opts.family) || 0 }).then(addrs => {
    if (!addrs.length) return cb(new SiteError('الدومين مش موجود'));
    if (addrs.some(a => isPrivateIp(a.address))) return cb(new SiteError('الرابط ده جوه شبكة خاصة — مرفوض'));
    if (opts && opts.all) cb(null, addrs); else cb(null, addrs[0].address, addrs[0].family);
  }, err => cb(err));
}

function assertPublicUrl(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new SiteError('رابط غير مدعوم');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host)) throw new SiteError('الرابط ده جوه شبكة خاصة — مرفوض');
  return u;
}
async function assertPublicHost(url) {              // للتوافق: فحص مبدئي (الحماية الحقيقية في safeLookup)
  const u = assertPublicUrl(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return;
  const ips = (await dns.lookup(host, { all: true }).catch(() => [])).map(a => a.address);
  if (ips.some(isPrivateIp)) throw new SiteError('الرابط ده جوه شبكة خاصة — مرفوض');
}

// ---------- طلب واحد (من غير redirect) عبر http/https مع lookup آمن؛ بيرجّع شكل شبيه بـ fetch Response ----------
function rawRequest(url, { method = 'GET', headers = {}, signal, guard = true } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = guard ? assertPublicUrl(url) : new URL(url); } catch (e) { return reject(e); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method, headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers }, lookup: guard ? safeLookup : undefined, signal }, res => {
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let out = res;
      if (method !== 'HEAD') {
        if (enc === 'gzip' || enc === 'x-gzip') out = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') out = res.pipe(zlib.createInflate());
        else if (enc === 'br') out = res.pipe(zlib.createBrotliDecompress());
        if (out !== res) out.on('error', () => res.destroy());
      }
      const status = res.statusCode || 0;
      const response = {
        status, ok: status >= 200 && status < 300, url: u.href,
        headers: { get: k => { const v = res.headers[String(k).toLowerCase()]; return Array.isArray(v) ? v.join(', ') : (v ?? null); } },
        body: { [Symbol.asyncIterator]: () => out[Symbol.asyncIterator](), cancel: () => { try { res.destroy(); out.destroy(); } catch (_) { /* خلصان */ } } },
        async arrayBuffer() { const parts = []; for await (const c of out) parts.push(c); const b = Buffer.concat(parts); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
      };
      resolve(response);
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------- الطلب: التحويلات بنمشي عليها بإيدينا ونفحص كل خطوة ----------
async function guardedFetch(url, init = {}, { guard = true, maxRedirects = 5 } = {}) {
  let cur = url;
  for (let hop = 0; ; hop++) {
    const r = await rawRequest(cur, { method: init.method, headers: init.headers, signal: init.signal, guard });
    const loc = r.headers.get('location');
    if (loc && r.status >= 300 && r.status < 400) {
      if (hop >= maxRedirects) { r.body.cancel(); throw new SiteError('تحويلات كتير قوي'); }
      r.body.cancel();
      cur = new URL(loc, cur).href;
      continue;
    }
    return { res: r, url: cur };
  }
}
async function httpGet(url, { timeout = 15000, maxBytes = 4 * 1024 * 1024, headers = {}, method = 'GET', guard = true } = {}) {
  const { res: r, url: finalUrl } = await guardedFetch(url, { method, headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.8', ...headers }, signal: AbortSignal.timeout(timeout) }, { guard });
  if (method === 'HEAD') return { status: r.status, url: finalUrl, body: Buffer.alloc(0) };
  const chunks = []; let total = 0;
  for await (const c of r.body || []) {
    total += c.length;
    if (total > maxBytes) { try { r.body.cancel(); } catch (_) { /* تجاهل */ } throw new SiteError('الرد كبير قوي'); }
    chunks.push(c);
  }
  return { status: r.status, url: finalUrl, body: Buffer.concat(chunks), headers: r.headers };
}

// ---------- كاش JSON (TTL) للبحث والتفاصيل: نفس الطلب مرتين = رد فوري ----------
const jsonCache = new Map();                      // url -> { v, exp }
const inflight = new Map();                       // url -> Promise (طلبين متطابقين في نفس اللحظة = طلب واحد)
async function httpJson(url, opts = {}) {
  const ttl = opts.ttl ?? 10 * 60_000;
  if (ttl) {
    const hit = jsonCache.get(url);
    if (hit && hit.exp > Date.now()) return structuredClone(hit.v);
    if (inflight.has(url)) return inflight.get(url).then(structuredClone);
  }
  const run = (async () => {
    const r = await httpGet(url, opts);
    if (r.status !== 200) throw new SiteError('HTTP ' + r.status);
    const v = JSON.parse(r.body.toString('utf8'));
    if (ttl) {
      if (jsonCache.size > 400) jsonCache.delete(jsonCache.keys().next().value);
      jsonCache.set(url, { v: structuredClone(v), exp: Date.now() + ttl });
    }
    return v;
  })();
  if (ttl) { inflight.set(url, run); run.finally(() => inflight.delete(url)).catch(() => {}); }
  return run;
}
const Q = encodeURIComponent;

module.exports = { isPrivateIp, safeLookup, assertPublicHost, guardedFetch, httpGet, httpJson, Q };
