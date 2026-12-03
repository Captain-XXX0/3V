# -*- coding: utf-8 -*-
"""
autoprobe.py - اكتشاف طريقة استخراج السيرفرات لأي موقع تلقائياً.

الفكرة: بدل ما كل موقع يتكتب له محاكي مخصوص، لما بنضيف مصدر (أو لما استخراج الموقع يرجّع صفر)
بنفحص الموقع بنفسنا:
  1) نجيب عمل تجريبي من الصفحة الرئيسية (أو نستخدم الرابط اللي المستخدم فتحه).
  2) نجرّب "وصفات" (recipes) بالترتيب، وأول وصفة تطلّع سيرفرات خارجية حقيقية نحفظها للدومين ده
     في data/site_profiles.json، وبعدها أي عمل من نفس الموقع بيبدأ بالوصفة الناجحة مباشرة.

الوصفات:
  page     : iframes / data-* / base64 / روابط جوه جافاسكربت في صفحة العمل نفسها
  variant  : صفحات المشغّل البديلة لنفس المعرّف (play / embed / see / player / watch ...)
  buttons  : أزرار السيرفرات (سيرفر 2 / VIP / Server 3) -> بنتبع href / data-* / onclick لكل زر
  params   : نجرّب بارامترات السيرفر الشائعة (server / sv / s / id / i ...) على صفحة المشغّل
  ajax     : نقط أجاكس بنكتشفها من جافاسكربت الصفحة
  browser  : متصفح حقيقي (Playwright): بنضغط كل زر سيرفر ونلتقط الـiframes وطلبات الشبكة
"""
import re, os, json, base64, threading, urllib.parse, html as _html
from concurrent.futures import ThreadPoolExecutor
from ttlcache import TTLDict

import scraper as S

_DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
_PROFILES_FILE = os.path.join(_DATA, "site_profiles.json")
_LOCK = threading.Lock()
_CACHE = {}

RECIPES = ("page", "variant", "buttons", "params", "ajax", "browser")

# كلمات بتدل على زر/عنصر سيرفر
_SERVER_WORDS = re.compile(r"سيرفر|السيرفر|مشغل|server|\bsrv\b|\bvip\b|player|source|مصدر", re.I)
# أسماء صفحات المشغّل الشائعة (بنبدّلها مكان اسم صفحة العمل)
_VARIANT_PAGES = ("play", "embed", "player", "see", "watch", "view", "stream", "iframe", "video")
_PARAM_NAMES = ("server", "sv", "srv", "s", "id", "i", "num", "serv", "source", "player", "n", "p")

_JUNK = ("facebook.com", "twitter.com", "t.me/", "instagram.com", "google.com", "gstatic.com", "w3.org",
         "schema.org", "gravatar.com", "histats", "cloudflare", "jquery", "bootstrapcdn", "fontawesome",
         "googletagmanager", "google-analytics", "googleapis.com", "fonts.", "adsterra", "popads", "propeller", "exoclick", "juicyads", "clickadu", "onclickads", "adskeeper", "mgid.com", "taboola", "outbrain", "cdnjs", "jsdelivr", "unpkg", "bootstrap", "recaptcha", "/css", "w3schools", "doubleclick", "googlesyndication", "yandex", "whatsapp.com",
         "youtube.com/watch", "youtu.be", "wp.com", "wordpress.org", "addthis", "sharethis", "disqus")
_ASSET = re.compile(r"\.(?:css|js|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|json|xml|txt)(?:\?|$)", re.I)


# ------------------------------------------------------------------ أدوات
def _host(url):
    try:
        return urllib.parse.urlparse(url).netloc.lower()
    except Exception:
        return ""


def _fetch(url, timeout=15, data=None, extra=None):
    """نفس جالب الصفحات بتاع المحرك (فيه fallback للمتصفح لو الموقع حاجب)."""
    import engines
    return engines.fetch(url, timeout=timeout, data=data, extra=extra)


def _unesc(v):
    v = _html.unescape(v or "").strip().replace("\\/", "/")
    if v.startswith("//"):
        v = "https:" + v
    return v


