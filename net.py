# -*- coding: utf-8 -*-
"""طبقة HTTP مشتركة لكل المحاكيات: ضغط gzip + إعادة محاولة واحدة للأعطال العابرة + كاش قصير للصفحات.
بترمي نفس استثناءات urllib (HTTPError / URLError) عشان باقي الكود يفضل شغّال زي ما هو."""
import gzip, zlib, socket, ssl, ipaddress, os, threading, time, http.client, urllib.parse, urllib.request, urllib.error
from collections import OrderedDict

MAX_BYTES = 8 * 1024 * 1024      # حد أقصى لحجم أي رد (قبل كده r.read() كان من غير حد)


# ---------------------------------------------------------------- حماية SSRF
# أي طلب HTTP من هنا بيتحقق إن العنوان اللي هيتوصّل بيه فعلاً مش جوه شبكة خاصة (localhost / LAN / metadata السحابة)،
# وبيفحص كل redirect، والفحص وقت الاتصال نفسه (بيقفل DNS rebinding). للتجارب المحلية بس: VHUB_ALLOW_PRIVATE=1
class PrivateAddressError(OSError):
    pass


_BLOCK6 = [ipaddress.ip_network(n) for n in ("fe80::/10", "fec0::/10", "fc00::/7", "ff00::/8", "100::/64", "2001:db8::/32", "2001::/32")]


def is_private_ip(ip):
    try:
        a = ipaddress.ip_address(str(ip).split("%")[0])
    except ValueError:
        return True
    if isinstance(a, ipaddress.IPv6Address):
        if a.ipv4_mapped is not None:
            a = a.ipv4_mapped
        elif a.packed[:12] == b"\x00" * 12 or a.packed[:12] == bytes.fromhex("0064ff9b0000000000000000"):
            return True                                   # ::a.b.c.d و NAT64
        elif a.sixtofour is not None or (a.teredo is not None):
            return True
        elif any(a in n for n in _BLOCK6):
            return True
    return not a.is_global or a.is_multicast


def _allow_private():
    return os.environ.get("VHUB_ALLOW_PRIVATE") == "1"


def _check_host(host):
    """-> أول عنوان عام للهوست (أو يرمي PrivateAddressError)."""
    infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    ips = [i[4][0] for i in infos]
    if not ips:
        raise PrivateAddressError("الدومين مش موجود")
    if not _allow_private() and any(is_private_ip(ip) for ip in ips):
        raise PrivateAddressError("الرابط ده جوه شبكة خاصة — مرفوض")
    return ips[0]


def _connect_checked(host, port, timeout, source_address):
    ip = _check_host(host)
    return socket.create_connection((ip, port), timeout, source_address)


class _SafeHTTPConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = _connect_checked(self.host, self.port, self.timeout, self.source_address)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)


class _SafeHTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        sock = _connect_checked(self.host, self.port, self.timeout, self.source_address)
        ctx = getattr(self, "_context", None) or ssl.create_default_context()
        self.sock = ctx.wrap_socket(sock, server_hostname=self.host)


class _SafeHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_SafeHTTPConnection, req)


class _SafeHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_SafeHTTPSConnection, req, context=self._context)


class _CheckedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not newurl.lower().startswith(("http://", "https://")):
            raise urllib.error.URLError("redirect غير مدعوم")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(_SafeHTTPHandler, _SafeHTTPSHandler, _CheckedRedirect)


def safe_open(req, timeout=15):
    """بديل urllib.request.urlopen: http/https بس، وبيرفض الشبكات الخاصة (حتى بعد redirect)."""
    url = req.full_url if isinstance(req, urllib.request.Request) else str(req)
    if not url.lower().startswith(("http://", "https://")):
        raise urllib.error.URLError("رابط غير مدعوم")
    return _OPENER.open(req, timeout=timeout)


_HOST_OK = {}


def playwright_guard(route):
    """route handler لمتصفح Playwright: بيمنع التنقل/XHR/fetch لعناوين خاصة أو بروتوكولات غريبة (file:// وغيره).
    (ملحوظة: المتصفح بيعمل DNS لوحده، فده فحص مبدئي مش بديل عن عزل الشبكة لو السيرفر عام)."""
    try:
        req = route.request
        url = req.url
        low = url.lower()
        if not low.startswith(("http://", "https://", "data:", "blob:", "about:")):
            return route.abort()
        if req.resource_type in ("document", "xhr", "fetch") and low.startswith(("http://", "https://")):
            host = urllib.parse.urlsplit(url).hostname or ""
            if _HOST_OK.get(host, 0) < time.time():
                _check_host(host)
                if len(_HOST_OK) > 500:
                    _HOST_OK.clear()
                _HOST_OK[host] = time.time() + 60
        return route.continue_()
    except Exception:                       # noqa: BLE001
        try:
            route.abort()
        except Exception:                   # noqa: BLE001
            pass


