# -*- coding: utf-8 -*-
"""
scraper.py - محرك الويب اسكرابينج لمواقع الأفلام والمسلسلات والأنمي (مستخرج من برنامج MyList).

الوظيفة: بحث -> بيانات العمل (بوستر/قصة/أبطال/تقييم...) -> مواسم -> حلقات -> سيرفرات التشغيل.
مفيش هنا قائمة أعمال ولا حفظ ولا تصدير SQL ولا إضافة دفعات؛ بس الاسكرابينج.

الاستخدام الأساسي من الكود:
    import scraper
    import engines; results = engines.search("الكبير اوي")
    work    = scraper.scrape_work(results[0], progress=print)
"""
import json, os, re, sys, uuid, threading, urllib.parse, urllib.request, io, html
from datetime import datetime

DEFAULT_BASE = "https://topcinemaa.vip"
SITE = DEFAULT_BASE
ENGINE = "topcinema"      # اسم المحرك (شوف engines.ENGINES)
WORKERS = 12
CHECK_SERVERS = True   # فحص السيرفرات واستبعاد الميت/المحجوب/المقيّد وقت الاستخراج

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/155 Safari/537.36"

STOP=set("مسلسل المسلسل فيلم مشاهده مشاهدة وتحميل تحميل اون اونلاين كامل كامله كاملة مترجم مدبلج مدبلجة hd full online الحلقة الحلقه حلقة الموسم موسم مترجمة مدبلج".split())


def _host(): return urllib.parse.urlparse(SITE).netloc.lower()
def _root_host():
    parts=_host().split(":")[0].split("."); return ".".join(parts[-2:]) if len(parts)>1 else _host()
def _same_site(u):
    try: n=urllib.parse.urlparse(u).netloc.lower()
    except Exception: return False
    return bool(n) and (n==_host() or n.split(":")[0].endswith(_root_host()))

def set_config(cfg=None):
    """إعدادات الاستخراج من الواجهة: engine = محاكي الاستخراج (auto = حسب دومين الرابط)، base = رابط الموقع، ua، workers."""
    global SITE, UA, WORKERS, ENGINE, _http_text, CHECK_SERVERS
    cfg=cfg or {}
    base=(cfg.get("base") or "").strip().rstrip("/")
    eng=(cfg.get("engine") or "auto").strip().lower()
    try:
        import engines
        if eng in ("","auto") or eng not in engines.ENGINES: eng=engines.detect_engine(base)
        if not base: base=engines.ENGINES[eng]["base"]
    except Exception:
        engines=None
        if eng in ("","auto"): eng="topcinema"
    if base:
        if not re.match(r"^https?://",base,re.I): base="https://"+base
        SITE=base
    else: SITE=DEFAULT_BASE
    ENGINE=eng
    # كل المحاكيات بتستخدم جالب الصفحات بتاع engines (فيه fallback للمتصفح لو الموقع حاجب)
    _http_text = engines.fetch if engines else _http_text_plain
    CHECK_SERVERS = str(cfg.get("check", "1")).lower() not in ("0", "false", "no", "")
    if (cfg.get("ua") or "").strip(): UA=cfg["ua"].strip()
    try: WORKERS=max(1,min(32,int(cfg.get("workers") or 12)))
    except Exception: WORKERS=12

def ping_source():
    import time
    t=time.time(); html,final=_http_text(SITE+"/",timeout=12)
    m=re.search(r"<title[^>]*>(.*?)</title>",html or "",re.I|re.S)
    return {"ok":True,"final":final,"title":strip_html(m.group(1)) if m else "","ms":int((time.time()-t)*1000),"bytes":len(html or "")}


class _PosterCache:
    def __init__(self): self.data={}

_POSTER_CACHE=_PosterCache()

def _http_text_plain(url,timeout=15):
    import net
    return net.fetch_text(url,{"User-Agent":UA,"Accept-Language":"ar,en;q=0.8","Referer":SITE+"/"},timeout)

_http_text=_http_text_plain

def _abs(href,base=None): return urllib.parse.urljoin(base or (SITE+"/"),href or "").strip()

def strip_html(s):
    s=re.sub(r"<script\b[^>]*>.*?</script>"," ",s or "",flags=re.I|re.S); s=re.sub(r"<style\b[^>]*>.*?</style>"," ",s,flags=re.I|re.S)
    return re.sub(r"\s+"," ",re.sub(r"<[^>]+>"," ",s)).strip()

def norm(s):
    s=urllib.parse.unquote(strip_html(s or "")); s=re.sub(r"[\u200e\u200f\ufeff]", "", s); s=re.sub(r"[\u064B-\u065F\u0670\u0640]", "", s)
    s=s.translate(str.maketrans({"أ":"ا","إ":"ا","آ":"ا","ٱ":"ا","ى":"ي","ؤ":"و","ئ":"ي",
        "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
        "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9"}))
    s=re.sub(r"[^\w\u0600-\u06ff]+"," ",s,flags=re.UNICODE); return re.sub(r"\s+"," ",s).strip().lower()

def tokens(s): return [x for x in norm(s).split() if x not in STOP and not x.isdigit()]

def score(q,t):
    qn,tn=norm(q),norm(t)
    if not qn or not tn:return 0
    if qn==tn:return 100
    qt=tokens(q); tt=set(tokens(t));
    if qt and all(x in tt for x in qt): return 94
    if qn in tn:return 88
    m=sum(x in tt for x in qt)
    return 60*m/max(1,len(qt)) if m else 0

