# -*- coding: utf-8 -*-
"""جسر بين Node ومحرك الاستخراج (scraper.py / engines.py / autoprobe.py).

وضعين:
  • عامل دايم  (python bridge.py --serve): كل سطر JSON على stdin أمر {"id":..., "cmd":...}.
    الردود أسطر JSON فيها نفس الـid:  progress | result | error.
    {"cancel": id} بيوقف الأمر الجاري بلطف (في أقرب نقطة فحص) من غير ما العامل يتقفل.
    العامل بيفضل شغّال: مفيش بدء بايثون في كل طلب، والمتصفح والكاش بيفضلوا مفتوحين بين الطلبات.
  • أمر واحد (python bridge.py): بيقرا أمر JSON واحد ويطبع ردوده ويخرج (للاختبار اليدوي).
"""
import sys, io, json, queue, threading

_out = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", line_buffering=True)
sys.stdout = sys.stderr                    # أي print عشوائي يروح للـstderr ومايبوّظش بروتوكول الأسطر
sys.stdin = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8")
_lock = threading.Lock()


def emit(o):
    with _lock:
        _out.write(json.dumps(o, ensure_ascii=False) + "\n")
        _out.flush()


import scraper  # noqa: E402


def handle(req, rid, cancelled):
    def out(o):
        o["id"] = rid
        emit(o)

    def progress(m):
        out({"type": "progress", "msg": m})

    cmd = req.get("cmd")
    scraper.set_config(req.get("cfg"))
    if cmd == "search":
        q = (req.get("q") or "").strip()
        import engines
        res = [engines.result_from_url(q)] if q.lower().startswith("http") else engines.search(q, req.get("flt") or "الكل")
        out({"type": "result", "data": res})
    elif cmd == "prepare":
        kind, data = scraper.prepare(req["result"], fast=req.get("fast", True), progress=progress, cancelled=cancelled)
        out({"type": "result", "kind": kind, "data": data})
    elif cmd == "extract":
        w = scraper.scrape_series(req["info"], req.get("seasons"), fast=req.get("fast", True), progress=progress, cancelled=cancelled)
        out({"type": "result", "kind": "work", "data": w})
    elif cmd == "browse":
        out({"type": "result", "data": scraper.browse(req.get("hub") or "all", req.get("flt") or "الكل", req.get("page") or 1, (req.get("custom") or "").strip())})
    elif cmd == "probe":
        import autoprobe
        if req.get("forget"):
            autoprobe.forget(req.get("base") or "")
        out({"type": "result", "data": autoprobe.probe_site(req.get("base") or scraper.SITE, progress=progress)})
    elif cmd == "ping":
        out({"type": "result", "data": scraper.ping_source()})
    elif cmd == "status":
        out({"type": "result", "data": {"browser": scraper.browser_available(), "engine": scraper.ENGINE}})
    elif cmd == "clear-cache":
        import net
        net.cache_clear()
        out({"type": "result", "data": {"ok": True}})
    else:
        out({"type": "error", "id": rid, "msg": "أمر غير معروف"})


def run_one(req, rid, cancelled):
    try:
        if cancelled():
            raise scraper.Cancelled()
        handle(req, rid, cancelled)
    except scraper.Cancelled:
        emit({"id": rid, "type": "error", "msg": "اتوقف", "cancelled": True})
    except Exception as e:                  # noqa: BLE001
        emit({"id": rid, "type": "error", "msg": str(e) or e.__class__.__name__})


def serve():
    jobs, cancels = queue.Queue(), {}

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                m = json.loads(line)
            except Exception:               # noqa: BLE001
                continue
            if "cancel" in m:
                ev = cancels.get(m["cancel"])
                if ev:
                    ev.set()
                continue
            ev = threading.Event()
            cancels[m.get("id")] = ev
            jobs.put((m, ev))
        jobs.put(None)

    threading.Thread(target=reader, daemon=True).start()
    for mod in ("engines", "autoprobe"):    # تسخين: الاستيراد دلوقتي بدل ما يتأخر أول طلب
        try:
            __import__(mod)
        except Exception:                   # noqa: BLE001
            pass
    emit({"type": "ready"})
    while True:
        item = jobs.get()
        if item is None:
            break
        m, ev = item
        rid = m.pop("id", None)
        try:
            run_one(m, rid, ev.is_set)
        finally:
            cancels.pop(rid, None)


if __name__ == "__main__":
    if "--serve" in sys.argv:
        serve()
    else:
        try:
            req = json.loads(sys.stdin.read())
            run_one(req, None, lambda: False)
        except Exception as e:              # noqa: BLE001
            emit({"type": "error", "msg": str(e)})
