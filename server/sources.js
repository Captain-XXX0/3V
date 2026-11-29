// مصادر الاستخراج (الهبات)
'use strict';

// id = اسم المحرك في engines.py. الترتيب هو ترتيب ظهورهم في القايمة.
const DEFAULTS = [
  ['topcinema', 'توب سينما', 'https://topcinemaa.vip'],
  ['cimalight', 'سيما لايت', 'https://e.cimalight.co'],
  ['mycima', 'ماي سيما', 'https://vid.mycima.cc'],
  ['wecima', 'وي سيما', 'https://wecima.cx'],
  ['qfilm', 'كيو فيلم', 'https://a.qfilm.tv'],
  ['cimanow', 'سيما ناو', 'https://cimanow.cc'],
  ['moviz', 'موفيز لاند', 'https://www.moviz.land'],
  ['cartoon4l', 'كرتون 4L', 'https://4l.ieqvkik.shop'],
  ['witanime', 'ويت أنمي', 'https://witanime.site'],
  ['animerco', 'أنمي إيركو', 'https://eva.animerco.org'],
  ['anime3rb', 'أنمي عرب', 'https://anime3rb.com'],
  ['animephoenix', 'أنمي فينيكس', 'https://anime-phoenix.com'],
];
const SRC_BASES = Object.fromEntries(DEFAULTS.map(([k, , b]) => [k, b]));
const SRC_NAMES = Object.fromEntries(DEFAULTS.map(([k, n]) => [k, n]));
const ENGINE_KINDS = ['auto', ...DEFAULTS.map(d => d[0])];
const HOST_HINTS = [['topcinema', 'topcinema'], ['cimalight', 'cimalight'], ['mycima', 'mycima'], ['wecima', 'wecima'], ['qfilm', 'qfilm'],
  ['cimanow', 'cimanow'], ['moviz', 'moviz'], ['ieqvkik', 'cartoon4l'], ['witanime', 'witanime'], ['animerco', 'animerco'],
  ['anime3rb', 'anime3rb'], ['anime-phoenix', 'animephoenix']];
const detectSrc = base => { const h = String(base || '').toLowerCase(); const f = HOST_HINTS.find(([n]) => h.includes(n)); return f ? f[1] : 'topcinema'; };
const isOld = x => /ahwak|اهواك|أهواك/i.test(String(x && x.engine) + ' ' + String(x && x.base) + ' ' + String(x && x.name));   // مصدر أهواك اتشال نهائياً
function cleanBase(b) {
  b = String(b || '').trim(); if (!b) return '';
  if (!/^https?:\/\//i.test(b)) b = 'https://' + b;
  try { return new URL(b).origin; } catch { return ''; }
}
const defaultList = () => DEFAULTS.map(([id, name, base]) => ({ id, name, engine: id, base }));
function normSources(c) {
  let arr = []; try { arr = JSON.parse(c.sources || '[]'); } catch {}
  arr = Array.isArray(arr) ? arr : [];
  const hadOld = arr.some(isOld);
  const seen = new Set(); const out = [];
  arr.slice(0, 40).forEach((x, i) => {
    if (!x || isOld(x)) return;
    let id = String(x.id || '').replace(/[^\w-]/g, '').slice(0, 24) || 's' + i;
    while (seen.has(id)) id += 'x'; seen.add(id);
    const name = String(x.name || '').trim().slice(0, 30), base = cleanBase(x.base);
    if (/egydead|egy-?dead/i.test(String(x.engine) + ' ' + String(x.base) + ' ' + name)) return;   // مصدر ايجي ديد اتشال نهائياً
    if (name && base) out.push({ id, name, engine: ENGINE_KINDS.includes(x.engine) ? x.engine : 'auto', base });
  });
  // أول مرة، أو قايمة قديمة فيها أهواك: نضيف المصادر الجاهزة الناقصة (بنحافظ على أي مصدر مخصص ضافه المستخدم)
  if (!out.length || hadOld) {
    for (const d of defaultList()) if (!out.some(o => o.id === d.id || o.base === d.base)) out.push(d);
  }
  return out;
}
function pickSource(want, c) {
  const list = normSources(c), s = list.find(x => x.id === want) || list.find(x => x.id === c.src_active) || list[0];
  return { engine: s.engine, base: s.base };
}

module.exports = { SRC_BASES, SRC_NAMES, ENGINE_KINDS, detectSrc, cleanBase, normSources, pickSource };
