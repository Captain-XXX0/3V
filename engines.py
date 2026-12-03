# -*- coding: utf-8 -*-
"""
engines.py - محاكيات الاستخراج للمواقع اللي مبنية على ووردبريس (توب سينما).
الاختيار بيتم من الإعدادات (src_engine) أو تلقائي حسب دومين الرابط.

كل محاكي بيطلّع نفس الشكل اللي الواجهة متعودة عليه:
  search(q, flt)            -> [result]
  result_from_url(url)      -> result
  prepare(result, fast)     -> ("series", info) | ("work", work)
  resolve_servers(url)      -> [urls]   (بتتنادى من scraper._resolve_episode_rows لكل حلقة)
"""
import re, base64, atexit, threading, urllib.parse, urllib.request, urllib.error, html as _html
from concurrent.futures import ThreadPoolExecutor
from ttlcache import TTLDict
import net

import scraper as S

# ------------------------------------------------------------------ تعريف المحاكيات
_ANIME_SERIES = ["/anime/", "/animes/", "/series/", "/titles/", "/cartoon/", "/cartoons/"]
_SEARCH_PATTERNS = ["/?s={q}", "/search/{q}", "/search?q={q}", "/?search={q}", "/search.php?q={q}", "/search?keyword={q}"]


def _wp(label, base, **kw):
    e = {"label": label, "base": base, "watch": kw.pop("watch", "watch/"), "post_view": False,
         "series": kw.pop("series", ["/series/"]), "season": [], "episode": [], "search": list(_SEARCH_PATTERNS)}
    e.update(kw)
    return e


# محركات الاستخراج. كل موقع ليه بروفايل: مسار صفحة المشاهدة، مسارات المسلسل/الحلقة، ومسارات البحث.
# ملاحظة: المسارات دي افتراضات من شكل المواقع المعتاد — لو موقع مسار مختلف عدّل البروفايل هنا بس.
ENGINES = {
    # ---- أفلام ومسلسلات
    "topcinema": _wp("توب سينما", "https://topcinemaa.vip"),
    "cimalight": _wp("سيما لايت", "https://e.cimalight.co", watch="", series=["/series/", "/مسلسل"]),
    "mycima":    _wp("ماي سيما", "https://vid.mycima.cc", watch="", series=["/series/", "/seriestv/"],
                     search=["/search/{q}", "/?s={q}", "/search.php?q={q}"], browse_paths=["/movies.php"]),
    "wecima":    _wp("وي سيما", "https://wecima.cx", watch="", series=["/series/", "/seriestv/"],
                     search=["/search/{q}", "/?s={q}"]),
    "qfilm":     _wp("كيو فيلم", "https://a.qfilm.tv", watch="", series=["/series/", "/مسلسل"]),
    "cimanow":   _wp("سيما ناو", "https://cimanow.cc", watch="watching/", series=["/selary/", "/series/", "/مسلسل"],
                     unskip=["/episodes/"]),
    "moviz":     _wp("موفيز لاند", "https://www.moviz.land", watch="", series=["/series/", "/ar/series/", "/مسلسل"],
                     search=["/ar/search?q={q}", "/ar/?s={q}", "/?s={q}"], browse_paths=["/ar/"]),
    # ---- أنمي وكرتون
    "cartoon4l": _wp("كرتون 4L", "https://4l.ieqvkik.shop", watch="", series=_ANIME_SERIES, anime=True),
    "witanime":  _wp("ويت أنمي", "https://witanime.site", watch="", series=_ANIME_SERIES, anime=True,
                     search=["/?search_param=animes&s={q}", "/?s={q}"], unskip=["/episode/", "/episodes/"]),
    "animerco":  _wp("أنمي إيركو", "https://eva.animerco.org", watch="", series=["/animes/", "/series/", "/anime/"], anime=True,
                     unskip=["/episodes/", "/seasons/"], season=["/seasons/"], episode=["/episodes/"]),
    "anime3rb":  _wp("أنمي عرب", "https://anime3rb.com", watch="", series=["/titles/", "/anime/"], anime=True,
                     search=["/search?q={q}", "/?s={q}"], unskip=["/episode/", "/episodes/"], episode=["/episode/"]),
    "animephoenix": _wp("أنمي فينيكس", "https://anime-phoenix.com", watch="", series=_ANIME_SERIES, anime=True,
                        unskip=["/episode/", "/episodes/"]),
}

# أول تطابق بيكسب (من الأخص للأعم)
HOST_HINTS = (("topcinema", "topcinema"), ("cimalight", "cimalight"), ("mycima", "mycima"), ("wecima", "wecima"),
              ("qfilm", "qfilm"), ("cimanow", "cimanow"), ("moviz", "moviz"), ("ieqvkik", "cartoon4l"),
              ("witanime", "witanime"), ("animerco", "animerco"), ("anime3rb", "anime3rb"),
              ("anime-phoenix", "animephoenix"))
DEFAULT_ENGINE = "topcinema"


def detect_engine(base):
    h = (base or "").lower()
    for needle, name in HOST_HINTS:
        if needle in h:
            return name
    return DEFAULT_ENGINE   # موقع غير معروف: المحرك العام (ووردبريس)


def _eng():
    return ENGINES.get(S.ENGINE) or ENGINES[DEFAULT_ENGINE]


def _adopt_host(url):
    """لو الرابط من دومين تاني (مرآة) نشتغل عليه بدل المحفوظ في الإعدادات."""
    try:
        p = urllib.parse.urlparse(url)
        if p.scheme in ("http", "https") and p.netloc and not S._same_site(url):
            S.SITE = "%s://%s" % (p.scheme, p.netloc)
    except Exception:
        pass


# ------------------------------------------------------------------ جلب الصفحات (HTTP ثم متصفح لو الموقع حاجب)
_CHALLENGE = ("just a moment", "cf-chl", "challenge-platform", "attention required", "enable javascript and cookies")
_FORCE_BROWSER = TTLDict(1800)      # دومينات الموقع فيها حماية: بنكمّل فيها بالمتصفح (30 دقيقة وبعدين نجرّب HTTP تاني)


class _Blocked(Exception):
    pass


def _blocked(page_html):
    h = (page_html or "")[:8000].lower()
    return len(page_html or "") < 90000 and any(x in h for x in _CHALLENGE)


_EX = None
_PW = {}


def _bx(fn, *a, **k):
    """كل شغل المتصفح بيتنفذ في ثريد واحد (Playwright sync مش بيحب تعدد الثريدات)."""
    global _EX
    if _EX is None:
        _EX = ThreadPoolExecutor(max_workers=1)
    return _EX.submit(fn, *a, **k).result()


def _ctx():
    if _PW.get("ctx"):
        return _PW["ctx"]
    from playwright.sync_api import sync_playwright
    _PW["pw"] = sync_playwright().start()
    _PW["br"] = S._launch_chromium(_PW["pw"])
    _PW["ctx"] = _PW["br"].new_context(user_agent=S.UA, locale="ar-EG", viewport={"width": 1366, "height": 850}, timezone_id="Africa/Cairo")
    _PW["ctx"].route("**/*", net.playwright_guard)
    try:      # إخفاء علامات الأتمتة اللي كلاودفلير بتعتمد عليها (بتخلّي المرور متقطع)
        _PW["ctx"].add_init_script("Object.defineProperty(navigator,'webdriver',{get:()=>undefined});"
                                   "Object.defineProperty(navigator,'languages',{get:()=>['ar-EG','ar','en-US','en']});"
                                   "Object.defineProperty(navigator,'plugins',{get:()=>[1,2,3,4,5]});"
                                   "window.chrome=window.chrome||{runtime:{}};")
    except Exception:
        pass
    return _PW["ctx"]


def _close_browser():
    def job():
        for k in ("ctx", "br"):
            try:
                _PW[k].close()
            except Exception:
                pass
        try:
            _PW["pw"].stop()
        except Exception:
            pass
        _PW.clear()
    if _PW:
        try:
            _bx(job)
        except Exception:
            pass


atexit.register(_close_browser)


