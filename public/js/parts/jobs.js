// المهام الطويلة (نشر جماعي / استخراج جماعي): شريط تقدّم عام شغّال في كل الشاشات + نافذة تفاصيل (كل عمل وحالته)
// المهمة بتشتغل على السيرفر: تقدر تقفل الصفحة أو تتنقل وهي كاملة، وتوقّفها وتكمّل من مكان ما وقفت.
'use strict';
import { $, $$, html, mount as paint, icon, api, bus, toast, modal, on, run } from '../lib.js';
import { S } from '../state.js';

const NAME = { publish: 'النشر', extract: 'الاستخراج' };
const ICON = { publish: 'publish', extract: 'bolt' };
const STATUS_T = { running: 'شغّال', stopping: 'بيوقف…', stopped: 'واقف', done: 'خلص', error: 'وقف بخطأ' };
const ITEM_T = { queued: 'مستني', running: 'شغّال', ok: 'تم', failed: 'فشل', skipped: 'اتخطّى' };
const ITEM_C = { queued: '', running: 'ac', ok: 'ok', failed: 'bad', skipped: 'warn' };

let data = { publish: null, extract: null }, timer = null, dock = null, started = false;
const seen = {};                                     // آخر حالة شفناها لكل نوع (عشان نعرف نبعت إشعار لما يخلص)
export const isActive = k => !!(data[k] && (data[k].status === 'running' || data[k].status === 'stopping'));
const pct = j => j && j.total ? Math.min(100, Math.round(j.processed / j.total * 100)) : 0;

export function initJobs() {
  if (started) return; started = true;
  dock = document.createElement('div'); dock.className = 'jdock'; dock.id = 'jobdock'; dock.setAttribute('aria-live', 'polite');
  document.body.append(dock);
  on(dock, 'click', '[data-jo]', (e, b) => openJob(b.dataset.jo));
  on(dock, 'click', '[data-js]', (e, b) => act(b.dataset.js, 'stop', b));
  on(dock, 'click', '[data-jr]', (e, b) => act(b.dataset.jr, 'resume', b));
  on(dock, 'click', '[data-jx]', async (e, b) => { await api(`/api/jobs/${b.dataset.jx}/dismiss`, { method: 'POST' }).catch(() => {}); if (data[b.dataset.jx]) data[b.dataset.jx].dismissed = true; draw(); });
  poll();
}
export function stopJobs() { started = false; clearTimeout(timer); timer = null; data = { publish: null, extract: null }; if (dock) { dock.remove(); dock = null; } }

async function poll() {
  clearTimeout(timer);
  if (!started) return;
  try { const d = await api('/api/jobs', { quiet: true }); changed(d); data = d; } catch (_) { /* السيرفر مش متاح: نعيد المحاولة */ }
  draw();
  timer = setTimeout(poll, isActive('publish') || isActive('extract') ? 1200 : 6000);
}
// لما العدّاد يتحرك القائمة بتتحدّث، ولما المهمة تخلص بنبعت إشعار
function changed(d) {
  for (const k of ['publish', 'extract']) {
    const j = d[k], prev = seen[k];
    if (!j) continue;
    if (prev && prev.id === j.id) {
      if (prev.processed !== j.processed || prev.ok !== j.ok) { S.works = null; bus.dispatchEvent(new CustomEvent('jobchange', { detail: { kind: k } })); }
      const wasActive = prev.status === 'running' || prev.status === 'stopping', nowActive = j.status === 'running' || j.status === 'stopping';
      if (wasActive && !nowActive) toast(`${NAME[k]}: ${j.msg || STATUS_T[j.status]}`, j.status === 'error' || j.failed ? 'err' : 'ok');
    } else if (!prev && (j.status === 'running')) { S.works = null; bus.dispatchEvent(new CustomEvent('jobchange', { detail: { kind: k } })); }
    seen[k] = { id: j.id, status: j.status, processed: j.processed, ok: j.ok };
  }
}

function row(k) {
  const j = data[k]; if (!j || j.dismissed) return '';
  const on_ = j.status === 'running' || j.status === 'stopping', p = pct(j);
  return html`<div class="jd ${j.status}"><div class="jd-top"><b>${icon(ICON[k])}${NAME[k]}${k === 'publish' ? (j.params.mode === 'new' ? ' (الجديد)' : ' (تحديث الكل)') : ''}</b>
      <span class="jd-n">${j.processed}/${j.total}</span><span class="pill ${on_ ? 'ac' : j.status === 'done' ? 'ok' : 'warn'}">${STATUS_T[j.status]}</span>
      ${j.ok ? html`<span class="pill ok">✓ ${j.ok}</span>` : ''}${j.failed ? html`<span class="pill bad">✗ ${j.failed}</span>` : ''}${j.skipped ? html`<span class="pill warn">${j.skipped} اتخطّى</span>` : ''}
      <span class="jd-acts"><button class="btn sm" data-jo="${k}">تفاصيل</button>${on_ ? html`<button class="btn sm danger" data-js="${k}" ${j.status === 'stopping' ? 'disabled' : ''}>${icon('stop')}إيقاف</button>` : ''}${j.canResume ? html`<button class="btn sm primary" data-jr="${k}">${icon('play')}كمّل</button>` : ''}${on_ ? '' : html`<button class="btn sm ghost icon" data-jx="${k}" aria-label="إخفاء" title="إخفاء">${icon('x')}</button>`}</span></div>
    <div class="progress ${on_ && !j.processed ? 'busy' : ''}"><i class="${j.status === 'done' && !j.failed ? 'full' : ''}" style="width:${p}%"></i></div>
    <div class="jd-msg">${j.msg || ''}</div></div>`;
}
function draw() {
  if (!dock) return;
  const s = ['extract', 'publish'].map(row).map(x => x.s || '').join('');
  if (dock._last !== s) { dock.innerHTML = s; dock._last = s; }
  dock.hidden = !s;
  document.body.classList.toggle('has-jdock', !!s);
}