def _b64(v):
    v = (v or "").strip()
    if v.startswith(("http", "//")):
        return v
    if re.fullmatch(r"[A-Za-z0-9+/=_-]{16,}", v):
        try:
            d = base64.b64decode(v.replace("-", "+").replace("_", "/") + "=" * (-len(v) % 4)).decode("utf-8", "ignore")
            if d.startswith(("http", "//")):
                return d
            m = re.search(r"""(?:src|href)\s*=\s*["']([^"']+)""", d, re.I)      # base64 لـ <iframe src=...>
            if m:
                return m.group(1)
        except Exception:
            pass
    return v


def _is_external_player(u, base_host):
    """لينك مشغّل خارجي حقيقي (مش نفس الموقع ومش أصول/إعلانات)."""
    if not u or not re.match(r"^https?://", u, re.I):
        return False
    low = u.lower()
    h = _host(u)
    if h and not re.fullmatch(r"[\w-]+(?:\.[\w-]+)+(?::\d+)?", h) and not re.fullmatch(r"\d+\.\d+\.\d+\.\d+(?::\d+)?", h):
        return False                                  # لينك مقطوع من جافاسكربت (https://host'+...)
    if not h or h == base_host or h.endswith("." + base_host.split(":")[0]):
        return S._is_media(u)
    if any(j in low for j in _JUNK) and not S._is_media(u):
        return False
    pu = urllib.parse.urlparse(u)
    if not S._is_media(u) and len(pu.path.strip("/")) < 4 and not (pu.query and len(pu.query) > 6):
        return False                                  # دومين لوحده (https://ok.ru) أو مسار تافه (/o?) مش لينك مشغّل
    if _ASSET.search(urllib.parse.urlparse(u).path) and not S._is_media(u):
        return False
    return True


def _uniq(seq):
    out = []
    for x in seq:
        if x and x not in out:
            out.append(x)
    return out


def _attr(tag, name):
    m = re.search(r"""(?<![\w-])%s\s*=\s*(?:"([^"]*)"|'([^']*)')""" % re.escape(name), tag or "", re.I)
    return _html.unescape((m.group(1) if m and m.group(1) is not None else (m.group(2) if m else "")) or "").strip()


# ------------------------------------------------------------------ استخراج الروابط من HTML
_PLAYER_AREA = ("#Playerholder iframe", ".embed_server iframe", "#video-wrapper iframe", "#player iframe", ".player iframe",
                ".embed-responsive iframe", "#embed iframe", ".video-container iframe")


def _player_area_html(page):
    """الجزء من الصفحة اللي فيه المشغّل بس (Playerholder / embed_server / player ...) لو موجود."""
    for ident in ("Playerholder", "embed_server", "video-wrapper", "player", "embed-responsive", "video-container"):
        m = re.search(r"""<(\w+)\b[^>]*(?:id|class)\s*=\s*["'][^"']*\b%s\b[^"']*["'][^>]*>""" % re.escape(ident), page or "", re.I)
        if m:
            seg = page[m.start():m.start() + 6000]
            if re.search(r"<iframe\b", seg, re.I):
                return seg
    return ""