def _episode_no(t):
    txt=norm(t or "")
    for p in (r"(?:الحلقة|حلقة)\s*(\d+)", r"episode\s*(\d+)", r"ep\.?\s*(\d+)"):
        m=re.search(p,txt,re.I)
        if m:return int(m.group(1))
    ordinals={
        "الاولي":1,"الاولى":1,"الاول":1,"اول":1,"أولى":1,"اولي":1,
        "الثانيه":2,"الثانية":2,"الثاني":2,"ثاني":2,
        "الثالثه":3,"الثالثة":3,"الثالث":3,"ثالث":3,
        "الرابعه":4,"الرابعة":4,"الرابع":4,"رابع":4,
        "الخامسه":5,"الخامسة":5,"الخامس":5,"خامس":5,
        "السادسه":6,"السادسة":6,"السادس":6,"سادس":6,
        "السابعه":7,"السابعة":7,"السابع":7,"سابع":7,
        "الثامنه":8,"الثامنة":8,"الثامن":8,"ثامن":8,
        "التاسعه":9,"التاسعة":9,"التاسع":9,"تاسع":9,
        "العاشره":10,"العاشرة":10,"العاشر":10,"عاشر":10,
        "الحادي عشر":11,"الحادية عشر":11,"الحاديه عشر":11,
        "الثاني عشر":12,"الثانية عشر":12,
        "الثالث عشر":13,"الثالثة عشر":13,
        "الرابع عشر":14,"الرابعة عشر":14,
        "الخامس عشر":15,"الخامسة عشر":15,
        "السادس عشر":16,"السادسة عشر":16,
        "السابع عشر":17,"السابعة عشر":17,
        "الثامن عشر":18,"الثامنة عشر":18,
        "التاسع عشر":19,"التاسعة عشر":19,
        "العشرون":20,"العشرين":20,
    }
    m=re.search(r"(?:الحلقة|حلقة|episode|ep\.?)\s+([^\s|,()]+(?:\s+عشر)?)",txt,re.I)
    if m:
        tok=m.group(1).strip()
        if tok in ordinals:return ordinals[tok]
    return None

def _season_no_from_title(t):
    """استخرج رقم الموسم من عنوان الحلقة إن كان مذكورًا؛ وإلا أعد None.

    مهم: عدم وجود رقم للموسم لا يعني أن الحلقة من الموسم الأول.
    هذا التفريق يسمح لخوارزمية التجميع باكتشاف انتقالات مثل 1..15 ثم 1..15
    في صفحات المواقع التي تجمع كل المواسم في صفحة واحدة.
    """
    txt=norm(t or "")
    # صيغ صريحة: الموسم 2 / الجزء 2 / Season 2.
    n=_arabic_number(txt)
    if n and 1 <= n <= 30:
        return n
    # صيغ الموقع الشائعة: "الكبير أوي 6 الحلقة 1" / "اللعبة 4 الحلقة 1".
    m=re.search(r'(?:^|\s)(\d{1,2})\s+(?:الحلقة|حلقة|episode|ep)\b',txt,re.I)
    if m:
        n=int(m.group(1))
        if 1 <= n <= 30:
            return n
    return None

def _year(t):
    m=re.search(r"\b(19\d{2}|20\d{2})\b",t or ""); return m.group(1) if m else ""

def _arabic_number(text):
    words={
        "الاول":1,"الأول":1,"اول":1,"أول":1,"الثاني":2,"الثانية":2,"الثانى":2,"ثاني":2,
        "الثالث":3,"الثالثة":3,"ثالث":3,"الرابع":4,"الرابعة":4,"رابع":4,"الخامس":5,"الخامسة":5,"خامس":5,
        "السادس":6,"السادسة":6,"سادس":6,"السابع":7,"السابعة":7,"سابع":7,"الثامن":8,"الثامنة":8,"ثامن":8,
        "التاسع":9,"التاسعة":9,"تاسع":9,"العاشر":10,"العاشرة":10,"عاشر":10,"الحادي عشر":11,"الحادية عشر":11,
        "الثاني عشر":12,"الثالث عشر":13,"الرابع عشر":14,"الخامس عشر":15,"السادس عشر":16,"السابع عشر":17,
        "الثامن عشر":18,"التاسع عشر":19,"العشرون":20}
    n=norm(text or "")
    m=re.search(r'(?:الموسم|موسم|الجزء|جزء|season|s)\s*(\d{1,2})',n,re.I)
    if m:return int(m.group(1))
    for w,v in sorted(words.items(),key=lambda x:-len(x[0])):
        if re.search(r'(?:الموسم|موسم|الجزء|جزء)\s+'+re.escape(norm(w))+r'\b',n):return v
    return None

def _verified_image_url(url, timeout=7):
    """تحقق فعلي من أن الرابط يرجع صورة سليمة، مع التعامل مع صور كبيرة/ملفوفة."""
    if not url or not re.match(r'^https?://', url, re.I):
        return False
    try:
        req=urllib.request.Request(
            __import__("net")._ascii_url(url),
            headers={
                "User-Agent":UA,
                "Accept":"image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
                "Referer":SITE+"/"
            }
        )
        with __import__("net").safe_open(req, timeout=timeout) as r:
            ct=(r.headers.get('content-type') or '').lower().split(';',1)[0].strip()
            data=r.read(4*1024*1024)
            if len(data) < 64:
                return False
            looks_image = ct.startswith('image/') or data[:8] == b'\x89PNG\r\n\x1a\n' or data[:3] == b'\xff\xd8\xff' or data[:4] == b'RIFF'
            if not looks_image:
                return False
            try:
                from PIL import Image
                im=Image.open(io.BytesIO(data))
                im.verify()
            except Exception:
                if not ct.startswith('image/'):
                    return False
            return True
    except Exception:
        return False

def _tag_attrs(tag):
    attrs={}
    for m in re.finditer(r'([:\w-]+)\s*=\s*["\']([^"\']+)["\']', tag or '', re.I|re.S):
        attrs[m.group(1).lower()]=html.unescape(m.group(2).strip())
    return attrs

def _split_srcset(value):
    out=[]
    for part in (value or '').split(','):
        part=part.strip()
        if not part: continue
        u=part.split()[0].strip()
        if u: out.append(u)
    return out

