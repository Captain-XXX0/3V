// نشر عمل واحد في قاعدة الموقع (مشترك بين زرار النشر في المحرر ومهمة النشر الجماعي)
'use strict';
const { SiteError } = require('./util');
const { enrichWork, needsEnrich, fillCastImages, hasCast } = require('./providers');
const { toPanel } = require('./panel');
const { SiteDB } = require('./sitedb');
const { getCfg } = require('./store');

const db = () => new SiteDB(getCfg());
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new SiteError(msg)), ms).unref())]);

async function publishOne(w) {
  if (!w.enrich_v2 && needsEnrich(w)) await enrichWork(w, null, getCfg().tmdb_key, getCfg());
  if (hasCast(w) && Array.isArray(w.cast)) await fillCastImages(w.cast, getCfg());      // صور الكاست الناقصة قبل النشر
  const pw = toPanel(w);
  if (!pw.title.trim()) throw new SiteError('اسم العمل مطلوب');
  const d = db(), linked = !!pw.id;
  if (!linked) { const sid = await d.findMatch(pw); if (sid) pw.id = sid; }        // موجود في الموقع بنفس الاسم: حدّثه ومتعملش نسخة تانية
  const r = await d.saveWork(pw, linked);                                            // لو لسه مش مربوط متمسحش حلقات الموقع الناقصة عندك
  w.sid = r.id; w.published_at = new Date().toISOString();
  return { ...r, matched: !linked && !r.created };
}
module.exports = { publishOne, withTimeout, db };