def extract_players(page, page_url, strict=False):
    """لينكات المشغّلات الخارجية: أولاً src بتاع iframe جوه منطقة المشغّل (الأدق)، وبعدها باقي الـiframes وdata-*."""
    bh = _host(page_url)
    area = _player_area_html(page)
    vals = []
    if area:
        for m in re.finditer(r"<iframe\b[^>]*>", area, re.I):
            for k in ("src", "data-src", "data-lazy-src"):
                v = _attr(m.group(0), k)
                if v:
                    vals.append(v)
                    break
    if not vals or not strict:
        for m in re.finditer(r"<(?:iframe|embed)\b[^>]*>", page or "", re.I):
            tag = m.group(0)
            for k in ("data-src", "data-lazy-src", "src"):
                v = _attr(tag, k)
                if v:
                    vals.append(v)
                    break
    if not strict:
        for m in re.finditer(r"""\bdata-(?:link|url|src|embed|watch|iframe|player|video|stream|file|code|server-url|play)\s*=\s*["']([^"']+)["']""", page or "", re.I):
            vals.append(_b64(m.group(1)))
        for m in re.finditer(r"""\b(?:atob)\(\s*["']([^"']+)["']""", page or "", re.I):
            vals.append(_b64(m.group(1)))
        for raw in re.findall(r"""https?:(?:\\?/){2}[^"'<>\s\\]+""", page or ""):
            if re.search(r"embed|/e/|/v/|player|iframe|\.m3u8|\.mp4|/play", raw, re.I):      # لينك جافاسكربت: لازم يبان إنه مشغّل
                vals.append(raw)
    out = []
    for v in vals:
        u = S._abs(_unesc(v), page_url)
        if _is_external_player(u, bh) and u not in out:
            out.append(u)
    return out


def _same_site(u, base):
    h, b = _host(u), _host(base)
    return bool(h) and (h == b or h.endswith("." + b.split(":")[0]) or b.endswith("." + h.split(":")[0]))


def _vid_params(url):
    """بنحدد البارامتر اللي بيعرّف العمل (vid / id / p / post ...) من رابط الصفحة."""
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    for k in ("vid", "id", "v", "p", "post", "movie", "film", "episode", "ep"):
        if qs.get(k):
            return k, qs[k][0]
    return "", ""


# ------------------------------------------------------------------ الوصفات
def _r_page(url, ctx):
    page, final = _fetch(url, 18)
    ctx["page"], ctx["final"] = page, final or url
    return extract_players(page, final or url)


def _variant_urls(url):
    """صفحات مشغّل بديلة لنفس العمل: بنبدّل اسم الصفحة (watch.php -> play.php ...) + روابط في الصفحة نفسها."""
    p = urllib.parse.urlparse(url)
    outs = []
    path = p.path
    m = re.search(r"/([\w-]+)(\.php|\.html?|/)?$", path)
    if m:
        for v in _VARIANT_PAGES:
            if m.group(1).lower() != v:
                outs.append(urllib.parse.urlunparse(p._replace(path=path[:m.start(1)] + v + (m.group(2) or ""))))
    outs.append(url.rstrip("/") + "/watch/")
    outs.append(url.rstrip("/") + "/play/")
    outs.append(url.rstrip("/") + "/embed/")
    return outs


def _links_in_page(page, page_url, words=("play", "watch", "embed", "player", "see", "view", "شاهد", "مشاهدة", "تشغيل")):
    """روابط من نفس الموقع جوه الصفحة بتدل على صفحة تشغيل لنفس العمل."""
    key, val = _vid_params(page_url)
    out = []
    for m in re.finditer(r"<a\b([^>]*)>(.*?)</a>", page or "", re.I | re.S):
        href = _attr("<a " + m.group(1) + ">", "href")
        if not href or href.startswith(("#", "javascript", "mailto")):
            continue
        u = S._abs(href, page_url)
        if not _same_site(u, page_url):
            continue
        low = (urllib.parse.unquote(u) + " " + S.strip_html(m.group(2))).lower()
        if val and val not in u:
            continue                                  # لازم نفس معرّف العمل
        if any(w in low for w in words) and u.split("#")[0].rstrip("/") != page_url.split("#")[0].rstrip("/"):
            out.append(u.split("#")[0])
    return _uniq(out)


def _r_variant(url, ctx):
    page = ctx.get("page")
    if page is None:
        page, final = _fetch(url, 18)
        ctx["page"], ctx["final"] = page, final or url
    cands = _links_in_page(page, ctx.get("final") or url)
    cands += [u for u in _variant_urls(url) if u not in cands]
    got, good = [], []
    for u in cands[:14]:
        try:
            pg, fin = _fetch(u, 14)
        except Exception:
            continue
        found = extract_players(pg, fin or u)
        if found:
            got += found
            good.append(u)
            ctx.setdefault("pages", []).append((u, pg))
            if not ctx.get("player_url"):
                ctx["player_url"], ctx["player_page"] = fin or u, pg
            if len(found) >= 2:
                break
    if good:
        ctx["variant_url"] = good[0]
    return _uniq(got)