def _poster_candidates_from_html(html_text, page_url):
    """استخرج كل الصور المحتملة مهما اختلف ترتيب خصائص الـmeta/img."""
    cands=[]
    def add(u,priority=9):
        u=_abs(html.unescape(urllib.parse.unquote(u or '')),page_url)
        if not u or not re.match(r'^https?://',u,re.I): return
        if u.lower().startswith(('data:','blob:')): return
        low=u.lower()
        if 'no-thumbnail' in low or ('logo' in low and '/uploads/thumbs/' not in low): return
        cands.append((priority,u))
    for m in re.finditer(r'<meta\b[^>]*>',html_text or '',re.I|re.S):
        attrs=_tag_attrs(m.group(0))
        prop=(attrs.get('property') or attrs.get('name') or attrs.get('itemprop') or '').lower()
        if prop in ('og:image','og:image:url','twitter:image','twitter:image:src','image'):
            add(attrs.get('content',''),0)
    for m in re.finditer(r'"image"\s*:\s*(?:\[\s*)?["\']([^"\']+)',html_text or '',re.I|re.S):
        add(m.group(1),1)
    for m in re.finditer(r'<img\b[^>]*>',html_text or '',re.I|re.S):
        attrs=_tag_attrs(m.group(0))
        for key in ('data-src','data-original','data-lazy-src','data-url','src','content'):
            if attrs.get(key): add(attrs[key],2 if key!='src' else 3)
        for key in ('srcset','data-srcset'):
            for u in _split_srcset(attrs.get(key,'')): add(u,3)
    for m in re.finditer(r'<source\b[^>]*>',html_text or '',re.I|re.S):
        attrs=_tag_attrs(m.group(0))
        for key in ('src','srcset','data-srcset'):
            vals=_split_srcset(attrs.get(key,'')) if 'set' in key else [attrs.get(key,'')]
            for u in vals: add(u,4)
    uniq=[]; seen=set()
    for pr,u in sorted(cands,key=lambda x:(x[0], 0 if '/uploads/thumbs/' in x[1].lower() else 1, len(x[1]))):
        if u in seen: continue
        seen.add(u); uniq.append(u)
    return uniq[:60]

def _browser_verified_poster(page_url, timeout_ms=12000):
    """Fallback: افتح صفحة العمل بمتصفح حقيقي وخذ صورة أثبت المتصفح أنها loaded."""
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        return ''
    exe=None
    if os.name=='nt':
        for pth in (
            os.path.expandvars(r'%PROGRAMFILES%\\Google\\Chrome\\Application\\chrome.exe'),
            os.path.expandvars(r'%PROGRAMFILES(x86)%\\Google\\Chrome\\Application\\chrome.exe'),
            os.path.expandvars(r'%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe'),
            os.path.expandvars(r'%PROGRAMFILES%\\Microsoft\\Edge\\Application\\msedge.exe')
        ):
            if os.path.exists(pth): exe=pth; break
    try:
        with sync_playwright() as pw:
            b=_launch_chromium(pw)
            page=b.new_page(viewport={"width":1280,"height":900}, user_agent=UA)
            page.route("**/*", __import__("net").playwright_guard)
            page.goto(page_url, wait_until='domcontentloaded', timeout=timeout_ms)
            try: page.wait_for_load_state('networkidle', timeout=min(3500, timeout_ms))
            except Exception: page.wait_for_timeout(500)
            imgs=page.eval_on_selector_all(
                'img',
                "els=>els.map(i=>({src:i.currentSrc||i.src||i.getAttribute('data-src')||i.getAttribute('data-original')||'',w:i.naturalWidth||0,h:i.naturalHeight||0,alt:i.alt||'',cls:i.className||''})).filter(x=>x.src&&x.w>0&&x.h>0)"
            )
            b.close()
            def rank(x):
                u=(x.get('src') or '').lower()
                bad=('no-thumbnail' in u or ('logo' in u and '/uploads/thumbs/' not in u))
                poster_bonus=0 if '/uploads/thumbs/' in u else 1
                area=-(int(x.get('w') or 0)*int(x.get('h') or 0))
                return (1 if bad else 0, poster_bonus, area)
            for x in sorted(imgs,key=rank):
                u=x.get('src') or ''
                low=u.lower()
                if not re.match(r'^https?://',u,re.I): continue
                if 'no-thumbnail' in low: continue
                if 'logo' in low and '/uploads/thumbs/' not in low: continue
                return u
    except Exception:
        return ''
    return ''

def _http_json(url, timeout=8):
    try:
        raw,_=_http_text(url,timeout=timeout)
        return json.loads(raw)
    except Exception:
        return None

def _wiki_search_images(title, year=''):
    """ابحث عن صفحة مطابقة في ويكيبيديا العربية/الإنجليزية ثم خذ PageImage الموثقة."""
    title=clean_title(title)
    if not title:
        return []
    out=[]
    queries=[]
    base=title
    if year:
        queries.extend([f'{base} {year}', base])
    else:
        queries.append(base)
    seen_pages=set()
    for lang in ('ar','en'):
        api=f'https://{lang}.wikipedia.org/w/api.php'
        for qx in queries:
            params={
                'action':'query','format':'json','formatversion':2,'list':'search',
                'srsearch':qx,'srnamespace':0,'srlimit':5
            }
            u=api+'?'+urllib.parse.urlencode(params)
            data=_http_json(u,timeout=7)
            for hit in (data or {}).get('query',{}).get('search',[]) or []:
                pt=strip_html(hit.get('title',''))
                if not pt or pt in seen_pages: continue
                sc=score(title,pt)
                if sc<72: continue
                seen_pages.add(pt)
                pu=api+'?'+urllib.parse.urlencode({
                    'action':'query','format':'json','formatversion':2,'prop':'pageimages',
                    'piprop':'original|name','pilicense':'any','titles':pt
                })
                pdata=_http_json(pu,timeout=7)
                for pg in (pdata or {}).get('query',{}).get('pages',[]) or []:
                    img=(pg.get('original') or {}).get('source','')
                    if not img: continue
                    thumb=(pg.get('thumbnail') or {}).get('source','')
                    cand=img or thumb
                    if _verified_image_url(cand,timeout=6):
                        out.append((cand, f'Wikipedia {lang}', sc, pt))
    out.sort(key=lambda x:(-x[2], 0 if x[1]=='Wikipedia ar' else 1))
    return out[:6]