def _b_html(url, wait_ms=800):
    def job():
        p = _ctx().new_page()
        try:
            p.goto(url, wait_until="domcontentloaded", timeout=35000)
            for _ in range(40):
                t = (p.title() or "").lower()
                if "just a moment" not in t and "attention required" not in t and "لحظة" not in t:
                    break
                p.wait_for_timeout(1000)
            try:                      # الأعمال اللي بتتحمّل بجافاسكربت: نستنى الشبكة تهدى + نسكرول عشان الـlazy-load
                p.wait_for_load_state("networkidle", timeout=8000)
            except Exception:
                pass
            try:
                p.mouse.wheel(0, 2500); p.wait_for_timeout(600); p.mouse.wheel(0, 2500)
            except Exception:
                pass
            p.wait_for_timeout(wait_ms)
            return p.content(), p.url
        finally:
            p.close()
    return _bx(job)


def _b_post(url, data, extra=None):
    def job():
        c = _ctx()
        p = c.new_page()
        try:
            _u = urllib.parse.urlparse(url)
            p.goto("%s://%s/" % (_u.scheme or "https", _u.netloc), wait_until="domcontentloaded", timeout=35000)   # عشان الكوكيز (من دومين الرابط نفسه)
            for _ in range(15):
                if "just a moment" not in (p.title() or "").lower():
                    break
                p.wait_for_timeout(1000)
        finally:
            p.close()
        r = c.request.post(url, form=data, headers={"Referer": url, **(extra or {})})
        return r.text(), url
    return _bx(job)


def fetch(url, timeout=15, data=None, extra=None):
    """بديل S._http_text: نفس الشكل (html, final_url). لو الموقع رجّع 403/كلاودفلير بيكمّل بالمتصفح."""
    host = urllib.parse.urlparse(url).netloc
    if host in _FORCE_BROWSER:
        return _b_post(url, data, extra) if data else _b_html(url)
    headers = {"User-Agent": S.UA, "Accept-Language": "ar,en;q=0.8", "Referer": S.SITE + "/"}
    body = None
    if data:
        body = urllib.parse.urlencode(data).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    if extra:
        headers.update(extra)
    try:
        if body is None:
            page, final = net.fetch_text(url, headers, timeout)
        else:
            page, final, _t = net.get(url, headers, timeout, data=body, ttl=0)
        if _blocked(page):
            raise _Blocked()
        return page, final
    except (urllib.error.HTTPError, _Blocked) as e:
        code = getattr(e, "code", 0)
        if isinstance(e, _Blocked) or code in (403, 429, 503):
            try:
                _FORCE_BROWSER.add(host)
                return _b_post(url, data, extra) if data else _b_html(url)
            except Exception as be:
                raise RuntimeError("الموقع حاجب الاتصال العادي (%s) والمتصفح مقدرش يفتحه: %s" % (code or "challenge", be))
        raise


# ------------------------------------------------------------------ تحليل الصفحات
_ZW = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\ufeff]")
_SKIP = ("/category/", "/genre/", "/actor/", "/release-year/", "/quality/", "/language/", "/nation/", "/recent",
         "/movies/", "/netflix", "/full-packs", "/top-rating", "/page/", "/wp-", "/tag/", "/author/", "/feed",
         "/list/", "/movies-collections", "/cdn-cgi/", "/contact", "/dmca", "/privacy", "/register", "/login",
         "/series-list", "/episodes/")
_Q = re.compile(r"\b(?:2160p|1080p|720p|480p|360p|4k|blu-?ray|web-?dl|web-?rip|webscr|hdcam|hdts|hdrip|dvdrip|brrip|hdtv)\b", re.I)


def _dec(u):
    return urllib.parse.unquote(u or "")


def _is_skip(path):
    p = _dec(path).lower()
    if p.strip("/") == "":
        return True
    keep = _eng().get("unskip") or ()          # مسارات بتتحسب حلقات/عناصر حقيقية في المواقع دي
    return any(x in p and not any(k in p for k in keep) for x in _SKIP)


_IMG_ATTRS = ("data-src", "data-lazy-src", "data-original", "data-lazy", "data-img", "data-srcset", "srcset", "src")


def _card_img(inner, base):
    """أول صورة حقيقية جوه الكارت (بيتخطى placeholders من نوع data: و lazy-load و gif الفاضي)."""
    for tag in re.findall(r"<img\b[^>]*>", inner or "", re.I):
        for at in _IMG_ATTRS:
            m = re.search(r'(?<![\w-])' + re.escape(at) + r'\s*=\s*["\']([^"\']+)["\']', tag, re.I)
            if not m:
                continue
            v = m.group(1).strip()
            if at.endswith("srcset"):
                v = v.split(",")[0].strip().split(" ")[0]
            if not v or v.startswith("data:") or re.search(r"(placeholder|blank|lazy|loading|spacer)[^/]*\.(gif|png|svg)", v, re.I):
                continue
            return S._abs(v, base)
    m = re.search(r"url\(\s*[\"\']?([^\"\')\s]+)", inner or "", re.I)      # background-image:url(...)
    if m and not m.group(1).startswith("data:"):
        return S._abs(m.group(1), base)
    return ""


def _cards(page, base):
    """كل لينكات المحتوى في الصفحة: [(title, url, img)]."""
    out, seen = [], set()
    for m in re.finditer(r"<a\b([^>]*?)>(.*?)</a>", page or "", re.I | re.S):
        attrs, inner = m.group(1), m.group(2)
        hm = re.search(r'href\s*=\s*["\']([^"\']+)["\']', attrs, re.I)
        if not hm:
            continue
        u = S._abs(hm.group(1), base).split("#")[0]
        if not S._same_site(u) or _is_skip(urllib.parse.urlparse(u).path):
            continue
        tm = re.search(r'title\s*=\s*["\']([^"\']+)["\']', attrs, re.I)
        title = S.strip_html(_html.unescape(tm.group(1))) if tm else ""
        if not title:
            hh = re.search(r"<h[1-5][^>]*>(.*?)</h[1-5]>", inner, re.I | re.S)
            title = S.strip_html(_html.unescape(hh.group(1))) if hh else ""
        if not title:
            im = re.search(r'<img[^>]+alt\s*=\s*["\']([^"\']+)', inner, re.I)
            title = S.strip_html(_html.unescape(im.group(1))) if im else S.strip_html(_html.unescape(inner))
        title = re.sub(r"\s+", " ", _Q.sub(" ", _ZW.sub("", title))).strip()
        if not title or len(title) > 220:
            continue
        img = _card_img(inner, base)
        key = u.rstrip("/")
        if key in seen:
            continue
        seen.add(key)
        out.append((title, u, img))
    return out


from html.parser import HTMLParser as _HP


class _Node:
    __slots__ = ("tag", "attrs", "parent", "kids", "text")

    def __init__(self, tag, attrs, parent):
        self.tag, self.attrs, self.parent, self.kids, self.text = tag, attrs, parent, [], []