def _button_targets(page, page_url):
    """أزرار السيرفرات: بنرجّع [(label, vals, idx)] -- vals = قيم href/data-*/onclick، idx = أرقام السيرفر.
    بنمشي على كل نوع تاج لوحده عشان الأزرار المتداخلة (li جواه a) تتقرا كلها."""
    out, seen = [], set()
    for tagname in ("a", "button", "li", "option", "span", "div"):
        for m in re.finditer(r"<%s\b([^>]*)>(.*?)</%s>" % (tagname, tagname), page or "", re.I | re.S):
            attrs, inner = m.group(1), m.group(2)
            if len(inner) > 400:
                continue
            label = S.strip_html(_html.unescape(inner)).strip()
            meta = (attrs + " " + label).lower()
            if not (_SERVER_WORDS.search(meta) or re.search(r"\bdata-(?:server|id|index|num|video|embed)\b", attrs, re.I)):
                continue
            tag = "<%s %s>" % (tagname, attrs)
            vals = {}
            for k in ("href", "data-url", "data-src", "data-embed", "data-link", "data-href", "data-video", "data-player",
                      "data-iframe", "data-watch", "data-stream", "data-file", "value", "onclick", "data-code"):
                v = _attr(tag, k)
                if v and v not in ("#", "javascript:void(0)", "javascript:;", "javascript:void(0);"):
                    vals[k] = v
            idx = {k: _attr(tag, k) for k in ("data-server", "data-id", "data-index", "data-num", "data-i", "data-sv") if _attr(tag, k)}
            key = (tagname, attrs.strip(), label)
            if key in seen or not (vals or idx or label):
                continue
            seen.add(key)
            out.append((label[:40], vals, idx))
    return out


def _urls_from_value(v, page_url):
    """قيمة زرار (href / onclick / base64) -> قايمة لينكات ممكنة."""
    cands = []
    v = _unesc(v)
    cands.append(_b64(v))
    cands += re.findall(r"""https?:(?:\\?/){2}[^"'<>\s\\)]+""", v)
    for q in re.findall(r"""['"]([^'"]{6,300})['"]""", v):          # onclick="load('play.php?...')" أو base64 جوه
        q = _b64(q)
        if q.startswith(("http", "//", "/")) or re.search(r"\.php|\?|embed|player", q, re.I):
            cands.append(q)
    return _uniq(S._abs(_unesc(c), page_url) for c in cands if c)


def _r_buttons(url, ctx):
    page = ctx.get("player_page") or ctx.get("page")
    purl = ctx.get("player_url") or ctx.get("final") or url
    pages = [(purl, page)] if page else []
    pages += ctx.get("pages", [])
    if not pages:
        pg, fin = _fetch(url, 18)
        pages = [(fin or url, pg)]
    bh = _host(url)
    out = []
    follow = []
    for pu, pg in pages:
        out += extract_players(pg, pu)
        for label, vals, idx in _button_targets(pg, pu):
            for k, v in vals.items():
                for u in _urls_from_value(v, pu):
                    if _is_external_player(u, bh):
                        out.append(u)
                    elif _same_site(u, pu) and u.rstrip("/") != pu.rstrip("/") and re.search(r"[?&=/]", u):
                        follow.append(u)
    follow = _uniq(follow)[:30]
    ctx["follow"] = follow
    ctx["nb"] = max([ctx.get("nb", 0)] + [_count_buttons(pg, pu) for pu, pg in pages])

    def one(u):
        try:
            pg, fin = _fetch(u, 14)
        except Exception:
            return []
        return extract_players(pg, fin or u)

    with ThreadPoolExecutor(max_workers=4) as ex:
        for got in ex.map(one, follow):
            out += got
    return _uniq(out)