def _commons_search_images(title, year=''):
    """ابحث في ويكيميديا كومنز عن ملف متوافق بالاسم والوصف، ثم تحقق من الصورة فعليًا."""
    title=clean_title(title)
    if not title: return []
    api='https://commons.wikimedia.org/w/api.php'
    queries=[f'"{title}" poster {year}'.strip(), f'"{title}" film poster'.strip(), title]
    out=[]; seen=set()
    for qx in queries:
        data=_http_json(api+'?'+urllib.parse.urlencode({
            'action':'query','format':'json','formatversion':2,'generator':'search',
            'gsrsearch':qx,'gsrnamespace':6,'gsrlimit':6,
            'prop':'imageinfo','iiprop':'url|mime|size|extmetadata','iiurlwidth':1000
        }),timeout=8)
        pages=(data or {}).get('query',{}).get('pages',[]) or []
        for pg in pages:
            pt=strip_html(pg.get('title','').removeprefix('File:'))
            if not pt or pt in seen: continue
            sc=score(title,pt)
            # Require a meaningful title match; don't accept generic unrelated images.
            if sc<60: continue
            seen.add(pt)
            ii=(pg.get('imageinfo') or [None])[0] or {}
            mime=(ii.get('mime') or '').lower()
            u=ii.get('thumburl') or ii.get('url') or ''
            if not u or not mime.startswith('image/'): continue
            if _verified_image_url(u,timeout=6):
                out.append((u,'Wikimedia Commons',sc,pt))
    out.sort(key=lambda x:-x[2])
    return out[:6]

def _title_from_page(url):
    try:
        html_text,_=_http_text(url,timeout=7)
        h=re.search(r'<h1[^>]*>(.*?)</h1>',html_text,re.I|re.S)
        if h:
            t=clean_title(strip_html(h.group(1)))
            if t:return t
        m=re.search(r'<title[^>]*>(.*?)</title>',html_text,re.I|re.S)
        if m:return clean_title(strip_html(m.group(1)))
    except Exception: pass
    return ''

def _external_poster_fallback(title, year='', page_url=''):
    """مصادر خارجية متعددة مع مطابقة اسم + تحقق فعلي من الصورة."""
    title=clean_title(title) or _title_from_page(page_url)
    key=_normalized_title_key(title)+'|'+str(year or '')
    # Cache only successful external lookups; failures are retried later because web sources change.
    cache=getattr(_POSTER_CACHE,'data',None)
    if cache is not None and key in cache:
        c=cache[key]
        return c[0],c[1]
    candidates=[]
    try: candidates.extend(_wiki_search_images(title,year))
    except Exception: pass
    if not candidates:
        try: candidates.extend(_commons_search_images(title,year))
        except Exception: pass
    if candidates:
        u,source,confidence,_=sorted(candidates,key=lambda x:(-x[2], 0 if x[1].startswith('Wikipedia') else 1))[0]
        if cache is not None:
            cache[key]=(u,source)
        return u,source
    return '', ''

def _extract_poster(url, title='', year=''):
    """خذ بوستر من صفحة المصدر أولًا، ثم مصادر عامة متعددة عند الحاجة."""
    title=clean_title(title)
    try:
        html_text,_=_http_text(url,timeout=9)
    except Exception:
        html_text=''
    candidates=_poster_candidates_from_html(html_text,url)
    # Test only the best few candidates; this avoids the old 60×15s worst case.
    for u in candidates[:8]:
        if _verified_image_url(u,timeout=6):
            return u
    bu=_browser_verified_poster(url,timeout_ms=10000)
    if bu:
        return bu
    ext,source=_external_poster_fallback(title,year,url)
    return ext

def _poster_for_result(result):
    r=result or {}
    title=r.get('title','')
    year=r.get('year','')
    u=_extract_poster(r.get('ext_id',''),title,year)
    if u:
        source='Site'
        # Identify known external sources by URL.
        low=u.lower()
        if 'wikipedia.org' in low: source='Wikipedia'
        elif 'wikimedia.org' in low or 'upload.wikimedia.org' in low: source='Wikimedia Commons'
        return u,source
    return '', ''

def _normalized_title_key(title):
    n=norm(title)
    n=re.sub(r'\b(19\d{2}|20\d{2})\b',' ',n)
    return re.sub(r'\s+',' ',n).strip()

def _jsonld_blocks(html_text):
    blocks=[]
    for m in re.finditer(r'<script\b[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',html_text or '',re.I|re.S):
        raw=html.unescape(m.group(1)).strip()
        try:
            blocks.append(json.loads(raw))
        except Exception:
            try:
                cleaned=re.sub(r',\s*([}\]])',r'\1',raw)
                blocks.append(json.loads(cleaned))
            except Exception:
                pass
    return blocks

def _flatten_jsonld(obj):
    if isinstance(obj,dict):
        yield obj
        for v in obj.values():
            yield from _flatten_jsonld(v)
    elif isinstance(obj,list):
        for v in obj:
            yield from _flatten_jsonld(v)

def _extract_actors_from_text(plain):
    txt=plain or ''
    m=re.search(r'(?:أبطال|ابطال)\s+(?:فيلم|مسلسل)?[^:]{0,100}[:：]?\s*(.{0,550})',txt,re.I|re.S)
    if not m: return []
    part=m.group(1)
    part=re.split(r'(?:قصة|مدة العرض|مشاهدة|تحميل|تفاصيل|التصنيف)\b',part,maxsplit=1,flags=re.I)[0]
    part=part.replace(' - ',',').replace('–',',').replace('—',',')
    names=[]
    for x in re.split(r'\s*[,،|]\s*',part):
        x=re.sub(r'^[•·*]+|[•·*]+$','',x).strip()
        if not x or len(x)>70: continue
        if norm(x) in {'ابطال','أبطال','بطولة','فيلم','مسلسل'}: continue
        if x not in names: names.append(x)
    return names[:12]

