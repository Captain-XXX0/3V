// تحليل توافق روابط المشاهدة بدون تجاوز المصادقة أو DRM أو قيود المصدر.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./config');
const { guardedFetch } = require('./http');
const HISTORY = path.join(DATA_DIR, 'server-tests.json');
const MAX_HISTORY = 100;

function classify(url, type) {
  const pathName = new URL(url).pathname.toLowerCase();
  if (/\.m3u8(?:$|[?#])/.test(pathName) || /mpegurl|vnd\.apple\.mpegurl/i.test(type)) return 'HLS / M3U8';
  if (/\.mpd(?:$|[?#])/.test(pathName) || /dash\+xml/i.test(type)) return 'MPEG-DASH';
  if (/\.mp4(?:$|[?#])/.test(pathName) || /video\/mp4/i.test(type)) return 'MP4';
  if (/\.webm(?:$|[?#])/.test(pathName) || /video\/webm/i.test(type)) return 'WebM';
  if (/text\/html|application\/xhtml/i.test(type)) return 'صفحة HTML / مشغل مضمّن';
  if (/video\//i.test(type)) return 'ملف فيديو مباشر';
  return 'غير محدد';
}
function embedPolicy(headers) {
  const xfo = String(headers.get('x-frame-options') || '').trim();
  const csp = String(headers.get('content-security-policy') || '');
  const match = csp.match(/(?:^|;)\s*frame-ancestors\s+([^;]+)/i);
  if (match) {
    const value = match[1].trim();
    if (value.toLowerCase() === "'none'") return { allowed: false, reason: 'سياسة CSP تمنع التضمين (frame-ancestors none)' };
    if (value.toLowerCase() === "'self'") return { allowed: 'same-origin', reason: 'CSP تسمح بنفس المصدر فقط' };
    return { allowed: 'restricted', reason: `CSP تقيّد التضمين: ${value}` };
  }
  if (/^(deny)$/i.test(xfo)) return { allowed: false, reason: 'X-Frame-Options: DENY' };
  if (/^sameorigin$/i.test(xfo)) return { allowed: 'same-origin', reason: 'X-Frame-Options: SAMEORIGIN' };
  return { allowed: 'unknown', reason: 'لم يتم العثور على ترويسة تمنع التضمين؛ هذا لا يضمن عمل المشغل' };
}
async function readHistory() {
  try { const x = JSON.parse(await fs.promises.readFile(HISTORY, 'utf8')); return Array.isArray(x) ? x : []; }
  catch (_) { return []; }
}
async function saveHistory(item) {
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  const items = await readHistory();
  items.unshift(item);
  const tmp = HISTORY + '.tmp';
  await fs.promises.writeFile(tmp, JSON.stringify(items.slice(0, MAX_HISTORY), null, 2), { mode: 0o600 });
  await fs.promises.rename(tmp, HISTORY);
}
async function analyzeServer(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 2048) throw new Error('أدخل رابطًا صحيحًا (حتى 2048 حرفًا)');
  let url;
  try { url = new URL(raw); } catch (_) { throw new Error('صيغة الرابط غير صحيحة'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('المسموح روابط HTTP وHTTPS فقط');
  if (url.username || url.password) throw new Error('الروابط التي تحتوي على بيانات دخول مضمّنة مرفوضة');
  const started = Date.now();
  const { res, url: finalUrl } = await guardedFetch(url.href, {
    method: 'GET',
    headers: { 'User-Agent': 'V+HUB-Server-Analyzer/1.0', Accept: 'text/html,application/json,application/vnd.apple.mpegurl,video/*,*/*;q=0.8', Range: 'bytes=0-1023' },
    signal: AbortSignal.timeout(12000),
  }, { guard: true, maxRedirects: 5 });
  const headers = res.headers;
  const contentType = String(headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const policy = embedPolicy(headers);
  const result = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    checkedAt: new Date().toISOString(),
    inputUrl: url.href,
    finalUrl,
    status: res.status,
    ok: res.status >= 200 && res.status < 400,
    durationMs: Date.now() - started,
    contentType: contentType || 'غير معروف',
    kind: classify(finalUrl, contentType),
    contentLength: headers.get('content-length') || '',
    acceptRanges: headers.get('accept-ranges') || '',
    server: headers.get('server') || '',
    cors: headers.get('access-control-allow-origin') || 'غير معلن',
    embed: policy,
    notes: [],
  };
  if (res.status === 401 || res.status === 403) result.notes.push('المصدر يطلب صلاحية أو يرفض الطلب؛ قد يحتاج جلسة أو Referer صالحًا.');
  if (res.status === 404 || res.status === 410) result.notes.push('الرابط غير موجود أو انتهت صلاحيته.');
  if (result.kind === 'HLS / M3U8' || result.kind === 'MPEG-DASH') result.notes.push('قد يحتاج المشغل إلى دعم البروتوكول وسياسات CORS المناسبة.');
  if (result.kind.startsWith('صفحة HTML')) result.notes.push('هذا رابط صفحة مشغل وليس بالضرورة رابط فيديو مباشر.');
  if (policy.allowed === false || policy.allowed === 'same-origin') result.notes.push('التضمين من نطاق لوحة الإدارة قد يكون محظورًا.');
  result.notes.push('الفحص لا يتجاوز تسجيل الدخول أو DRM أو حماية المصدر، ولا يضمن توافق المشغل بعد الفحص الشبكي.');
  try { if (res.body) await res.body.cancel(); } catch (_) {}
  await saveHistory(result);
  return result;
}
module.exports = { analyzeServer, readHistory, classify, embedPolicy };