def _count_buttons(page, page_url):
    labels = set()
    for label, vals, idx in _button_targets(page or "", page_url):
        if _SERVER_WORDS.search(label or "") or idx:
            labels.add(re.sub(r"\s+", " ", label) or "|".join(idx.values()))
    return len(labels)


def _r_params(url, ctx):
    """بنجرّب بارامترات السيرفر الشائعة (server=2 ...) على صفحة المشغّل لحد ما الناتج يتغيّر."""
    base_url = ctx.get("variant_url") or ctx.get("player_url") or ctx.get("final") or url
    page = ctx.get("player_page") or ctx.get("page") or ""
    nb = _count_buttons(page, base_url)
    if nb < 2:                                   # مفيش أزرار سيرفرات متعددة: مفيش داعي نجرّب بارامترات
        return []
    n = min(12, nb)
    try:
        ref = extract_players(*_fetch(base_url, 14))
    except Exception:
        ref = []
    bh = _host(url)
    found = list(ref)
    sep = "&" if "?" in base_url else "?"
    for name in _PARAM_NAMES:
        hit = False
        for i in range(1, n + 1):
            u = "%s%s%s=%d" % (base_url, sep, name, i)
            try:
                got = extract_players(*_fetch(u, 12))
            except Exception:
                continue
            new = [x for x in got if x not in found and _is_external_player(x, bh)]
            if new:
                found += new
                hit = True
        if hit:
            ctx["param"] = name
            break
    return _uniq(found)


def _js_endpoints(page, page_url):
    """نقط أجاكس من جافاسكربت الصفحة (inline + ملفات js من نفس الموقع)."""
    srcs = [page or ""]
    for m in re.finditer(r"""<script[^>]+src=["']([^"']+)["']""", page or "", re.I):
        u = S._abs(_unesc(m.group(1)), page_url)
        if _same_site(u, page_url) and not re.search(r"jquery|bootstrap|min\.js.*(?:ads|analytics)", u, re.I):
            try:
                srcs.append(_fetch(u, 10)[0])
            except Exception:
                pass
        if len(srcs) > 6:
            break
    eps = []
    for js in srcs:
        for m in re.finditer(r"""(?:\$\.(?:post|get|ajax)|fetch|\.load|url\s*:)\s*\(?\s*["']([^"']{3,200})["']""", js):
            e = m.group(1)
            if re.search(r"ajax|server|embed|player|watch|play|source|stream|video|get", e, re.I) and not _ASSET.search(e):
                eps.append(S._abs(_unesc(e), page_url))
    return _uniq(eps)[:10]


def _r_ajax(url, ctx):
    page = ctx.get("player_page") or ctx.get("page") or ""
    purl = ctx.get("player_url") or ctx.get("final") or url
    eps = _js_endpoints(page, purl)
    if not eps:
        return []
    key, val = _vid_params(url)
    nb = _count_buttons(page, purl)
    if nb < 2:
        return []
    n = min(12, nb)
    bh = _host(url)
    out = []
    for ep in eps:
        for i in range(1, n + 1):
            for data in ({(key or "vid"): val, "server": str(i)}, {(key or "vid"): val, "id": val, "i": str(i)}):
                try:
                    pg, fin = _fetch(ep, 12, data=data, extra={"X-Requested-With": "XMLHttpRequest", "Referer": purl})
                except Exception:
                    continue
                out += [u for u in extract_players(pg, fin or ep) if _is_external_player(u, bh)]
        if out:
            ctx["ajax"] = ep
            break
    return _uniq(out)


_BTN_SEL = ("ul#watch li, #watch li, .servers-list li, .serversList li, .watch--servers li, .servers-container a, .servers-container button, .servers-container li, "
            ".servers a, .servers li, ul.servers li, #servers a, .server-list a, .server--item, li[data-server], [data-server], "
            "a:has-text('سيرفر'), button:has-text('سيرفر'), li:has-text('سيرفر'), a:has-text('Server'), a:has-text('VIP')")

_JS_IFRAME = """() => {
  const sels = %s;
  for (const s of sels) {
    const out = [...document.querySelectorAll(s)].map(f => f.getAttribute('src') || f.getAttribute('data-src') || '').filter(Boolean);
    if (out.length) return out;
  }
  return [];
}""" % json.dumps(list(_PLAYER_AREA) + ["iframe"])