def extract_metadata(page_url, fallback_title='', fallback_year=''):
    """اقرأ السنة/تاريخ النشر/الأبطال/القصة من صفحة العمل نفسها."""
    meta={"title":clean_title(fallback_title),"year":str(fallback_year or ''),"release_date":str(fallback_year or ''),"actors":[],"overview":"","rating":"","language":"","trailer":"","backdrop":""}
    if not page_url: return meta
    try:
        html_text,_=_http_text(page_url,timeout=18)
    except Exception:
        return meta
    plain=strip_html(html_text)
    h=re.search(r'<h1[^>]*>(.*?)</h1>',html_text or '',re.I|re.S)
    if h:
        ht=clean_title(strip_html(h.group(1)))
        if ht: meta['title']=ht
    years=[]
    if meta['year']: years.append(str(meta['year']))
    years += re.findall(r'(?<!\d)(19\d{2}|20\d{2})(?!\d)',plain)
    if years:
        uniq=[]
        for y in years:
            if y not in uniq: uniq.append(y)
        meta['year']=uniq[0]
        if not meta['release_date']: meta['release_date']=uniq[0]
    for block in _jsonld_blocks(html_text):
        for obj in _flatten_jsonld(block):
            dp=obj.get('datePublished') or obj.get('uploadDate') or obj.get('dateCreated')
            if isinstance(dp,str) and dp[:4].isdigit():
                meta['release_date']=dp
                meta['year']=dp[:4]
            acts=obj.get('actor') or obj.get('actors')
            if isinstance(acts,dict): acts=[acts]
            if isinstance(acts,list):
                for a in acts:
                    name=a.get('name') if isinstance(a,dict) else str(a or '')
                    if name and name not in meta['actors']: meta['actors'].append(name)
            desc=obj.get('description')
            if isinstance(desc,str) and len(desc)>40 and not meta['overview']:
                meta['overview']=desc.strip()
    if not meta['actors']:
        meta['actors']=_extract_actors_from_text(plain)
    # إضافات اختيارية: التقييم/اللغة/الخلفية/التريلر. كلها best-effort ولا تفشل العمل.
    for block in _jsonld_blocks(html_text):
        for obj in _flatten_jsonld(block):
            rv=obj.get("aggregateRating") or obj.get("rating")
            if isinstance(rv,dict): rv=rv.get("ratingValue")
            if rv and not meta["rating"]: meta["rating"]=str(rv)
            lang=obj.get("inLanguage") or obj.get("language")
            if isinstance(lang,dict): lang=lang.get("name") or lang.get("@id")
            if lang and not meta["language"]: meta["language"]=str(lang)
            img=obj.get("image")
            if isinstance(img,list): img=img[0] if img else ""
            if isinstance(img,dict): img=img.get("url") or img.get("contentUrl")
            if img and not meta["backdrop"]: meta["backdrop"]=str(img)
            for k in ("trailer","trailerUrl"):
                tv=obj.get(k)
                if isinstance(tv,dict): tv=tv.get("url")
                if tv and not meta["trailer"]: meta["trailer"]=str(tv)
    if not meta["backdrop"]:
        cands=_poster_candidates_from_html(html_text,page_url)
        if cands: meta["backdrop"]=sorted(cands,key=lambda x:x[0])[0][1]
    if not meta["trailer"]:
        for u in _extract_urls_from_text(html_text):
            if re.search(r"(youtube\.com/watch|youtu\.be/|youtube\.com/embed/|vimeo\.com/)",u,re.I):
                meta["trailer"]=u; break
    if not meta["rating"]:
        m=re.search(r'(?:التقييم|تقييم|rating)\s*[:：-]?\s*(\d+(?:\.\d+)?)',plain,re.I)
        if m: meta["rating"]=m.group(1)
    if not meta["language"]:
        m=re.search(r'(?:اللغة|اللغه|language)\s*[:：-]?\s*([^|،,]{2,30})',plain,re.I)
        if m: meta["language"]=m.group(1).strip()
    return meta

def verified_poster(result):
    u,_=_poster_for_result(result or {})
    return u

def clean_title(title, wtype=None):
    """اسم عرض نظيف للمستخدم: بدون فيلم/مسلسل/السنة/جودة أو كلمات التحميل."""
    raw=strip_html(title or "").strip()
    if not raw:
        return ""
    raw=re.sub(r"\b(?:full|hd|fhd|web[- ]?dl|webrip|bluray|dvd|online)\b", " ", raw, flags=re.I)
    raw=re.sub(r"(?:اون\s*لاين|مشاهدة|مشاهده|تحميل|تنزيل|كامل|كاملة|كامله|مترجم|مترجمة|مدبلج|مدبلجة)", " ", raw, flags=re.I)
    raw=re.sub(r"(?:فيلم|مسلسل)\s*[:：-]?", " ", raw, count=1, flags=re.I)
    raw=re.sub(r"(?<!\d)[0-9٠-٩]{4}(?!\d)", " ", raw)
    raw=re.sub(r"\s+[-|]+\s+", " - ", raw)
    raw=re.sub(r"\s+", " ", raw).strip(" -:：")
    return raw

def result_label(r):
    typ="فيلم" if r["type"]=="movie" else "مسلسل"; x=r["title"]
    if r.get("year"):x+=f" ({r['year']})"
    return x+"  •  "+typ

def match_filter(r,flt):
    if flt=="الكل":return True
    if flt=="أفلام":return r["type"]=="movie"
    if flt=="مسلسلات":return r["type"]=="series"
    return r.get("category")==flt


















_EXE_CACHE = []

def _browser_exe():
    if not _EXE_CACHE:
        _EXE_CACHE.append(_find_browser_exe())
    return _EXE_CACHE[0]

def _launch_chromium(pw):
    """تشغيل Chromium بنفس الطريقة من كل مكان (كان مكرر 8 مرات): Chrome/Edge المثبّت لو موجود، وإلا بتاع Playwright."""
    exe = _browser_exe()
    kw = dict(headless=True, args=["--disable-blink-features=AutomationControlled", "--no-default-browser-check"], ignore_default_args=["--enable-automation"])
    return pw.chromium.launch(executable_path=exe, **kw) if exe else pw.chromium.launch(**kw)

def _find_browser_exe():
    if os.name=="nt":
        for p in (os.path.expandvars(r"%PROGRAMFILES%\Google\Chrome\Application\chrome.exe"),os.path.expandvars(r"%PROGRAMFILES(x86)%\Google\Chrome\Application\chrome.exe"),os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),os.path.expandvars(r"%PROGRAMFILES%\Microsoft\Edge\Application\msedge.exe"),os.path.expandvars(r"%PROGRAMFILES(x86)%\Microsoft\Edge\Application\msedge.exe")):
            if os.path.exists(p):return p
    return None

def _is_media(u):
    x=(u or "").lower();return any(z in x for z in (".m3u8",".mp4",".webm",".mpd"))

def _is_bad(u):
    x=(u or "").lower()
    return any(z in x for z in ("download","facebook.com/watch","google.com/search","login","register","ads.","doubleclick","googlesyndication"))

