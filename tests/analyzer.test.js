// اختبارات منطق تحليل نوع المحتوى وسياسات تضمين السيرفر.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classify, embedPolicy, analyzeServer } = require('../server/analyzer');

test('تمييز صيغ الفيديو الشائعة', () => {
  assert.equal(classify('https://cdn.example/video.m3u8', ''), 'HLS / M3U8');
  assert.equal(classify('https://cdn.example/video.mpd', ''), 'MPEG-DASH');
  assert.equal(classify('https://cdn.example/video.mp4', ''), 'MP4');
  assert.equal(classify('https://cdn.example/embed/1', 'text/html'), 'صفحة HTML / مشغل مضمّن');
});
test('قراءة قيود iframe من CSP و X-Frame-Options', () => {
  assert.equal(embedPolicy(new Headers({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" })).allowed, false);
  assert.equal(embedPolicy(new Headers({ 'x-frame-options': 'SAMEORIGIN' })).allowed, 'same-origin');
  assert.equal(embedPolicy(new Headers({})).allowed, 'unknown');
});

test('رفض الروابط المحلية والأنظمة غير المدعومة وبيانات الدخول المضمنة', async () => {
  await assert.rejects(() => analyzeServer('http://127.0.0.1:3000/'), /شبكة خاصة|مرفوض/);
  await assert.rejects(() => analyzeServer('file:///etc/passwd'), /HTTP وHTTPS/);
  await assert.rejects(() => analyzeServer('https://user:pass@example.com/'), /بيانات دخول/);
});