def _r_browser(url, ctx):
    """المتصفح: بيفتح صفحة المشغّل، وكل ضغطة على زر سيرفر بنقرا src بتاع الـiframe اللي في منطقة المشغّل
    (مش اللي جواه ولا طلبات الشبكة — دول بيجيبوا لينكات غلط)."""
    import engines as E
    pages = _uniq([ctx.get("player_url") or "", ctx.get("variant_url") or "", url, ctx.get("final") or ""])
    bh = _host(url)

    def job():
        best = []
        c = E._ctx()
        for pu in [p for p in pages if p][:3]:
            p = c.new_page()
            found = []
            try:
                p.goto(pu, wait_until="domcontentloaded", timeout=35000)
                for _ in range(12):
                    if "just a moment" not in (p.title() or "").lower():
                        break
                    p.wait_for_timeout(1000)
                p.wait_for_timeout(1500)

                def cur():
                    try:
                        return [S._abs(_unesc(x), p.url) for x in p.evaluate(_JS_IFRAME)]
                    except Exception:
                        return []

                def add(lst):
                    for u in lst:
                        if _is_external_player(u, bh) and u not in found:
                            found.append(u)
                add(cur())
                els = p.locator(_BTN_SEL)
                total = min(els.count(), 40)
                for i in range(total):
                    before = cur()
                    try:
                        els.nth(i).click(timeout=2500, no_wait_after=True)
                    except Exception:
                        continue
                    for _ in range(8):                      # نستنى الـiframe يتغيّر
                        p.wait_for_timeout(350)
                        if cur() != before:
                            break
                    add([u for u in cur() if u not in before] or cur())
            except Exception:
                pass
            finally:
                p.close()
            if len(found) > len(best):
                best = found
            if len(best) >= 2:
                break
        return best
    return E._bx(job)


_RUN = {"page": _r_page, "variant": _r_variant, "buttons": _r_buttons, "params": _r_params, "ajax": _r_ajax, "browser": _r_browser}


# ------------------------------------------------------------------ البروفايلات (الوصفة الناجحة لكل دومين)
def _load():
    with _LOCK:
        if _CACHE:
            return _CACHE
        try:
            with open(_PROFILES_FILE, "r", encoding="utf-8") as f:
                _CACHE.update(json.load(f))
        except Exception:
            pass
        return _CACHE


def _save(host, prof):
    with _LOCK:
        _CACHE[host] = prof
        try:
            os.makedirs(_DATA, exist_ok=True)
            with open(_PROFILES_FILE, "w", encoding="utf-8") as f:
                json.dump(_CACHE, f, ensure_ascii=False, indent=1)
        except Exception:
            pass


def get_profile(url_or_base):
    return _load().get(_host(url_or_base))


def forget(url_or_base):
    """نسيان الوصفة المحفوظة لدومين (عشان نعيد الاكتشاف من الأول)."""
    h = _host(url_or_base)
    _load().pop(h, None)
    with _LOCK:
        try:
            with open(_PROFILES_FILE, "w", encoding="utf-8") as f:
                json.dump(_CACHE, f, ensure_ascii=False, indent=1)
        except Exception:
            pass