class _Tree(_HP):
    _VOID = {"img", "br", "hr", "meta", "link", "input", "source", "area", "base", "col", "embed", "param", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = _Node("root", {}, None); self.cur = self.root; self.nodes = []

    def handle_starttag(self, tag, attrs):
        n = _Node(tag, {k: (v or "") for k, v in attrs}, self.cur); self.cur.kids.append(n); self.nodes.append(n)
        if tag not in self._VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        n = _Node(tag, {k: (v or "") for k, v in attrs}, self.cur); self.cur.kids.append(n); self.nodes.append(n)

    def handle_endtag(self, tag):
        c = self.cur
        while c is not self.root and c.tag != tag:
            c = c.parent
        if c is not self.root:
            self.cur = c.parent

    def handle_data(self, d):
        if d.strip():
            self.cur.text.append(d.strip())


def _subtree(n):
    st = [n]
    while st:
        x = st.pop()
        yield x
        st.extend(x.kids)


def _text_of(n):
    return re.sub(r"\s+", " ", " ".join(" ".join(x.text) for x in _subtree(n))).strip()


def _cards_generic(page, base):
    """مستخرج عام للكروت: بيبدأ من صور البوستر (img / background-image / data-*) ويطلع لأقرب حاوية فيها رابط عمل واحد.
    بيغطي المواقع اللي البوستر فيها مش جوه وسم <a> (وبيتجاهل روابط القوائم لأنها مفيهاش صور)."""
    try:
        t = _Tree(); t.feed(page or ""); t.close()
    except Exception:
        return []
    out, seen = [], set()

    def valid(a):
        u = S._abs(a.attrs.get("href", ""), base).split("#")[0]
        return u if (a.attrs.get("href") and S._same_site(u) and not _is_skip(urllib.parse.urlparse(u).path)) else ""
    for n in t.nodes:
        if n.tag in ("a", "script", "style", "link", "meta"):
            continue
        has_img = n.tag == "img" or any("url(" in v or (k.startswith("data-") and re.search(r"\.(?:jpe?g|png|webp|avif)", v, re.I)) for k, v in n.attrs.items())
        if not has_img:
            continue
        tag = "<%s %s>" % (n.tag, " ".join('%s="%s"' % (k, v.replace('"', "&quot;")) for k, v in n.attrs.items()))
        img = _card_img(tag, base)
        if not img:
            continue
        link, anc, up = "", n, 0
        while anc is not None and up <= 5:
            if anc.tag == "a" and valid(anc):
                link = valid(anc); break
            if up > 0:
                hrefs = {valid(a) for a in _subtree(anc) if a.tag == "a"} - {""}
                if len(hrefs) == 1:
                    link = next(iter(hrefs)); break
                if len(hrefs) > 1:
                    break
            anc, up = anc.parent, up + 1
        if not link or link.rstrip("/") in seen:
            continue
        box = anc if anc is not None else n
        a_ = next((a for a in _subtree(box) if a.tag == "a" and valid(a) == link), None)
        title = (a_.attrs.get("title") if a_ is not None else "") or n.attrs.get("alt", "")
        if not title:
            hh = next((x for x in _subtree(box) if x.tag in ("h1", "h2", "h3", "h4", "h5")), None)
            title = _text_of(hh) if hh is not None else (_text_of(a_) if a_ is not None else "")
        title = re.sub(r"\s+", " ", _Q.sub(" ", _ZW.sub("", S.strip_html(_html.unescape(title or ""))))).strip()
        if not title or len(title) > 220:
            continue
        seen.add(link.rstrip("/"))
        out.append((title, link, img))
    return out


def _cards_best(page, base):
    """كروت <a> العادية + المستخرج العام (نفس الرابط مرة واحدة، والنسخة اللي معاها بوستر تكسب)."""
    a, g = _cards(page, base), _cards_generic(page, base)
    byu = {u.rstrip("/"): (t, u, i) for t, u, i in a}
    for t, u, i in g:
        k = u.rstrip("/")
        if k not in byu or (i and not byu[k][2]):
            byu[k] = (t, u, i) if k not in byu else (byu[k][0], byu[k][1], i)
    return list(byu.values())


def _classify(e, title, url):
    """series | season | episode | movie | None"""
    p = _dec(urllib.parse.urlparse(url).path).lower()
    t = S.norm(title)
    if any(x in p for x in e["season"]):
        return "season"
    if any(x in p for x in e["episode"]):
        return "episode"
    if any(x in p for x in e["series"]):
        return "season" if re.search(r"الموسم|الجزء|season", p) else "series"
    if S._episode_no(title) is not None or re.search(r"الحلقة|حلقة|episode", t + " " + S.norm(p)):
        return "episode"
    if re.match(r"^(?:مشاهدة\s+)?(?:فيلم|film)\b", t) or "فيلم" in p:
        return "movie"
    if re.match(r"^(?:مشاهدة\s+)?(?:مسلسل|انمي|كرتون|برنامج)\b", t):
        return "series"
    return None


def _mk(e, title, url, kind, img=""):
    typ = "movie" if kind == "movie" else "series"
    t = S.norm(title)
    cat = "فيلم" if typ == "movie" else ("أنمي" if t.startswith("انمي") else "مسلسل")
    clean = S._series_base_title(title) if kind in ("episode", "season") else S.clean_title(title, typ)
    return {"source": S.ENGINE, "ext_id": url, "type": typ, "title": clean or title, "year": S._year(title),
            "overview": "", "poster": img, "category": cat, "_kind": kind}


def result_from_url(url):
    e = _eng()
    url = (url or "").strip()
    _adopt_host(url)
    page, _final = fetch(url, timeout=20)
    h = re.search(r"<h1[^>]*>(.*?)</h1>", page or "", re.I | re.S)
    title = S.strip_html(_html.unescape(h.group(1))) if h else (S._title_from_page(url) or url)
    kind = _classify(e, title, url) or "movie"
    im = re.search(r'property=["\']og:image["\'][^>]*content=["\']([^"\']+)', page or "", re.I)
    return _mk(e, title, url, kind, im.group(1) if im else "")


# ------------------------------------------------------------------ البحث
def _browser_search(q):
    base = S.SITE

    def job():
        p = _ctx().new_page()
        try:
            p.goto(base + _eng().get("search", _SEARCH_PATTERNS)[0].replace("{q}", urllib.parse.quote(q)), wait_until="domcontentloaded", timeout=35000)
            for _ in range(15):
                if "just a moment" not in (p.title() or "").lower():
                    break
                p.wait_for_timeout(1000)
            p.wait_for_timeout(1500)
            got = _cards(p.content(), p.url)
            if got:
                return got
            p.goto(base + "/", wait_until="domcontentloaded", timeout=35000)
            p.wait_for_timeout(800)
            box = p.locator('input[name="s"], input[type="search"], input[placeholder*="بحث"], input[name="q"]').first
            box.fill(q)
            box.press("Enter")
            p.wait_for_timeout(2500)
            return _cards(p.content(), p.url)
        finally:
            p.close()
    return _bx(job)


def _series_from_episode(e, url):
    """من صفحة حلقة -> لينك صفحة المسلسل (أو الموسم لو ملقيناش)."""
    try:
        page, final = S._http_text(url, timeout=20)
    except Exception:
        return ""
    best_series, best_season = "", ""
    for title, u, _img in _cards(page, final or url):
        if u.rstrip("/") == url.rstrip("/"):
            continue
        k = _classify(e, title, u)
        if k == "series" and not best_series:
            best_series = u
        elif k == "season" and not best_season:
            best_season = u
    return best_series or best_season


def search(q, flt="الكل", max_results=20):
    e = _eng()
    base = S.SITE
    cards, last_err = [], None
    qq = urllib.parse.quote(q)
    for u in [base + pat.replace("{q}", qq) for pat in e.get("search", _SEARCH_PATTERNS)]:
        try:
            page, final = fetch(u, timeout=20)
        except Exception as ex:
            last_err = ex
            continue
        cards = [c for c in _cards(page, final or u) if _classify(e, c[0], c[1]) and S.score(q, c[0]) >= 30]
        if cards:
            break
    if not cards:
        try:
            cards = [c for c in _browser_search(q) if _classify(e, c[0], c[1]) and S.score(q, c[0]) >= 30]
        except Exception as ex:
            last_err = last_err or ex
    if not cards:
        if last_err:
            raise RuntimeError("البحث في %s فشل: %s" % (e.get("label", S.ENGINE), last_err))
        return []
    return _to_results(e, q, cards, flt, max_results)


def _to_results(e, q, cards, flt, max_results):
    prio = {"series": 0, "movie": 0, "season": 1, "episode": 2}
    groups, order = {}, []
    for title, u, img in cards:
        kind = _classify(e, title, u)
        if kind == "movie":
            key = ("m", u.rstrip("/"))
            base_title = title
        else:
            base_title = S._series_base_title(title) or title
            key = ("s", S._normalized_title_key(base_title))
        cur = groups.get(key)
        if cur is None:
            groups[key] = (title, u, img, kind)
            order.append(key)
        elif prio[kind] < prio[cur[3]]:
            groups[key] = (title, u, img or cur[2], kind)
    out = []
    for key in order[:max_results]:
        title, u, img, kind = groups[key]
        r = _mk(e, title, u, kind, img)
        if S.match_filter(r, flt):
            out.append(r)
    out.sort(key=lambda r: -S.score(q, r["title"]))
    return out


# ------------------------------------------------------------------ السيرفرات
_JUNK = ("facebook.com", "twitter.com", "t.me/", "instagram.com", "google.com", "gstatic.com", "w3.org", "schema.org",
         "wp.com", "gravatar.com", "histats", "cloudflare", "jquery", "bootstrapcdn", "fontawesome", ".css", ".js", ".png",
         ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", "yoast", "wordpress.org", "youtube.com/watch", "youtu.be")


def _accept(u):
    """لينك مشغّل خارجي حقيقي بس (نفس فلتر الاكتشاف التلقائي): مفيش دومين لوحده ولا خطوط/CSS/إعلانات."""
    import autoprobe
    return autoprobe._is_external_player(u, urllib.parse.urlparse(S.SITE).netloc.lower())


def _maybe_b64(v):
    v = (v or "").strip()
    if v.startswith("http") or v.startswith("//"):
        return v
    if re.fullmatch(r"[A-Za-z0-9+/=]{16,}", v):
        try:
            d = base64.b64decode(v + "=" * (-len(v) % 4)).decode("utf-8", "ignore")
            if d.startswith("http") or d.startswith("//"):
                return d
        except Exception:
            pass
    return v


_YT = ("youtube.com/embed", "youtube-nocookie.com", "youtu.be")


def _merge(*lists):
    out = []
    for l in lists:
        for u in l or []:
            if u not in out:
                out.append(u)
    return out


def _server_urls(page, page_url, skip_yt=False):
    """سيرفرات الصفحة: src بتاع iframe المشغّل (منطقة المشغّل أولاً) + لينكات أزرار السيرفرات بس.
    مبنمسحش الصفحة كلها (ده كان بيجيب روابط غلط)."""
    import autoprobe as A
    bh = urllib.parse.urlparse(page_url).netloc.lower()
    out = list(A.extract_players(page, page_url, strict=True))
    for _label, vals, _idx in A._button_targets(page, page_url):
        for _k, v in vals.items():
            for u in A._urls_from_value(v, page_url):
                if A._is_external_player(u, bh):
                    out.append(u)
    res = []
    for u in out:
        if skip_yt and any(y in u.lower() for y in _YT):
            continue
        if u not in res:
            res.append(u)
    return res


def _ajax_servers(page, page_url):
    """توب سينما: صفحة المشاهدة بتحمّل أول سيرفر بس في الـiframe، وباقي السيرفرات (data-id + data-server)
    بتتجاب بطلب أجاكس لكل سيرفر. بنطلبهم كلهم ونجمعهم."""
    page = page or ""
    pairs = re.findall(r'data-id\s*=\s*["\'](\d+)["\'][^>]*?data-server\s*=\s*["\'](\d+)["\']', page, re.I)
    pairs += [(a, b) for b, a in re.findall(r'data-server\s*=\s*["\'](\d+)["\'][^>]*?data-id\s*=\s*["\'](\d+)["\']', page, re.I)]
    if not pairs:                                   # الأزرار من غير data-id: ناخد رقم المنشور من الشورت لينك / كلاس البودي
        idx = re.findall(r'data-server\s*=\s*["\'](\d+)["\']', page, re.I)
        pm = (re.search(r'rel=["\']shortlink["\'][^>]*?[?&]p=(\d+)', page, re.I)
              or re.search(r'[?&]p=(\d+)["\'][^>]*rel=["\']shortlink', page, re.I)
              or re.search(r'postid-(\d+)', page))
        if idx and pm:
            pairs = [(pm.group(1), i) for i in idx]
    if not pairs:
        return []
    theme = re.search(r"/wp-content/themes/([^/\"']+)/", page)
    if not theme:
        return []
    ep = "%s/wp-content/themes/%s/Ajaxat/Single/Server.php" % (S.SITE, theme.group(1))
    hdr = {"X-Requested-With": "XMLHttpRequest", "Referer": page_url}

    def one(pair):
        pid, i = pair
        try:
            resp, _ = fetch(ep, timeout=12, data={"id": pid, "i": i}, extra=hdr)
        except Exception:
            return []
        got = _server_urls(resp, page_url)
        if not got:                                  # الرد أحياناً لينك مباشر مش iframe
            raw = re.findall(r"https?:(?:\\?/){2}[^\"'<>\s\\]+", resp or "")
            got = _merge([u for u in (x.replace("\\/", "/") for x in raw) if _accept(u)])
        return got

    out = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        for got in ex.map(one, list(dict.fromkeys(pairs))[:25]):
            out = _merge(out, got)
    return out


def _browser_servers(page_url):
    """المتصفح: بيدوس على كل زر سيرفر (ul#watch li ...) ويقرا src بتاع iframe المشغّل بعد كل ضغطة (autoprobe)."""
    import autoprobe
    return autoprobe._r_browser(page_url, {"player_url": page_url})


def resolve_servers(url, ctx=None, use_browser=False):
    e = _eng()
    _adopt_host(url)
    root = re.sub(r"/watch/?$", "/", url) if e.get("watch") else url
    base = root if root.endswith("/") else root + "/"
    watch = base + e["watch"] if e.get("watch") else ""
    pages = [watch, root] if watch else [root]       # صفحة المشاهدة الأول (صفحة التفاصيل فيها التريلر بس)
    urls = []
    for pg in pages:
        is_detail = bool(watch) and pg == root
        attempts = [{"View": "1"}, None] if e.get("post_view") else [None]
        for data in attempts:
            try:
                page, final = fetch(pg, timeout=18, data=data)
            except Exception:
                continue
            urls = _merge(urls, _server_urls(page, final or pg, skip_yt=is_detail), _ajax_servers(page, final or pg))
            if urls:
                break
        if urls:
            break
    if use_browser and len(urls) < 2:                # أجاكس مجابش كل السيرفرات: نضغط عليهم بالمتصفح ونكمّل
        try:
            urls = _merge(urls, _browser_servers(pages[0]))
        except Exception:
            pass
    if len(urls) < 2:                                # لسه ناقص: الاكتشاف التلقائي لطريقة الموقع (autoprobe)
        try:
            import autoprobe
            urls = _merge(urls, autoprobe.resolve(url, use_browser=use_browser))
        except Exception:
            pass
    return urls


# ------------------------------------------------------------------ المواسم والحلقات
def _root_norm(title):
    return S.norm(S._series_base_title(title))


def _h1(page):
    h = re.search(r"<h1[^>]*>(.*?)</h1>", page or "", re.I | re.S)
    return S.strip_html(_html.unescape(h.group(1))) if h else ""


def _season_no(title, url):
    n = S._season_no_from_title(title)
    if n:
        return n
    return S._arabic_number(S.norm(_dec(urllib.parse.urlparse(url).path)))


def _season_links(e, page, url, root):
    out = {}
    for title, u, _img in _cards(page, url):
        if _classify(e, title, u) != "season":
            continue
        if root and root not in S.norm(title) and root not in S.norm(_dec(u)):
            continue
        n = _season_no(title, u)
        if n and n not in out:
            out[n] = (u, title)
    return out


def _episodes_in(e, page, url, root):
    rows, seen = [], set()
    cands = [(t, u) for t, u, _i in _cards(page, url) if _classify(e, t, u) == "episode"]
    if root:
        mine = [(t, u) for t, u in cands if root in S.norm(t) or root in S.norm(_dec(u))]
        cands = mine or cands
    for t, u in cands:
        if u.rstrip("/") in seen:
            continue
        seen.add(u.rstrip("/"))
        n = S._episode_no(t) or S._episode_no(S.norm(_dec(urllib.parse.urlparse(u).path)).replace("-", " "))
        if n and S._episode_no(t) is None:
            t = "%s الحلقة %d" % (t, n)
        rows.append((n or 0, t, u))
    return rows


def _root_series_url(url):
    """من لينك موسم -> لينك المسلسل الرئيسي (بنشيل كلمة الموسم من السلاج). بنجرّبه بس ومش مضمون."""
    p = urllib.parse.urlparse(url)
    path = _dec(p.path)
    new = re.sub(r"-(?:الموسم|الجزء|season)-[^-/]+(?=-|/|$)", "", path, count=1, flags=re.I)
    if new == path:
        return ""
    return urllib.parse.urlunparse(p._replace(path=urllib.parse.quote(new)))


def analyze_series(r, progress=None, cancelled=None):
    e = _eng()
    url = r.get("ext_id", "")
    _adopt_host(url)
    kind = r.get("_kind") or _classify(e, r.get("title", ""), url) or "series"
    if kind == "episode":
        S._say(progress, "بدوّر على صفحة المسلسل الكاملة (كل المواسم)...")
        sp = _series_from_episode(e, url)
        if sp:
            r["ext_id"], url = sp, sp
            kind = _classify(e, "", sp) or "series"
        else:
            S._say(progress, "⚠ ملقيتش صفحة المسلسل الكاملة؛ هستخرج الحلقة دي بس.")
            return None
    S._check(cancelled)
    page, final = S._http_text(url, timeout=25)
    url = final or url
    root = _root_norm(_h1(page) or r.get("title", ""))
    seasons = _season_links(e, page, url, root)
    if kind == "season":
        me = _season_no(_h1(page), url) or 1
        if len(seasons) <= 1:                       # جرّب صفحة المسلسل الأم عشان باقي المواسم
            ru = _root_series_url(url)
            if ru:
                try:
                    rp, rf = S._http_text(ru, timeout=20)
                    more = _season_links(e, rp, rf or ru, root)
                    if more:
                        seasons.update({k: v for k, v in more.items() if k not in seasons})
                        r["ext_id"] = rf or ru
                except Exception:
                    pass
        seasons.setdefault(me, (url, _h1(page)))
    S._say(progress, "لقيت %d موسم - جاري جمع الحلقات..." % max(1, len(seasons)))

    def episodes_of(item):
        n, (su, _t) = item
        try:
            pg = page if su.rstrip("/") == url.rstrip("/") else S._http_text(su, timeout=25)[0]
            return n, _episodes_in(e, pg, su, root)
        except Exception:
            return n, []

    rows = []
    if seasons:
        with ThreadPoolExecutor(max_workers=min(6, len(seasons))) as ex:
            for n, eps in ex.map(episodes_of, sorted(seasons.items())):
                rows += [(n, no, t, u, []) for no, t, u in eps]
    else:                                           # مفيش قايمة مواسم: الصفحة نفسها موسم واحد
        n = _season_no(_h1(page), url) or 1
        rows = [(n, no, t, u, []) for no, t, u in _episodes_in(e, page, url, root)]
    S._check(cancelled)
    if not rows:
        return None
    S._say(progress, "جاري تجهيز بيانات العمل والبوستر...")
    meta, poster, src = S._meta_and_poster({**r, "title": r.get("title", "")})
    return {"result": r, "meta": meta, "poster": poster, "poster_source": src, "seasons": S._group_episodes(rows)}


def scrape_work(r, fast=True, progress=None, cancelled=None):
    """فيلم أو حلقة منفردة: بيانات + سيرفرات."""
    r = dict(r)
    S._say(progress, "قراءة بيانات العمل والبوستر...")
    meta, poster, src = S._meta_and_poster(r)
    S._check(cancelled)
    S._say(progress, "جاري استخراج السيرفرات...")
    urls = resolve_servers(r["ext_id"], use_browser=not fast)
    if fast and len(urls) < 2:                      # صفحة واحدة بس، فنكمّل السيرفرات الناقصة بالمتصفح
        urls = _merge(urls, resolve_servers(r["ext_id"], use_browser=True))
    ep = S.new_episode(1, meta.get("title") or r.get("title", ""), r["ext_id"], S._servers_list(urls))
    return S._build_work(r, meta, poster, src, [{"number": 1, "episodes": [ep]}])


def prepare(r, fast=True, progress=None, cancelled=None):
    e = _eng()
    r = dict(r)
    _adopt_host(r.get("ext_id", ""))
    kind = r.get("_kind") or _classify(e, r.get("title", ""), r.get("ext_id", "")) or ("movie" if r.get("type") == "movie" else "series")
    if kind == "movie":
        return "work", scrape_work(r, fast, progress, cancelled)
    info = analyze_series(r, progress, cancelled)
    if info:
        return "series", info
    return "work", scrape_work(r, fast, progress, cancelled)


# ------------------------------------------------------------------ بيانات العمل (ووردبريس: توب سينما / ايجي ديد)
# أول <h1> في الصفحة غالباً لوجو الموقع (Top Cinema) مش اسم العمل، فبنقرا الصفحة بشكل مخصص
# ونطلّع كل حقل في خانته: الاسم/الاسم الأصلي/السنة/التصنيفات/المدة/العمري/التقييم/الاستوديو/الوصف/الكاست/البوستر/البانر.
_SITE_WORDS = re.compile(r"top\s*cinema|توب\s*سينم\w*|egy\s*dead|ايجي\s*ديد|إيجي\s*ديد|topcinemaa?", re.I)
_PLACEHOLDER_IMG = re.compile(r"(?:no-?image|placeholder|default|avatar|blank|logo|lazy|loading|data:image|\.svg$|spinner|1x1)", re.I)

# label -> field (الترتيب مهم: الأخصّ الأول)
_LABELS = (
    ("classification", r"التصنيف\s*العمري|الفئة\s*العمرية|التقييم\s*العمري|عمري|mpaa|age\s*rating|\brated\b"),
    ("alt_title", r"الاسم\s*الأصلي|الاسم\s*الاصلي|العنوان\s*الأصلي|العنوان\s*الاصلي|الاسم\s*بالانجليزي\w*|original\s*title|اسم\s*اخر|اسم\s*آخر"),
    ("duration", r"مدة|توقيت|وقت\s*العرض|runtime|duration"),
    ("rating", r"imdb|تقييم|rating"),
    ("studio", r"استوديو|ستوديو|شركة\s*الإنتاج|شركة\s*الانتاج|شركة\s*منتجة|شبكة|القناة|قناة|network|studio"),
    ("cast", r"بطولة|بطوله|الممثلين|ممثلين|أبطال|ابطال|الأبطال|الابطال|طاقم|cast|starring|actors?"),
    ("language", r"لغة|لغه|language"),
    ("year", r"سنة\s*(?:ال)?(?:إنتاج|انتاج|الإنتاج|الانتاج|العرض)|السنة|تاريخ\s*(?:ال)?(?:إصدار|اصدار|عرض|صدور)|الإصدار|الاصدار|release"),
    ("genres", r"التصنيف|التصنيفات|النوع|الأنواع|الانواع|نوع\s*(?:ال)?(?:فيلم|مسلسل|عمل)|genres?"),
    ("story", r"قصة|قصه|القصة|القصه|الملخص|نبذة|الوصف|overview|plot|story"),
)


def _txt(fragment):
    return re.sub(r"\s+", " ", S.strip_html(_html.unescape(fragment or ""))).strip()


def _notat(t):
    return (t or "").replace("\u0640", "")


def _is_site_title(t):
    """اسم موقع بس (من غير اسم عمل)؟"""
    left = _SITE_WORDS.sub(" ", _notat(t))
    left = re.sub(r"[\s\-|–—:،,.]+", "", left)
    return len(left) < 2


def _strip_site(t):
    t = _SITE_WORDS.sub(" ", _notat(t))
    t = re.split(r"\s+[-|–—]\s+", t)[0] if re.search(r"\s+[-|–—]\s+", t) else t
    return S.clean_title(t)


def _attr(tag, name):
    m = re.search(r"""\b%s\s*=\s*(?:"([^"]*)"|'([^']*)')""" % re.escape(name), tag or "", re.I)
    return _html.unescape((m.group(1) if m and m.group(1) is not None else (m.group(2) if m else "")) or "").strip()


def _img_url(tag, base):
    for k in ("data-src", "data-lazy-src", "data-original", "data-img", "src"):
        v = _attr(tag, k)
        if v and not _PLACEHOLDER_IMG.search(v):
            return S._abs(v, base)
    ss = _attr(tag, "data-srcset") or _attr(tag, "srcset")
    if ss:
        first = S._split_srcset(ss)
        if first and not _PLACEHOLDER_IMG.search(first[0]):
            return S._abs(first[0], base)
    return ""


def _meta_tag(page, *props):
    for m in re.finditer(r"<meta\b[^>]*>", page or "", re.I | re.S):
        t = m.group(0)
        if (_attr(t, "property") or _attr(t, "name") or _attr(t, "itemprop")).lower() in props:
            c = _attr(t, "content")
            if c:
                return c
    return ""


def _split_names(text):
    out = []
    for x in re.split(r"\s*[,،|/؛;•·]\s*|\s+-\s+", text or ""):
        x = x.strip(" .:-")
        if x and len(x) <= 60 and x not in out:
            out.append(x)
    return out


def _info_pairs(page):
    """كل (label, value_text, [anchor texts]) من عناصر li / div / p اللي شكلها «الحقل : القيمة»."""
    pairs = []
    for m in re.finditer(r"<(li|div|p|tr)\b[^>]*>((?:(?!</\1>).)*)</\1>", page or "", re.I | re.S):
        inner = m.group(2)
        if len(inner) > 2500 or re.search(r"<(?:li|div|p|tr)\b", inner, re.I):
            continue                                    # عناصر الحاوية الكبيرة مش سطر بيانات
        sp = re.match(r"\s*<(?:span|strong|b|label|th|td|em|i)\b[^>]*>(.*?)</(?:span|strong|b|label|th|td|em|i)>(.*)$", inner, re.I | re.S)
        if sp:
            label, rest = _txt(sp.group(1)), sp.group(2)
        else:
            tt = _txt(inner)
            if ":" not in tt and "：" not in tt:
                continue
            label, _, rest = tt.partition(":") if ":" in tt else tt.partition("：")
        label = label.strip(" :：")
        if not label or len(label) > 40:
            continue
        links = [a for a in (_txt(x) for x in re.findall(r"<a\b[^>]*>(.*?)</a>", rest, re.I | re.S)) if a]
        pairs.append((label, _txt(rest).strip(" :：-"), links))
    return pairs


def _label_field(label):
    for field, rx in _LABELS:
        if re.search(rx, label, re.I):
            return field
    return ""


def _cast_from_page(page, base):
    """الكاست من روابط الممثلين (مع صورتهم لو موجودة)."""
    out, seen = [], set()
    for m in re.finditer(r"<a\b([^>]*)>(.*?)</a>", page or "", re.I | re.S):
        attrs, inner = m.group(1), m.group(2)
        href = _attr("<a " + attrs + ">", "href")
        if not re.search(r"/(?:actor|actors|cast|artist|person|star|stars|casts)/", urllib.parse.unquote(href), re.I):
            continue
        im = re.search(r"<img\b[^>]*>", inner, re.I | re.S)
        name = (_attr(im.group(0), "alt") if im else "") or _txt(inner) or _attr("<a " + attrs + ">", "title")
        name = re.sub(r"^(?:صورة|بوستر|poster)\s+", "", name).strip()
        if not name or len(name) > 60:
            continue
        img = _img_url(im.group(0), base) if im else ""
        if name in seen:
            if img:
                for c in out:
                    if c["name"] == name and not c["img"]:
                        c["img"] = img
            continue
        seen.add(name)
        out.append({"name": name, "role": "Main", "img": img})
    return out[:40]


def wp_metadata(page_url, fallback_title="", fallback_year=""):
    """بيانات العمل من صفحة توب سينما. بترجّع نفس مفاتيح S.extract_metadata + حقول المحرر الإضافية."""
    meta = {"title": S.clean_title(fallback_title), "year": str(fallback_year or ""), "release_date": str(fallback_year or ""),
            "actors": [], "overview": "", "rating": "", "language": "", "trailer": "", "backdrop": "", "poster": "",
            "alt_title": "", "studio": "", "genres": "", "classification": "", "duration": "", "cast": []}
    if not page_url:
        return meta
    try:
        page, final = S._http_text(page_url, timeout=20)
    except Exception:
        return meta
    page_url = final or page_url
    # ---- الاسم: أول h1 مش اسم الموقع، وإلا og:title/title، وإلا اسم نتيجة البحث
    title = ""
    for hm in re.finditer(r"<h1[^>]*>(.*?)</h1>", page, re.I | re.S):
        t = _txt(hm.group(1))
        if t and not _is_site_title(t):
            title = S.clean_title(t)
            break
    if not title:
        for cand in (_meta_tag(page, "og:title", "twitter:title"), _txt((re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S) or [None, ""])[1])):
            if cand and not _is_site_title(cand):
                title = _strip_site(cand)
                if title:
                    break
    if title and not _is_site_title(title):
        meta["title"] = title
    elif _is_site_title(meta["title"]):
        meta["title"] = ""
    # ---- الحقول اللي على شكل «الحقل : القيمة»
    story = ""
    for label, value, links in _info_pairs(page):
        f = _label_field(label)
        if not f or not (value or links):
            continue
        if f == "genres":
            names = links or _split_names(value)
            if names and not meta["genres"]:
                meta["genres"] = ",".join(names[:8])
        elif f == "cast":
            names = links or _split_names(value)
            for n in names:
                if n and n not in meta["actors"]:
                    meta["actors"].append(n)
        elif f == "story":
            if len(value) > len(story):
                story = value
        elif f == "year":
            ym = re.search(r"(?<!\d)(19\d{2}|20\d{2})(?!\d)", value)
            if ym and not meta.get("_year_set"):
                meta["year"], meta["_year_set"] = ym.group(1), True
        elif f == "rating":
            rm = re.search(r"\d+(?:[.,]\d+)?", value)
            if rm and not meta["rating"]:
                meta["rating"] = rm.group(0).replace(",", ".")
        elif not meta[f]:
            meta[f] = (links[0] if (f in ("duration", "classification", "language", "studio") and links and len(links) == 1) else value).strip()
    meta.pop("_year_set", None)
    # ---- السنة: من اسم العمل أو JSON-LD لو لسه مش لاقيها (مش من نص الصفحة كله — فيه سنة حقوق الموقع 2026)
    if not re.fullmatch(r"(?:19|20)\d{2}", meta["year"] or ""):
        meta["year"] = ""
    ym = re.search(r"(?<!\d)(19\d{2}|20\d{2})(?!\d)", _txt((re.search(r"<h1[^>]*>(.*?)</h1>", page, re.I | re.S) or [None, ""])[1]) + " " + fallback_title)
    for block in S._jsonld_blocks(page):
        for obj in S._flatten_jsonld(block):
            dp = obj.get("datePublished") or obj.get("dateCreated")
            if isinstance(dp, str) and dp[:4].isdigit() and not meta["year"] and obj.get("@type") in ("Movie", "TVSeries", "VideoObject"):
                meta["year"] = dp[:4]
            acts = obj.get("actor") or obj.get("actors")
            if isinstance(acts, dict):
                acts = [acts]
            if isinstance(acts, list):
                for a in acts:
                    n = a.get("name") if isinstance(a, dict) else str(a or "")
                    if n and n not in meta["actors"]:
                        meta["actors"].append(n)
            if not meta["overview"] and isinstance(obj.get("description"), str) and len(obj["description"]) > 40 and obj.get("@type") in ("Movie", "TVSeries"):
                meta["overview"] = obj["description"].strip()
            rv = obj.get("aggregateRating")
            if isinstance(rv, dict) and rv.get("ratingValue") and not meta["rating"]:
                meta["rating"] = str(rv["ratingValue"])
    if not meta["year"] and ym:
        meta["year"] = ym.group(1)
    if meta["year"]:
        meta["release_date"] = meta["year"]
    # ---- الوصف
    if not story:
        sm = re.search(r"<(?:div|section|p)[^>]*class=[\"'][^\"']*(?:story|StoryArea|synopsis|PostContent|plot|description)[^\"']*[\"'][^>]*>(.*?)</(?:div|section)>", page, re.I | re.S)
        if sm:
            story = _txt(sm.group(1))
    if not story:
        story = _txt(_meta_tag(page, "og:description", "description"))
    story = re.sub(r"^\s*(?:قصة|قصه|ملخص)\s*(?:ال)?(?:فيلم|مسلسل|عمل)?[^:]{0,80}[:：]\s*", "", story)
    if len(story) > 15 and not _SITE_WORDS.fullmatch(story.strip()):
        meta["overview"] = story
    # ---- الكاست (مع الصور) + الأبطال النصية
    cast = _cast_from_page(page, page_url)
    have = {c["name"] for c in cast}
    for n in meta["actors"]:
        if n not in have:
            cast.append({"name": n, "role": "Main", "img": ""})
            have.add(n)
    meta["cast"] = cast[:40]
    meta["actors"] = [c["name"] for c in meta["cast"]]
    # ---- البوستر والبانر (كل واحد لوحده)
    poster = ""
    for im in re.finditer(r"<(?:div|a|figure)[^>]*class=[\"'][^\"']*(?:poster|image|thumb|cover)[^\"']*[\"'][^>]*>\s*(?:<a[^>]*>\s*)?(<img\b[^>]*>)", page, re.I | re.S):
        u = _img_url(im.group(1), page_url)
        if u and not re.search(r"/(?:actor|cast)/", u):
            poster = u
            break
    og = _meta_tag(page, "og:image", "og:image:url", "twitter:image")
    if not poster and og:
        poster = S._abs(og, page_url)
    bg = ""
    for bm in re.finditer(r"(?:background(?:-image)?\s*:\s*url\(\s*[\"']?|data-bg(?:-image)?\s*=\s*[\"'])([^\"')]+)", page, re.I):
        u = S._abs(_html.unescape(bm.group(1)), page_url)
        if re.search(r"\.(?:jpe?g|png|webp)(?:\?|$)", u, re.I) and not _PLACEHOLDER_IMG.search(u) and u != poster:
            bg = u
            break
    if not bg and og:
        o = S._abs(og, page_url)
        if o != poster:
            bg = o
    meta["poster"], meta["backdrop"] = poster, bg
    # ---- تريلر
    for u in S._extract_urls_from_text(page):
        if re.search(r"(youtube\.com/watch|youtu\.be/|youtube\.com/embed/|vimeo\.com/)", u, re.I):
            meta["trailer"] = u
            break
    return meta


# ------------------------------------------------------------------ تصفح الأقسام (Browse)
# (الهب، النوع، المسار). المسارات الافتراضية لأقسام ووردبريس الشائعة — لو قسم مسارُه اتغيّر في موقعك
# الصق رابطه في خانة «رابط قسم» في واجهة التصفح، أو عدّل القايمة دي.
_WP_BROWSE = [
    ("arabic", "movie", "/category/افلام-عربي/"), ("eng", "movie", "/category/افلام-اجنبي/"),
    ("anime", "movie", "/category/افلام-انمي/"), ("cartoon", "movie", "/category/افلام-كرتون/"),
    ("arabic", "series", "/category/مسلسلات-عربي/"), ("eng", "series", "/category/مسلسلات-اجنبي/"),
    ("anime", "series", "/category/مسلسلات-انمي/"), ("cartoon", "series", "/category/مسلسلات-كرتون/"),
]
for _k, _e in ENGINES.items():
    if _e.get("anime"):          # مواقع الأنمي/الكرتون: قوائم الأنمي الرئيسية بدل تصنيفات الأفلام
        _e.setdefault("browse", [("anime", "series", "/anime/"), ("anime", "series", "/animes/"), ("anime", "series", "/series/"),
                                 ("anime", "series", "/")])
    elif _e.get("browse_paths"):
        _e.setdefault("browse", [("eng", "movie", pth) for pth in _e["browse_paths"]])
    else:
        _e.setdefault("browse", _WP_BROWSE)


def _wp_page(url, n):
    if n <= 1:
        return url
    if "?" in url:
        return url + "&paged=%d" % n
    return url.rstrip("/") + "/page/%d/" % n


# عناوين/مسارات القوائم والتنقل (مش أعمال): لو الرابط مش متصنّف كعمل وملوش بوستر بنرميه
_NAV_WORDS = re.compile(
    r"^(?:الرئيسية|الصفحة الرئيسية|الصفحه الرئيسيه|home|categories|category|الاكثر|الأكثر|الاكتر|الجديد|الجديده|الجديدة|"
    r"احدث|أحدث|اخر|آخر|جديد|قائمة|القائمة|الاقسام|الأقسام|اقسام|أقسام|تصنيفات|التصنيفات|المزيد|المزيد من|الكل|"
    r"افلام|أفلام|مسلسلات|انمي|أنمي|كرتون|movies|series|tv shows|anime|cartoon|اتصل بنا|من نحن|الدخول|تسجيل|بحث)"
    r"(?:\s|$)", re.I)
_NAV_PATH = re.compile(r"(?:^|/)(?:categories?|genres?|newvideos?|new|most|recent|latest|top|trending|home|index|list|lists|"
                       r"episodes?-new|movies?-list|series-list|page|feed|tag|tags|year|years|az|a-z)(?:[-_.][\w-]+)*(?:\.php|\.html)?/?$", re.I)


# «أفلام عربي» / «مسلسلات أجنبية» / «أنميات جارية»… عناوين أقسام (جمع) مش أعمال
_CAT_TITLE = re.compile(r"^(?:ال)?(?:افلام|مسلسلات|انميات|كرتون|برامج|حلقات|اقسام|سلاسل|تصنيفات|movies|series|films|shows|cartoons?|anime|tv shows?)"
                        r"(?:\s+[^\s\d]+){0,3}$", re.I)
_GENRES = set("رومانسي رومانسيه رومانسية اكشن دراما كوميدي كوميديا رعب مغامرات تشويق اثاره اثارة خيال علمي جريمه جريمة حروب حرب وثائقي وثائقيه "
              "عائلي انيميشن فانتازيا غموض اطفال اطفال سيره ذاتيه موسيقي رياضي تاريخي بوليسي للكبار فقط 18+ و ومغامره خارق للطبيعه سحر مدرسي ميكا "
              "شونين سينين شوجو حياه يوميه خيال فضاء نفسي اثاره".split())


def _is_cat_title(title):
    t = S.norm(_ZW.sub("", title or "")).strip()
    if not t or len(t) > 40:
        return False
    if _CAT_TITLE.match(t):
        return True
    words = [w for w in re.split(r"[\s+]+", t) if w]
    return bool(words) and len(words) <= 4 and all((w in _GENRES) or (w[:1] == "و" and w[1:] in _GENRES) or w.isdigit() for w in words)


def _is_nav_card(title, u, img, kind, strict=False):
    """true لو الكارت ده رابط قايمة/قسم/تصنيف مش عمل حقيقي. (بنر قسم ممكن يكون ليه صورة، فالعنوان بيتفحص حتى مع البوستر)"""
    if _is_cat_title(title):
        return True
    if img:                                    # عنده بوستر: عمل
        return False
    t = S.norm(title)
    path = _dec(urllib.parse.urlparse(u).path).lower().strip("/")
    looks_nav = (not path) or bool(_NAV_WORDS.match(t)) or bool(_NAV_PATH.search("/" + path)) or len(t) < 3
    if kind:                                   # متصنّف (فيلم/مسلسل/حلقة): عمل إلا لو شكله قايمة («أحدث الحلقات»)
        return looks_nav
    return True                                # مش متصنّف وملوش بوستر: رابط قايمة/قسم (رومانسي، أكشن، الأنميات…)


def _browse_items(e, cards, sec_kind, hub, flt, want_hub=None):
    """نفس تجميع البحث (الحلقات بتتحوّل لمسلسل واحد) لكن من غير ترتيب بالنتيجة، والنوع الافتراضي نوع القسم."""
    prio = {"series": 0, "movie": 0, "season": 1, "episode": 2}
    groups, order = {}, []
    strict = sum(1 for c in cards if c[2]) >= 3
    for title, u, img in cards:
        k0 = _classify(e, title, u)
        if _is_nav_card(title, u, img, k0, strict):
            continue
        kind = k0 or sec_kind or "movie"
        if kind == "movie":
            key, base_title = ("m", u.rstrip("/")), title
        else:
            base_title = S._series_base_title(title) or title
            key = ("s", S._normalized_title_key(base_title))
        cur = groups.get(key)
        if cur is None:
            groups[key] = (title, u, img, kind); order.append(key)
        elif prio.get(kind, 0) < prio.get(cur[3], 0):
            groups[key] = (title, u, img or cur[2], kind)
        elif img and not cur[2]:
            groups[key] = (cur[0], cur[1], img, cur[3])
    out = []
    for key in order:
        title, u, img, kind = groups[key]
        r = _mk(e, title, u, kind, img)
        r["hub"] = hub or S.hub_of_title(title)
        if r["type"] == "series":
            r["title"] = S._series_base_title(r["title"]) or r["title"]
        if r["category"] == "أنمي":
            r["hub"] = "anime"
        if not (r.get("title") or "").strip():
            continue
        if want_hub and want_hub != "all" and r["hub"] != want_hub:
            continue
        if S.match_filter(r, flt):
            out.append(r)
    return out


_SECTIONS = TTLDict(1800)


def _discover_sections(e):
    """بيقرا القائمة الرئيسية للموقع ويطلّع أقسام (هب، نوع، رابط) الحقيقية — مسارات الأقسام بتتغيّر
    من مرآة للتانية (مثلاً افلام-اجنبي-5 أو /movies-ar)، فمبنعتمدش على مسارات ثابتة.
    الهب None = قسم عام (أفلام/مسلسلات من غير تحديد عربي/أجنبي): بيتفلتر بعنوان العمل بعدين.
    الفشل والنتيجة الفاضية مبيتكاشوش، فلو الموقع كان واقع مرة ميفضلش عالق."""
    host = urllib.parse.urlparse(S.SITE).netloc
    hit = _SECTIONS.get(host)
    if hit:
        return hit
    found, seen = [], set()
    try:
        pg, final = fetch(S.SITE + "/", timeout=20)
        for m in re.finditer(r"<a\b([^>]*?)>(.*?)</a>", pg or "", re.I | re.S):
            hm = re.search(r'href\s*=\s*["\']([^"\']+)["\']', m.group(1), re.I)
            if not hm:
                continue
            u = S._abs(hm.group(1), final or S.SITE).split("#")[0].split("?")[0]
            path = _dec(urllib.parse.urlparse(u).path)
            if not S._same_site(u) or path.strip("/") == "" or re.search(r"/(page|feed|wp-|tag|author|cdn-cgi)", path, re.I):
                continue
            if _card_img(m.group(2), final or S.SITE):        # الكارت اللي فيه بوستر عمل مش قسم
                continue
            label = S.norm(S.strip_html(_html.unescape(m.group(2)))) + " " + S.norm(path)
            if len(label) > 160 or re.search(r"احدث|اخر|جديد|latest|recent|newvideos|episode|حلقات|الحلقات", label):
                continue
            kind = "movie" if re.search(r"افلام|فيلم|movies?|films?", label) else ("series" if re.search(r"مسلسل|series|tv", label) else None)
            if not kind:
                continue
            if re.search(r"انمي|anime", label):
                hub = "anime"
            elif re.search(r"كرتون|cartoon", label):
                hub = "cartoon"
            elif re.search(r"عربي|عربى|arab", label):
                hub = "arabic"
            elif re.search(r"اجنب|أجنب|foreign|english|هندي|تركي|كوري|-en\b|/en\b", label):
                hub = "eng"
            else:
                hub = None
            key = (hub, kind)
            if key in seen:
                continue
            seen.add(key)
            found.append((hub, kind, u))
    except Exception:
        found = []
    if found:
        _SECTIONS[host] = found
    return found


def _path_of(u):
    return _dec(urllib.parse.urlparse(u).path).rstrip("/").lower()


_DBG = __import__("os").path.join(__import__("os").path.dirname(__import__("os").path.abspath(__file__)), "data", "debug")


def _dump_debug(e, url, final, page, cards, items):
    """بيحفظ في data/debug ملف تشخيص لآخر تصفح لكل مصدر (الكروت اللي اتلقت + الـHTML) — بيتبعت لو مصدر لسه مش مظبوط."""
    try:
        import os, hashlib
        os.makedirs(_DBG, exist_ok=True)
        eng = S.ENGINE
        tag = "%s-%s" % (eng, hashlib.sha1((url or "").encode()).hexdigest()[:6])
        keep = {"%s.txt" % tag, "%s.html" % tag}
        for f in os.listdir(_DBG):                                 # ملفات الصفحات القديمة بتاعة نفس المصدر
            if f.startswith(eng + "-") and f not in keep and os.path.getmtime(os.path.join(_DBG, f)) < __import__("time").time() - 600:
                try: os.remove(os.path.join(_DBG, f))
                except Exception: pass
        kept = {i["ext_id"] for i in items}
        lines = ["engine=%s site=%s" % (eng, S.SITE), "url=%s" % url, "final=%s" % final, "html_chars=%d" % len(page or ""),
                 "cards=%d  kept_as_works=%d" % (len(cards), len(items)), ""]
        for t, u, i in cards[:80]:
            lines.append("%s | %s | %s | %s" % ("KEEP" if u in kept else "drop", t[:70], u[:110], (i or "-")[:90]))
        open(os.path.join(_DBG, tag + ".txt"), "w", encoding="utf-8").write("\n".join(lines))
        open(os.path.join(_DBG, tag + ".html"), "w", encoding="utf-8").write((page or "")[:400000])
    except Exception:
        pass


def browse(hub="all", flt="الكل", page=1, custom=""):
    """صفحة تصفح: (items, has_more). custom = رابط قسم/صفحة قوائم يدوي.
    الترتيب: أقسام اتاكتشفت من الموقع ← المسارات الافتراضية ← الصفحة الرئيسية (آخر الأعمال).
    أي قسم مساره اتغيّر وبيرجّع الرئيسية (redirect/soft-404) بيتعامل كأنه مش موجود بدل ما قايمة الموقع تتحوّل لكروت."""
    e = _eng()

    def want(h, k):
        return ((hub == "all" or h is None or h == hub)
                and not (flt == "أفلام" and k != "movie") and not (flt == "مسلسلات" and k != "series"))

    diag, bt = [], []

    def run(jobs):
        """-> (items, ok, errs). jobs = [(hub_of_section, kind, url, is_home)]"""
        del bt[:]                                               # ميزانية المتصفح لكل محاولة (أقسام / مسارات / رئيسية)

        def one(j):
            h, k, u, is_home = j
            try:
                pg, final = fetch(u, timeout=20)
                if not is_home and _path_of(final or u) in ("", "/") and _path_of(u) not in ("", "/"):
                    diag.append("%s ← رجّع الرئيسية (القسم مش موجود)" % urllib.parse.unquote(u)[:90])
                    return []                                   # رجّعنا للرئيسية: القسم ده مش موجود هنا
                kd = k or ("series" if e.get("anime") else "movie")
                cards = _cards_best(pg, final or u)
                items = _browse_items(e, cards, kd, h, flt, hub)
                if len(items) < 3 and len(bt) < 2:              # أعمال قليلة في HTML: غالباً بتتحمّل بجافاسكربت (الروابط اللي لقيناها قايمة بس) → نرسم الصفحة بالمتصفح
                    bt.append(1)
                    try:
                        pg2, f2 = _b_html(u, 3000)
                        c2 = _cards_best(pg2, f2 or u)
                        i2 = _browse_items(e, c2, kd, h, flt, hub)
                        if len(i2) > len(items):
                            pg, final, cards, items = pg2, f2, c2, i2
                    except Exception as be:
                        diag.append("المتصفح مقدرش يفتح %s: %s" % (urllib.parse.unquote(u)[:70], str(be)[:80]))
                _dump_debug(e, u, final, pg, cards, items)
                diag.append("%s ← %d حرف، %d رابط محتوى، %d عمل" % (urllib.parse.unquote(final or u)[:90], len(pg or ""), len(cards), len(items)))
                return items
            except Exception as ex:
                diag.append("%s ← فشل: %s" % (urllib.parse.unquote(u)[:90], str(ex)[:100]))
                return ex
        out, seen, errs, ok = [], set(), [], 0
        with ThreadPoolExecutor(max_workers=max(1, min(8, len(jobs)))) as ex:
            for part in ex.map(one, jobs):
                if isinstance(part, Exception):
                    errs.append(part)
                    continue
                ok += 1
                for r in part:
                    if r["ext_id"] not in seen:
                        seen.add(r["ext_id"]); out.append(r)
        return out, ok, errs

    # المواقع دي بتبدّل الدومين (مرايا/redirect): لو الرئيسية وصّلتنا لدومين تاني نشتغل عليه، وإلا _cards بترمي كل الروابط
    if not custom:
        try:
            _hp, _hf = fetch(S.SITE + "/", timeout=20)
            _adopt_host(_hf)
        except Exception as ex:
            diag.append("الرئيسية %s ← فشل: %s" % (S.SITE, str(ex)[:100]))

    if custom:
        _adopt_host(custom)
        items, ok, errs = run([(None, None, _wp_page(custom, page), True)])
        if not ok:
            raise RuntimeError("مقدرتش أفتح الرابط: %s" % (errs[0] if errs else ""))
        return items, bool(items)

    errs_all, ok_any = [], 0
    attempts = [
        [(h, k, _wp_page(u, page), False) for h, k, u in _discover_sections(e) if want(h, k)],
        [(h, k, _wp_page(S.SITE + path, page), False) for h, k, path in e.get("browse", _WP_BROWSE) if want(h, k)],
        [(None, None, S.SITE + "/", True)] if page <= 1 else [],       # آخر الأعمال في الرئيسية (آخر حل، الصفحة الأولى بس)
    ]
    for jobs in attempts:
        if not jobs:
            continue
        items, ok, errs = run(jobs)
        ok_any += ok; errs_all += errs
        if items:
            return items, True                                       # صفحة فاضية من كل الأقسام = خلصنا
    if page <= 1:                                                   # الصفحة الأولى فاضية = مشكلة، مش «مفيش أعمال»: نقول السبب
        raise RuntimeError("التصفح في %s ملقاش أعمال — لو القسم مساره مختلف الصق رابطه في «رابط قسم». التفاصيل: %s" % (e.get("label", S.ENGINE), " | ".join(diag[-3:]) or "—") + "  (اتحفظ تشخيص في مجلد data/debug)")
    return [], False
