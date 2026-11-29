// غلاف للـroutes: أخطاء متوقعة (SiteError) = 400 برسالة عربي، وأي حاجة تانية = 500 من غير ما نسرّب تفاصيل
'use strict';
const { SiteError } = require('./util');
const wrap = f => (req, res) => Promise.resolve(f(req, res)).catch(e => {
  const known = e instanceof SiteError;
  if (!known) console.error(e);
  if (res.headersSent) return res.end();
  res.status(known ? 400 : 500).json({ error: known ? e.message : 'خطأ داخلي' });   // التفاصيل في لوج السيرفر بس
});
module.exports = { wrap };