# ------------------------------------------------------------------ الواجهة العامة
def resolve(url, use_browser=True, learn=True):
    """سيرفرات صفحة عمل/حلقة. بيجرّب الوصفة المحفوظة الأول، وبعدها كل الوصفات بالترتيب لحد ما ينجح."""
    host = _host(url)
    prof = get_profile(url) or {}
    order = list(RECIPES)
    if prof.get("recipe") in order:
        order.remove(prof["recipe"])
        order.insert(0, prof["recipe"])
    if not use_browser and "browser" in order and prof.get("recipe") != "browser":
        order.remove("browser")
    ctx = {}
    best, used = [], ""
    for name in order:
        try:
            got = _RUN[name](url, ctx)
        except Exception:
            got = []
        got = _uniq(got)
        if len(got) > len(best):
            best, used = got, name
        # لو لقينا سيرفرات كفاية (أكتر من واحد) نقف؛ لو واحد بس نكمّل نجرّب وصفات تانية تجيب الباقي
        if len(best) >= max(2, ctx.get("nb", 0)) and name == used:
            break
        # الوصفة المحفوظة لسه شغّالة (وده نفس عدد السيرفرات المعتاد): مفيش داعي نكمّل وصفات تانية
        if prof.get("recipe") == name and got and len(got) >= max(min(2, prof.get("count", 1)), ctx.get("nb", 0)):
            break
    if learn and best and used and host:
        if prof.get("recipe") != used or prof.get("count", 0) < len(best):
            _save(host, {"recipe": used, "count": len(best), "param": ctx.get("param", ""), "ajax": ctx.get("ajax", ""),
                         "variant": ctx.get("variant_url", ""), "sample": url})
    return best


def _sample_work(base):
    """عمل تجريبي من الصفحة الرئيسية: أول لينك فيه معرّف عمل (vid=..) أو شكل صفحة عمل."""
    page, final = _fetch(base.rstrip("/") + "/", 20)
    final = final or base
    cands = []
    for m in re.finditer(r"<a\b([^>]*)>", page or "", re.I):
        href = _attr("<a " + m.group(1) + ">", "href")
        if not href or href.startswith(("#", "javascript", "mailto")):
            continue
        u = S._abs(href, final).split("#")[0]
        if not _same_site(u, final):
            continue
        low = urllib.parse.unquote(u).lower()
        score = 0
        if re.search(r"[?&](?:vid|id|v|p|post)=[\w-]{3,}", low) and re.search(r"watch|play|see|view|movie|film|video|show|serie", low):
            score += 3
        if re.search(r"/(?:movie|film|watch|video|serie|series|episode|فيلم|مسلسل)[/-]", low):
            score += 2
        if re.search(r"فيلم|film|movie", low):
            score += 1
        if re.search(r"/category|/tag|/page/|cat=|login|register|/author|\.css|\.js|/feed", low):
            score -= 5
        if score > 0:
            cands.append((score, u))
    cands.sort(key=lambda x: -x[0])
    return _uniq(u for _s, u in cands)[:6]


def probe_site(base, progress=None):
    """بيفحص موقع جديد ويحدد طريقة استخراج السيرفرات الصح. بيرجّع تقرير للواجهة."""
    base = (base or "").strip().rstrip("/")
    if not re.match(r"^https?://", base, re.I):
        base = "https://" + base
    say = (lambda m: progress(m)) if progress else (lambda m: None)
    report = {"ok": False, "base": base, "tried": [], "recipe": "", "servers": [], "sample": ""}
    say("بجيب عمل تجريبي من الصفحة الرئيسية...")
    try:
        samples = _sample_work(base)
    except Exception as e:
        report["error"] = "مقدرتش أفتح الموقع: %s" % e
        return report
    if not samples:
        report["error"] = "ملقيتش صفحة عمل في الصفحة الرئيسية — افتح عمل من الموقع واستخرجه وأنا هتعلّم منه."
        return report
    host = _host(base)
    for sample in samples[:3]:
        say("بفحص: %s" % sample)
        ctx = {}
        for name in RECIPES:
            say("بجرّب وصفة: %s" % name)
            try:
                got = _uniq(_RUN[name](sample, ctx))
            except Exception as e:
                got = []
            report["tried"].append({"recipe": name, "found": len(got), "sample": sample})
            if got:
                report.update(ok=True, recipe=name, servers=got[:12], sample=sample)
                _save(host, {"recipe": name, "count": len(got), "param": ctx.get("param", ""), "ajax": ctx.get("ajax", ""),
                             "variant": ctx.get("variant_url", ""), "sample": sample})
                if len(got) >= 2 or name == "browser":
                    return report
        if report["ok"]:
            return report
    report["error"] = "جرّبت %d وصفات على %d عمل ومفيش سيرفرات ظهرت (ممكن الموقع محتاج تسجيل دخول أو حاجب السيرفر)." % (len(RECIPES), min(3, len(samples)))
    return report


