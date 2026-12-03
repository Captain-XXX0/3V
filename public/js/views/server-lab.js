// معمل فحص روابط السيرفرات: نتائج فعلية من Backend وسجل آخر الاختبارات.
'use strict';
import { $, html, fragment, mount as paint, api, run, toast } from '../lib.js';

const stateLabel = r => r.ok ? 'استجاب السيرفر' : 'السيرفر أعاد استجابة غير ناجحة';
function resultView(r) {
  const policy = r.embed || {};
  return html`<section class="card stack" aria-live="polite">
    <div class="row between"><h3>نتيجة التحليل</h3><span class="badge ${r.ok ? 'ok' : 'bad'}">${r.status} · ${stateLabel(r)}</span></div>
    <div class="lab-metrics">
      <div class="lab-metric"><span>نوع المحتوى</span><b>${r.kind}</b></div>
      <div class="lab-metric"><span>زمن الاستجابة</span><b>${r.durationMs} ms</b></div>
      <div class="lab-metric"><span>Content-Type</span><b dir="ltr">${r.contentType}</b></div>
      <div class="lab-metric"><span>التضمين</span><b>${policy.reason || 'غير محدد'}</b></div>
    </div>
    <div class="field"><label>الرابط النهائي بعد التحويلات</label><code class="ltr lab-result-url">${r.finalUrl}</code></div>
    <div class="lab-metrics">
      <div class="lab-metric"><span>حجم المحتوى</span><b>${r.contentLength || 'غير معلن'}</b></div>
      <div class="lab-metric"><span>Accept-Ranges</span><b>${r.acceptRanges || 'غير معلن'}</b></div>
      <div class="lab-metric"><span>CORS</span><b dir="ltr">${r.cors}</b></div>
      <div class="lab-metric"><span>Server</span><b dir="ltr">${r.server || 'غير معلن'}</b></div>
    </div>
    <div class="stack"><b>ملاحظات الفحص</b>${r.notes.map(n => html`<p class="note">${n}</p>`)}</div>
  </section>`;
}
export async function mount({ el, signal }) {
  let current = null;
  const draw = () => paint(el, html`<div class="view-head"><div><h1>معمل السيرفرات</h1><p>افحص حالة رابط المشاهدة ونوع المحتوى وسياسات التضمين قبل إضافته للعمل.</p></div></div>
    <section class="card stack">
      <form id="analyze-form" class="stack">
        <div class="field"><label for="server-url">رابط السيرفر</label><input id="server-url" class="input ltr" type="url" placeholder="https://example.com/embed/..." required maxlength="2048" autocomplete="url"></div>
        <div class="row"><button id="analyze-btn" class="btn primary" type="submit">تحليل الرابط</button><span class="muted">يدعم HTTP وHTTPS فقط</span></div>
      </form>
    </section>
    <div id="result">${current ? resultView(current) : ''}</div>
    <section class="card stack"><div class="row between"><h3>سجل الاختبارات</h3><button id="refresh-history" class="btn sm">تحديث</button></div><div id="history" class="stack"><p class="muted">جاري تحميل السجل…</p></div></section>`);
  const loadHistory = async () => {
    const target = $('#history', el);
    try {
      const data = await api('/api/server-lab/history', { quiet: true });
      if (signal.aborted) return;
      target.replaceChildren();
      if (!data.tests.length) { target.append(fragment(html`<p class="muted">لا توجد اختبارات محفوظة حتى الآن.</p>`)); return; }
      for (const r of data.tests.slice(0, 30)) {
        const item = document.createElement('div'); item.className = 'row between server-history-item';
        const info = document.createElement('div'); info.className = 'stack';
        const title = document.createElement('b'); title.textContent = `${r.kind} · ${r.status}`;
        const url = document.createElement('code'); url.className = 'ltr'; url.textContent = r.inputUrl;
        const date = document.createElement('small'); date.className = 'muted'; date.textContent = new Date(r.checkedAt).toLocaleString();
        info.append(title, url, date); item.append(info); target.append(item);
      }
    } catch (e) { target.textContent = e.message; }
  };
  draw(); await loadHistory();
  $('#analyze-form', el).addEventListener('submit', e => {
    e.preventDefault();
    const url = $('#server-url', el).value.trim();
    run($('#analyze-btn', el), async () => {
      const r = await api('/api/server-lab/analyze', { method: 'POST', body: { url } });
      current = r;
      $('#result', el).replaceChildren(fragment(resultView(r)));
      await loadHistory();
      if (r.ok) toast('اكتمل فحص الرابط'); else toast('اكتمل الفحص مع استجابة غير ناجحة', 'err');
    });
  });
  $('#refresh-history', el).onclick = loadHistory;
  return () => {};
}