def _looks_player_url(u, allow_external_page=False):
    if not u or not re.match(r"^https?://",u,re.I): return False
    if "schema.org" in (urllib.parse.urlparse(u).netloc.lower() + urllib.parse.urlparse(u).path.lower()): return False
    p=urllib.parse.urlparse(u); host=p.netloc.lower(); path=(p.path+"?"+p.query).lower()
    if _same_site(u): return False
    if _is_bad(u): return False
    # Media files and well-known embed/player URLs are always accepted.
    if _is_media(u) or any(k in path for k in ("embed","player","iframe","video","stream","play/","/e/","/v/")):
        return True
    if "dailymotion.com/embed/" in path or "youtube.com/embed/" in path:
        return True
    # A generic external page is NOT accepted as the final answer by default.
    # It is only a candidate while we are following a server click.
    return bool(allow_external_page)

def _extract_urls_from_text(txt):
    out=[]; seen=set()
    if not txt: return out
    # Handles plain URLs and escaped URLs inside JS/HTML attributes.
    for raw in re.findall(r'https?://[^\"\'<>\\\s]+', txt, re.I):
        u=raw.rstrip('.,);]')
        if u not in seen:
            seen.add(u); out.append(u)
    return out

def _dom_urls(page):
    vals=page.eval_on_selector_all(
        "iframe,video,video source,embed,[data-src],[data-url],[data-embed],[data-player],[data-video],[data-file],a[href]",
        """els=>els.flatMap(e=>[e.src,e.currentSrc,e.href,e.getAttribute('src'),e.getAttribute('data-src'),e.getAttribute('data-url'),e.getAttribute('data-embed'),e.getAttribute('data-player'),e.getAttribute('data-video'),e.getAttribute('data-file')]).filter(Boolean)"""
    )
    return list(dict.fromkeys(vals))

def _page_candidate_urls(page):
    vals=[]
    try: vals += _dom_urls(page)
    except Exception: pass
    try:
        content=page.content()
        vals += [u for u in _extract_urls_from_text(content) if "schema.org" not in u.lower()]
        # JSON-LD commonly contains the actual media in VideoObject.contentUrl/embedUrl.
        try:
            import json as _json
            scripts=page.locator("script[type=\"application/ld+json\"]").all_inner_texts()
            for raw in scripts:
                try:
                    obj=_json.loads(raw)
                    stack=obj if isinstance(obj,list) else [obj]
                    while stack:
                        x=stack.pop()
                        if isinstance(x,dict):
                            for k in ("contentUrl","embedUrl","videoUrl","url"):
                                v=x.get(k)
                                if isinstance(v,str) and v.startswith("http") and "schema.org" not in v.lower(): vals.append(v)
                            for v in x.values():
                                if isinstance(v,(dict,list)): stack.append(v)
                        elif isinstance(x,list): stack.extend(x)
                except Exception: continue
        except Exception: pass
    except Exception: pass
    # Read common JS player variables. This catches sites that inject the iframe only after load.
    try:
        vals += page.evaluate("""() => {
            const out=[];
            const keys=['src','file','url','video','videoUrl','video_url','embed','embedUrl','player','playerUrl','stream','streamUrl'];
            for (const k of keys) {
                try { if (window[k] && typeof window[k]==='string') out.push(window[k]); } catch(e) {}
            }
            return out;
        }""") or []
    except Exception: pass
    return list(dict.fromkeys([u for u in vals if isinstance(u,str) and "schema.org" not in u.lower()]))

def _follow_player(start_url,context,depth=0,seen=None):
    """Follow a server/intermediate page until an actual embed/media URL is found."""
    seen=seen or set()
    if depth>5 or not start_url or start_url in seen:return ""
    seen.add(start_url)
    page=context.new_page(); network=[]
    def resp(r):
        u=r.url; ct=(r.headers.get("content-type") or "").lower()
        if _is_media(u) or "video/" in ct or "mpegurl" in ct or "dash+xml" in ct:
            network.append(u)
    page.on("response",resp)
    try:
        page.goto(start_url,wait_until="domcontentloaded",timeout=25000)
        page.wait_for_timeout(1800)
        # Direct DOM / source / network evidence.
        for u in _page_candidate_urls(page)+network:
            if _looks_player_url(u): return u
        # Inspect all frames, including nested frames.
        for fr in page.frames:
            try:
                fu=fr.url
                if _looks_player_url(fu): return fu
                vals=fr.eval_on_selector_all("iframe,video,video source,embed", "els=>els.flatMap(e=>[e.src,e.currentSrc,e.getAttribute('src'),e.getAttribute('data-src')]).filter(Boolean)")
                for u in vals:
                    if _looks_player_url(u): return u
            except Exception: pass
        # Click likely server/player controls. If a click navigates to a generic external page,
        # follow that page instead of accepting it as the final link.
        els=page.locator("a,button,[role=button],input[type=button],input[type=submit]")
        n=min(els.count(),180)
        for i in range(n):
            try:
                el=els.nth(i)
                txt=(el.inner_text(timeout=300) or el.get_attribute('value') or "").strip().lower()
                href=el.get_attribute("href") or ""
                cls=(el.get_attribute("class") or "").lower()
                ident=(txt+" "+href+" "+cls).lower()
                if any(z in ident for z in ("download","تحميل","تنزيل","facebook.com/sharer","twitter.com/intent","whatsapp.com")):continue
                likely=any(z in ident for z in ("سيرفر","مشاهدة","watch","server","player","فيديو","video","مشغل","مشاهده","play","dailymotion","google drive","youtube"))
                if not likely and not _looks_player_url(href):continue
                old=page.url
                poppage=None
                try:
                    with page.expect_popup(timeout=900) as pop:
                        el.click(timeout=1200)
                    poppage=pop.value
                    poppage.wait_for_timeout(1500)
                    # Inspect popup directly first.
                    for u in _page_candidate_urls(poppage):
                        if _looks_player_url(u):
                            return u
                    if _looks_player_url(poppage.url): return poppage.url
                    got=_follow_player(poppage.url,context,depth+1,seen)
                    if got:return got
                except Exception:
                    try: el.click(timeout=1200)
                    except Exception: continue
                    page.wait_for_timeout(1300)
                    for u in _page_candidate_urls(page)+network:
                        if _looks_player_url(u): return u
                    if page.url != old:
                        got=_follow_player(page.url,context,depth+1,seen)
                        if got:return got
                finally:
                    try:
                        if poppage: poppage.close()
                    except Exception: pass
            except Exception: continue
        # If this page itself has a stable player-like URL, accept it.
        if _looks_player_url(start_url): return start_url
    except Exception:
        pass
    finally:
        try: page.close()
        except Exception: pass
    return ""