def read_limited(r, limit=MAX_BYTES):
    """قراءة الرد بحد أقصى (بيرمي ValueError لو أكبر من الحد)."""
    data = r.read(limit + 1)
    if len(data) > limit:
        raise ValueError("الرد كبير قوي")
    return data

_CACHE = OrderedDict()           # url -> (انتهاء, html, final_url)
_LOCK = threading.Lock()
MAX_ENTRIES = 300
DEFAULT_TTL = 120                # ثواني


def _decode(raw, enc):
    enc = (enc or "").lower()
    try:
        if "gzip" in enc:
            raw = gzip.decompress(raw)
        elif "deflate" in enc:
            try:
                raw = zlib.decompress(raw)
            except zlib.error:
                raw = zlib.decompress(raw, -zlib.MAX_WBITS)
    except Exception:
        pass
    return raw.decode("utf-8", "ignore")


def cache_get(url):
    with _LOCK:
        e = _CACHE.get(url)
        if e and e[0] > time.time():
            _CACHE.move_to_end(url)
            return e[1], e[2]
        if e:
            _CACHE.pop(url, None)
    return None


def cache_put(url, html, final, ttl):
    with _LOCK:
        _CACHE[url] = (time.time() + ttl, html, final)
        _CACHE.move_to_end(url)
        while len(_CACHE) > MAX_ENTRIES:
            _CACHE.popitem(last=False)


def cache_clear():
    with _LOCK:
        _CACHE.clear()


_SAFE = "%/:;@&=+$,!~*'()?#[]-._"


def _ascii_url(u):
    """رابط فيه حروف عربي (مسار/استعلام) -> صيغة ASCII صحيحة. الهوست بيتحوّل punycode لو احتاج."""
    u = (u or "").strip()
    try:
        u.encode("ascii")
        return u
    except UnicodeEncodeError:
        pass
    p = urllib.parse.urlsplit(u)
    host = p.netloc
    try:
        host.encode("ascii")
    except UnicodeEncodeError:
        host = host.encode("idna").decode("ascii")
    return urllib.parse.urlunsplit((p.scheme, host, urllib.parse.quote(p.path, safe=_SAFE),
                                    urllib.parse.quote(p.query, safe=_SAFE), urllib.parse.quote(p.fragment, safe=_SAFE)))


def get(url, headers=None, timeout=15, data=None, ttl=DEFAULT_TTL, retries=1):
    """-> (text, final_url, ttl_للكاش). بدون كاش؛ الكاش في fetch_text."""
    h = {"Accept-Encoding": "gzip, deflate"}
    h.update(headers or {})
    url = _ascii_url(url)
    if h.get("Referer"):
        h["Referer"] = _ascii_url(h["Referer"])
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=data, headers=h)
            with safe_open(req, timeout=timeout) as r:
                text = _decode(read_limited(r), r.headers.get("Content-Encoding"))
                final = r.geturl()
            return text, final, ttl if data is None else 0
        except urllib.error.HTTPError as e:
            if e.code in (500, 502, 504) and attempt < retries:     # أعطال عابرة بس (403/429/503 معناها حجب: بنسيبها للي فوق)
                last = e
                time.sleep(0.4)
                continue
            raise
        except (socket.timeout, TimeoutError, ConnectionResetError, urllib.error.URLError) as e:
            reason = getattr(e, "reason", e)
            transient = isinstance(e, (socket.timeout, TimeoutError, ConnectionResetError)) or isinstance(reason, (socket.timeout, TimeoutError, ConnectionResetError))
            if transient and attempt < retries:
                last = e
                time.sleep(0.4)
                continue
            raise
    raise last  # pragma: no cover


def fetch_text(url, headers=None, timeout=15, data=None, ttl=DEFAULT_TTL, retries=1):
    """نفس get بس بيرجّع (text, final_url) وبيحط في الكاش لو مسموح. ده اللي بيستخدمه باقي الكود."""
    if data is None and ttl:
        hit = cache_get(url)
        if hit:
            return hit
    text, final, cache_ttl = get(url, headers, timeout, data, ttl, retries)
    if cache_ttl and data is None:
        cache_put(url, text, final, cache_ttl)
    return text, final