# ------------------------------------------------------------------ فحص صلاحية السيرفرات (بنشيل الميت / المحظور / المقيّد)
_BAD_TEXT = re.compile(r"embedding (?:blocked|from [^ ]+ is not allowed)|authori[sz]ed domains|restricted for this domain|embed restricted|not allowed to embed|domain.{0,20}not allowed|file (?:was )?(?:not found|deleted|removed)|"
                       r"video (?:not found|was deleted|removed|unavailable)|has been (?:removed|deleted|blocked)|no longer available|"
                       r"404 not found|تم حذف|غير متاح|الفيديو غير موجود|الملف غير موجود", re.I)
_HOST_BAD = TTLDict(600)          # دومين -> سبب (فشل اتصال / مقيّد): 10 دقايق وبعدين نفحصه تاني (العامل دايم دلوقتي)
_URL_BAD = TTLDict(600)


def _check_origin():
    """الدومين اللي هيتحط فيه المشغّل فعلاً (دومين موقعك المنشور). افتراضياً localhost = تشغيل محلي."""
    o = (os.environ.get("SITE_ORIGIN") or "").strip()
    if o and not re.match(r"^https?://", o, re.I):
        o = "https://" + o
    return (o.rstrip("/") + "/") if o else "http://localhost:%s/" % os.environ.get("PORT", "3000")


def _is_local_origin():
    return bool(re.match(r"^https?://(?:localhost|127\.|0\.0\.0\.0|\[::1\]|192\.168\.|10\.)", _check_origin(), re.I))


def check_url(u, timeout=7):
    """(ok, reason). ok=True لو شكله شغال أو الفحص غير حاسم (مهلة/كلاودفلير)."""
    import urllib.request, urllib.error, socket
    h = _host(u)
    if h in _HOST_BAD:
        return False, _HOST_BAD[h]
    if u in _URL_BAD:
        return False, _URL_BAD[u]
    req = urllib.request.Request(__import__("net")._ascii_url(u), headers={"User-Agent": S.UA, "Referer": _check_origin(), "Accept-Language": "ar,en;q=0.8"})
    try:
        with __import__("net").safe_open(req, timeout=timeout) as r:
            body = r.read(6000).decode("utf-8", "ignore")
    except urllib.error.HTTPError as e:
        if e.code in (403, 429, 503):              # غالباً حماية كلاودفلير: مش حاسم
            return True, ""
        _URL_BAD[u] = "HTTP %d" % e.code
        return False, _URL_BAD[u]
    except (socket.timeout, TimeoutError):
        return True, ""
    except Exception as e:                          # connection closed / DNS / SSL = محجوب أو ميت
        _HOST_BAD[h] = "الاتصال بالدومين فشل (%s)" % (str(getattr(e, "reason", e))[:60])
        return False, _HOST_BAD[h]
    m = _BAD_TEXT.search(re.sub(r"<[^>]+>", " ", body))
    if m:
        reason = "مقيّد/محذوف: %s" % m.group(0)[:40]
        if re.search(r"restricted|not allowed", m.group(0), re.I):
            if _is_local_origin():
                return True, "restricted-local"     # مقيّد على localhost بس: ممكن يشتغل على دومينك الحقيقي، فمبنشيلوش
            _HOST_BAD[h] = reason
        else:
            _URL_BAD[u] = reason
        return False, reason
    return True, ""


def filter_alive(urls):
    """بيشيل السيرفرات الميتة/المحجوبة/المقيّدة. لو الكل فشل بنرجّع الأصلي (الفحص ممكن يكون غلطان)."""
    urls = list(urls or [])
    if len(urls) == 0:
        return urls
    with ThreadPoolExecutor(max_workers=8) as ex:
        res = list(ex.map(check_url, urls))
    good = [u for u, (ok, _r) in zip(urls, res) if ok]
    return good if good else urls