def extract_urls(txt):
    return _extract_urls_from_text(txt)


# =====================================================================
# أجزاء اتصلحت/اتضافت في النسخة المستقلة
# =====================================================================




# =====================================================================
# المسلسل كامل: تحويل نتائج "الحلقات" لصفحة المسلسل الأصلية (كل المواسم)
# =====================================================================
def _series_base_title(title):
    """اسم المسلسل بدون الموسم/الحلقة/مترجمة/HD."""
    t = clean_title(title, "series")
    t = re.split(r"\s*(?:الموسم|موسم|الجزء|جزء|الحلقة|الحلقه|حلقة|season|episode)\b", t, maxsplit=1, flags=re.I)[0]
    return t.strip(" -:|")










def new_episode(n, title="", link="", servers=None):
    """حلقة/فيلم. السيرفرات اللي اتستخرجت بس؛ مفيش سيرفر وهمي بيتحط بدل صفحة الموقع."""
    return {"number": n, "title": title, "link": link,
            "servers": servers if isinstance(servers, list) else []}


class Cancelled(Exception):
    pass


def _check(cancelled):
    if callable(cancelled) and cancelled():
        raise Cancelled()


def _say(progress, msg):
    if callable(progress):
        try: progress(msg)
        except Exception: pass


def _group_episodes(rows):
    """rows: [(season_no, ep_no, title, page_url, servers)] -> قائمة مواسم مرتبة وبدون تكرار."""
    grouped = {}
    for sn, n, t, u, ss in rows:
        if not u:
            continue
        grouped.setdefault(sn, []).append(new_episode(n or 0, t, u, ss))
    out = []
    for sn in sorted(grouped):
        eps = grouped[sn]
        eps.sort(key=lambda e: ((_episode_no(e.get("title", "")) or 999999), e.get("title", ""), e.get("link", "")))
        seen = set(); clean = []
        for e in eps:
            sig = e.get("link") or ""
            if not sig or sig in seen:
                continue
            seen.add(sig)
            e["number"] = len(clean) + 1
            clean.append(e)
        if clean:
            out.append({"number": sn, "episodes": clean})
    return out


def _resolve_any(u, ctx=None, browser=False):
    """سيرفرات حلقة/فيلم حسب المحاكي المختار."""
    import engines
    return _servers_list(engines.resolve_servers(u, use_browser=browser))


def _servers_list(urls):
    if CHECK_SERVERS:
        try:
            import autoprobe
            urls = autoprobe.filter_alive(urls)       # شيل الميت/المحجوب/المقيّد
        except Exception: pass
    return [{"name": "Server %d" % (i + 1), "url": u} for i, u in enumerate(urls)]




def _build_work(r, meta, poster, poster_source, seasons):
    eps = [e for s in seasons for e in s.get("episodes", [])]
    return {
        "title": clean_title(meta.get("title") or r.get("title", ""), r.get("type")),
        "type": r.get("type", ""),
        "category": r.get("category", ""),
        "year": meta.get("year") or r.get("year", ""),
        "release_date": meta.get("release_date") or r.get("year", ""),
        "overview": meta.get("overview", ""),
        "actors": meta.get("actors", []),
        "rating": meta.get("rating", ""),
        "language": meta.get("language", ""),
        "trailer": meta.get("trailer", ""),
        "backdrop": meta.get("backdrop", ""),
        "alt_title": meta.get("alt_title", ""),
        "studio": meta.get("studio", ""),
        "genres": meta.get("genres", ""),
        "classification": meta.get("classification", ""),
        "duration": meta.get("duration", ""),
        "cast": meta.get("cast", []),
        "poster": poster,
        "poster_source": poster_source if poster else "",
        "source_url": r.get("ext_id", ""),
        "scraped_at": datetime.now().isoformat(timespec="seconds"),
        "stats": {"seasons": len(seasons), "episodes": len(eps),
                  "episodes_with_servers": sum(1 for e in eps if e.get("servers")),
                  "servers_total": sum(len(e.get("servers", [])) for e in eps)},
        "seasons": seasons,
    }


def _meta_and_poster(r):
    url = r.get("ext_id", "")
    if True:
        # ووردبريس: قارئ مخصص بيطلّع كل حقل في خانته (الاسم/التصنيفات/المدة/الكاست/البانر...)
        try:
            import engines
            meta = engines.wp_metadata(url, r.get("title", ""), r.get("year", ""))
            poster = meta.get("poster", "")
            if poster:
                return meta, poster, (engines.ENGINES.get(ENGINE) or {}).get("label", "")
            p2, s2 = _poster_for_result({**r, **{k: v for k, v in meta.items() if k in ("title", "year") and v}})
            return meta, p2, s2
        except Exception:
            pass
    meta = extract_metadata(url, r.get("title", ""), r.get("year", ""))
    poster, src = "", ""
    try:
        poster, src = _poster_for_result({**r, **{k: v for k, v in meta.items() if k in ("title", "year") and v}})
    except Exception:
        pass
    return meta, poster, src


def _resolve_episode_rows(rows, fast=True, progress=None, cancelled=None, max_workers=None):
    """rows: [(season_no, ep_no, title, page_url)] -> {(season_no, page_url): [servers]}.
    1) كل الحلقات بالتوازي بـHTTP (سريع).
    2) لو fast=False: الحلقات اللي ملهاش سيرفرات بس بتتفحص بالمتصفح (أدق)."""
    from concurrent.futures import ThreadPoolExecutor, as_completed
    out = {}
    total = len(rows)
    if not total:
        return out

    def resolve(row):
        sn, _n, _t, u = row
        try: return (sn, u), _resolve_any(u)
        except Exception: return (sn, u), []

    ex = ThreadPoolExecutor(max_workers=max_workers or WORKERS)
    try:
        futs = [ex.submit(resolve, row) for row in rows]
        done = 0
        for f in as_completed(futs):
            try:
                k, ss = f.result(); out[k] = ss
            except Exception:
                pass
            done += 1
            _say(progress, "سيرفرات الحلقات: %d / %d" % (done, total))
            _check(cancelled)
    finally:
        ex.shutdown(wait=False, cancel_futures=True)

    if not fast:
        missing = [row for row in rows if len(out.get((row[0], row[3])) or []) < 2]
        for i, row in enumerate(missing, 1):
            _check(cancelled)
            try: ss = _resolve_any(row[3], browser=True)
            except Cancelled: raise
            except Exception: ss = []
            if ss and len(ss) > len(out.get((row[0], row[3])) or []): out[(row[0], row[3])] = ss
            _say(progress, "فحص بالمتصفح للحلقات الناقصة: %d / %d" % (i, len(missing)))
    return out