async function act(kind, what, btn, body) {
  await run(btn, async () => {
    data[kind] = await api(`/api/jobs/${kind}/${what}`, { method: 'POST', body });
    draw(); poll();
  });
}

/** بدء مهمة: بيبدأها على السيرفر ويفتح نافذة التقدّم */
export async function startJob(kind, body) {
  if (isActive(kind)) { toast(`فيه ${NAME[kind] === 'النشر' ? 'نشر' : 'استخراج'} شغّال دلوقتي`, 'err'); return openJob(kind); }
  const j = await api(`/api/jobs/${kind}`, { method: 'POST', body });
  data[kind] = j; seen[kind] = null; draw(); poll(); openJob(kind);
  return j;
}

// ---------------------------------------------------------------- نافذة التفاصيل
let dlg = null;
export function openJob(kind) {
  if (dlg) { dlg.close(); }
  let filter = 'all', full = null, alive = true, first = true;
  const m = dlg = modal({ title: `${NAME[kind]} — التفاصيل`, size: 'lg', cls: 'jmodal', body: html`<div class="jm"><div class="jm-sum"></div><div class="jm-list"></div></div>`,
    footer: html`<span class="jm-acts"></span><button class="btn ghost" data-close>إغلاق</button>`, onClose: () => { alive = false; clearTimeout(t); if (dlg === m) dlg = null; } });
  let t = null;
  const lst = m.$('.jm-list'), sum = m.$('.jm-sum'), acts = m.$('.jm-acts');
  const FIL = [['all', 'الكل'], ['failed', 'الفاشل'], ['ok', 'اللي تم'], ['queued', 'اللي لسه'], ['skipped', 'اللي اتخطّى']];
  function paintAll() {
    const j = full; if (!j) return;
    const on_ = j.status === 'running' || j.status === 'stopping';
    paint(sum, html`<div class="row" style="gap:8px;flex-wrap:wrap"><span class="pill ${on_ ? 'ac' : j.status === 'done' ? 'ok' : 'warn'}">${STATUS_T[j.status]}</span>
        <span class="pill">${j.processed}/${j.total}</span><span class="pill ok">✓ تم ${j.ok}</span>${j.failed ? html`<span class="pill bad">✗ فشل ${j.failed}</span>` : ''}${j.skipped ? html`<span class="pill warn">اتخطّى ${j.skipped}</span>` : ''}${j.queued ? html`<span class="pill">لسه ${j.queued}</span>` : ''}${j.existing ? html`<span class="pill">${j.existing} موجودين قبل كده</span>` : ''}</div>
      <div class="progress ${on_ && !j.processed ? 'busy' : ''}" style="margin:10px 0"><i class="${j.status === 'done' && !j.failed ? 'full' : ''}" style="width:${pct(j)}%"></i></div>
      <div class="jm-msg">${on_ ? html`<span class="spinner"></span>` : ''}<span>${j.msg || ''}</span></div>
      <div class="seg jm-flt" role="group">${FIL.map(([v, tx]) => html`<button data-f="${v}" class="${filter === v ? 'on' : ''}">${tx}${v !== 'all' && j[v] ? ` (${j[v]})` : ''}</button>`)}</div>`);
    paint(acts, html`${on_ ? html`<button class="btn danger" data-a="stop" ${j.status === 'stopping' ? 'disabled' : ''}>${icon('stop')}إيقاف</button>` : ''}${j.canResume ? html`<button class="btn primary" data-a="resume">${icon('play')}كمّل من مكان ما وقفت</button>` : ''}${j.canRetry ? html`<button class="btn" data-a="retry">${icon('refresh')}أعد الفاشلين</button>` : ''}`);
    const items = (j.items || []).filter(i => filter === 'all' || i.s === filter);
    const top = lst.scrollTop;
    paint(lst, items.length ? html`${items.map(i => html`<div class="jrow ${i.s}"><span class="pill ${ITEM_C[i.s]}">${i.s === 'running' ? html`<span class="spinner"></span>` : ''}${ITEM_T[i.s]}</span><b>${i.t}</b><small>${i.m || ''}</small></div>`)}`
      : html`<div class="empty" style="padding:26px">${j.items && j.items.length ? 'مفيش حاجة بالفلتر ده' : 'لسه بدوّر على أعمال…'}</div>`);
    if (first) { const r = lst.querySelector('.jrow.running'); if (r) r.scrollIntoView({ block: 'center' }); first = false; } else lst.scrollTop = top;
  }
  async function tick() {
    if (!alive) return;
    try { full = await api(`/api/jobs/${kind}`, { quiet: true }); if (!full) { m.close(); return; } data[kind] = { ...full, items: undefined }; paintAll(); } catch (_) { /* نعيد */ }
    if (alive) t = setTimeout(tick, full && (full.status === 'running' || full.status === 'stopping') ? 1200 : 4000);
  }
  on(m.el, 'click', '.jm-flt [data-f]', (e, b) => { filter = b.dataset.f; first = false; paintAll(); });
  on(m.el, 'click', '[data-a]', (e, b) => run(b, async () => {
    const a = b.dataset.a;
    await api(`/api/jobs/${kind}/${a === 'stop' ? 'stop' : 'resume'}`, { method: 'POST', body: a === 'retry' ? { retryFailed: true } : {} });
    clearTimeout(t); tick(); poll();
  }));
  tick();
}
