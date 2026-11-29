// بيتنفّذ قبل أول رسم: بيطبّق المظهر المحفوظ عشان مايحصلش وميض ألوان
(function () {
  var r = document.documentElement;
  try {
    var mode = localStorage.getItem('vhub_mode') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    r.dataset.theme = mode;
    var t = JSON.parse(localStorage.getItem('vhub_theme') || 'null');
    if (t) {
      if (t.accent) { r.style.setProperty('--ac', t.accent); r.style.setProperty('--ac-ink', ink(t.accent)); }
      if (t.accent2) r.style.setProperty('--ac2', t.accent2);
      if (t.density) r.style.setProperty('--card-w', t.density + 'px');
      if (t.anim === false) r.classList.add('noanim');
    }
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = mode === 'light' ? '#f3f2ef' : '#0f1012';
  } catch (e) { /* مفيش تخزين محلي */ }
  function ink(hex) { var h = String(hex).replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); if (isNaN(n)) return '#fff'; var l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l > 0.62 ? '#111' : '#fff'; }
})();