def scrape_series(info, season_numbers=None, fast=True, progress=None, cancelled=None):
    """مرحلة 2: استخراج سيرفرات المواسم المختارة بس (season_numbers=None يعني المسلسل كله)."""
    wanted = None if season_numbers is None else set(season_numbers)
    chosen = [s for s in info.get("seasons", []) if wanted is None or s["number"] in wanted]
    rows = [(s["number"], e["number"], e["title"], e["link"]) for s in chosen for e in s["episodes"]]
    _say(progress, "استخراج السيرفرات لـ %d موسم / %d حلقة..." % (len(chosen), len(rows)))
    got = _resolve_episode_rows(rows, fast=fast, progress=progress, cancelled=cancelled)
    seasons = []
    for s in chosen:
        eps = [dict(e, servers=got.get((s["number"], e["link"]), [])) for e in s["episodes"]]
        seasons.append({"number": s["number"], "episodes": eps})
    return _build_work(info["result"], info["meta"], info["poster"], info["poster_source"], seasons)


def prepare(r, fast=True, progress=None, cancelled=None):
    """نقطة الدخول للواجهة.
    مسلسل ليه صفحة كاملة -> ("series", info)  [اختار المواسم بعدها]
    فيلم / حلقة منفردة     -> ("work", work)   [استخراج مباشر]"""
    import engines
    return engines.prepare(r, fast=fast, progress=progress, cancelled=cancelled)


def scrape_work(r, fast=True, progress=None, cancelled=None):
    """استخراج كامل بدون اختيار: فيلم/حلقة منفردة، أو المسلسل كله لو ليه صفحة كاملة."""
    kind, data = prepare(r, fast=fast, progress=progress, cancelled=cancelled)
    return data if kind == "work" else scrape_series(data, None, fast, progress, cancelled)


def browser_available():
    """هل Playwright متسطّب؟ (مطلوب بس لتتبع أزرار المواسم والسيرفرات اللي بتتبني بجافاسكربت)."""
    try:
        import playwright.sync_api  # noqa: F401
        return True
    except Exception:
        return False


# =====================================================================
# تصفح الموقع (Browse): كروت (اسم + صورة مصغرة) لكل أعمال قسم/هب بدون بحث
# =====================================================================
BROWSE_HUBS = ("arabic", "eng", "anime", "cartoon")
# (النوع، المسار، عدد الصفحات، الهب — None = يتحدد من اسم العمل)


def hub_of_title(title):
    t = norm(title)
    if re.match(r"^(?:مشاهدة\s+)?(?:مسلسل\s+)?انمي\b", t) or re.match(r"^(?:مشاهدة\s+)?(?:فيلم\s+)?انمي\b", t): return "anime"
    if re.match(r"^(?:مشاهدة\s+)?(?:مسلسل\s+|فيلم\s+)?كرتون\b", t): return "cartoon"
    return "eng" if len(re.findall(r"[A-Za-z]", title or "")) >= 3 else "arabic"


_IMG_ATTRS = ("data-echo", "data-echo-background", "data-src", "data-lazy-src", "data-original", "data-lazy", "data-img", "data-srcset", "srcset", "src")
_PLACEHOLDER = re.compile(r"(?:^data:|blank|placeholder|loading|loader|spacer|pixel|lazy|lzld|echo-|1x1|transparent|no-?image|default)", re.I)
_IMG_EXT = re.compile(r"\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)", re.I)


def _tag_img(tag):
    """أفضل رابط صورة من وسم <img> واحد: بنفضّل data-* (الحقيقية) وبنتخطى الصور البديلة (echo-lzld / loading / blank)."""
    for a in _IMG_ATTRS:
        m = re.search(r'(?<![\w-])' + re.escape(a) + r'\s*=\s*["\']([^"\']+)["\']', tag, re.I)
        if not m: continue
        v = html.unescape(m.group(1)).strip()
        if "srcset" in a: v = v.split(",")[0].strip().split(" ")[0]
        if v and not _PLACEHOLDER.search(v): return v
    # احتياطي: أي خاصية data-* تانية قيمتها رابط صورة حقيقي
    for m in re.finditer(r'(?<![\w-])data-[\w-]+\s*=\s*["\']([^"\']+)["\']', tag, re.I):
        v = html.unescape(m.group(1)).strip()
        if _IMG_EXT.search(v) and not _PLACEHOLDER.search(v): return v
    return ""


def _first_img(chunk, last=False):
    cands = [_tag_img(m.group(0)) for m in re.finditer(r"<img\b[^>]*>", chunk or "", re.I)]
    cands = [c for c in cands if c]
    if not cands:
        cands = [html.unescape(m.group(1)).strip() for m in re.finditer(r"url\(\s*[\"\']?([^\"\')]+)", chunk or "", re.I)]
        cands = [c for c in cands if c and not _PLACEHOLDER.search(c)]
    return (cands[-1] if last else cands[0]) if cands else ""






def browse(hub="all", flt="الكل", page=1, custom="", want=12, max_steps=4):
    """بيجمع صفحات متتالية لحد ما يطلع عدد كفاية (الفلترة بالهب ممكن تفضّي صفحات). بيرجّع {items, page(الجاي), more}."""
    page = max(1, int(page or 1)); items, seen, more = [], set(), True
    for _ in range(max_steps):
        part, more = _eng_browse(hub, flt, page, custom)
        page += 1
        for r in part:
            if r["ext_id"] not in seen: seen.add(r["ext_id"]); items.append(r)
        if len(items) >= want or not more: break
    return {"items": items, "page": page, "more": bool(more)}


def _eng_browse(hub, flt, page, custom):
    import engines
    return engines.browse(hub, flt, page, custom)



set_config({})
