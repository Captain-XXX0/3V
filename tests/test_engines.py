# -*- coding: utf-8 -*-
"""اختبار أوفلاين لمحرك الاستخراج (من غير إنترنت): صفحات تجريبية بتحاكي ثيم ووردبريس (توب سينما).
التشغيل:  python -m unittest discover -s tests -v"""
import os, sys, gzip, unittest, urllib.error, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = "https://topcinemaa.vip"
CALLS = []
SEARCH = ('<html><body><div class="Small--Box"><a href="%s/film-dune-2021/" title="مشاهدة فيلم Dune 2021 مترجم"><img data-src="%s/p/dune.jpg"><h3>Dune</h3></a></div>'
          '<div class="Small--Box"><a href="%s/series-the-boys/" title="مسلسل The Boys"><img src="%s/p/boys.jpg"><h3>The Boys</h3></a></div></body></html>') % ((BASE,) * 4)
WATCH = ('<html><head><link rel="shortlink" href="%s/?p=777"><link href="%s/wp-content/themes/Topcima/style.css"></head><body class="postid-777">'
         '<div class="player"><iframe src="https://luluvdo.com/e/aaa111"></iframe></div><ul class="servers"><li data-id="777" data-server="0">a</li><li data-id="777" data-server="1">b</li><li data-id="777" data-server="2">c</li></ul></body></html>') % (BASE, BASE)
AJAX = {"0": '<iframe src="https://luluvdo.com/e/aaa111"></iframe>', "1": '<iframe src="https://streamwish.to/e/bbb222"></iframe>', "2": '<iframe src="https://vidtube.pro/embed-ccc333.html"></iframe>'}


class Resp:
    def __init__(self, body, url, gz=False):
        self._b = gzip.compress(body.encode()) if gz else body.encode()
        self._u = url
        h = {"Content-Encoding": "gzip"} if gz else {}
        self.headers = type("H", (), {"get": lambda s, k, d=None: h.get(k, d)})()

    def read(self, n=None): return self._b if n is None else self._b[:n]
    def geturl(self): return self._u
    def __enter__(self): return self
    def __exit__(self, *a): return False


def fake_urlopen(req, timeout=None, **kw):
    url = req.full_url if hasattr(req, "full_url") else req
    data = getattr(req, "data", None)
    CALLS.append(("POST" if data else "GET", url))
    if "Ajaxat/Single/Server.php" in url:
        return Resp(AJAX[urllib.parse.parse_qs(data.decode())["i"][0]], url)
    if urllib.parse.urlparse(url).query.startswith("s="):
        return Resp(SEARCH, url, gz="gzip" in (req.get_header("Accept-encoding") or ""))
    if "/film-dune" in url:
        return Resp(WATCH, url)
    raise urllib.error.HTTPError(url, 404, "nf", {}, None)


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import scraper as S, engines as E, net
        cls._orig = net.safe_open
        net.safe_open = fake_urlopen                 # الطبقة الآمنة (net.safe_open) هي اللي بتتبدّل، مش urlopen
        cls.S, cls.E, cls.net = S, E, net
        S.set_config({"engine": "topcinema", "base": BASE, "ua": "", "workers": "4"})

    @classmethod
    def tearDownClass(cls):
        cls.net.safe_open = cls._orig

    def setUp(self):
        self.net.cache_clear()
        CALLS.clear()

    def test_search_reads_gzip_cards(self):
        r = self.E.search("dune")
        self.assertEqual([x["title"] for x in r][:1], ["Dune"])
        self.assertTrue(r[0]["ext_id"].startswith(BASE))

    def test_all_servers_collected(self):
        s = self.E.resolve_servers(BASE + "/film-dune-2021/")
        urls = list(s)
        self.assertEqual(len(urls), 3, urls)                     # مشكلة "سيرفر واحد بس" اتصلحت قبل كده — الاختبار ده بيحميها
        self.assertTrue(any("streamwish" in u for u in urls) and any("vidtube" in u for u in urls))

    def test_page_is_cached_between_runs(self):
        self.E.resolve_servers(BASE + "/film-dune-2021/")
        gets = len([c for c in CALLS if c[0] == "GET"])
        self.E.resolve_servers(BASE + "/film-dune-2021/")
        self.assertEqual(len([c for c in CALLS if c[0] == "GET"]), gets)   # الصفحة اتكاشت: مفيش GET جديد

    def test_ttl_dict_expires(self):
        import time
        from ttlcache import TTLDict
        d = TTLDict(ttl=0.05)
        d["x"] = 1
        self.assertIn("x", d)
        time.sleep(0.08)
        self.assertNotIn("x", d)


if __name__ == "__main__":
    unittest.main()
