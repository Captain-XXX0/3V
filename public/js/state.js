// حالة التطبيق المشتركة بين الشاشات + تحميل بيانات مع كاش (stale-while-revalidate)
'use strict';
import { api } from './lib.js';

export const S = {
  me: null, cfg: null, works: null,          // works = ملخص القائمة (بيتعرض فوراً من الكاش وبيتحدّث في الخلفية)
  searchQ: '', results: null, errors: [],     // آخر بحث (بيفضل لما ترجع للشاشة)
  sc: {},                                     // حالة شاشة الاستخراج (بتفضل بين التنقلات)
  leaveGuard: null,                           // دالة بتمنع الخروج من المحرر لو فيه تعديلات ما اتحفظتش
};
let worksP = null;
/** القائمة: لو متكاشة بيرجّعها فوراً، وبيحدّثها في الخلفية (onFresh بتتنده لما توصل نسخة جديدة) */
export function getWorks(onFresh) {
  const fresh = () => (worksP ||= api('/api/works').then(w => { S.works = w; return w; }).finally(() => { worksP = null; }));
  if (S.works) { if (onFresh) fresh().then(onFresh).catch(() => {}); return Promise.resolve(S.works); }
  return fresh();
}
export const invalidateWorks = () => { S.works = null; };
// السيرفر بدأ من جديد (الاستضافة مسحت الإعدادات): نحافظ على مظهر المتصفح بدل ما يرجع للافتراضي
export function keepLocalTheme(cfg) {
  if (!cfg || !cfg.fresh) return cfg;
  try { const t = JSON.parse(localStorage.getItem('vhub_theme') || 'null'); if (t) for (const k of ['accent', 'accent2', 'density', 'brand']) if (t[k]) cfg[k] = t[k]; if (t && t.anim === false) cfg.anim = false; } catch (_) { /* تجاهل */ }
  return cfg;
}
export async function loadCfg(force) { if (!S.cfg || force) S.cfg = keepLocalTheme(await api('/api/settings')); return S.cfg; }
