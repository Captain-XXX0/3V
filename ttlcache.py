# -*- coding: utf-8 -*-
"""قاموس/مجموعة بانتهاء صلاحية. لازم لأن العامل بقى دايم: من غير TTL فشل اتصال لحظي كان هيفضل
يحجب الدومين لحد ما السيرفر يتقفل (قبل كده كل طلب كان بيبدأ عملية بايثون جديدة وبتنسى كل حاجة)."""
import threading, time


class TTLDict:
    def __init__(self, ttl=600, maxsize=2000):
        self.ttl, self.maxsize = ttl, maxsize
        self._d, self._lock = {}, threading.Lock()

    def _live(self, k):
        e = self._d.get(k)
        if e is None:
            return None
        if e[0] < time.time():
            self._d.pop(k, None)
            return None
        return e

    def __contains__(self, k):
        with self._lock:
            return self._live(k) is not None

    def __getitem__(self, k):
        with self._lock:
            e = self._live(k)
        if e is None:
            raise KeyError(k)
        return e[1]

    def get(self, k, default=None):
        with self._lock:
            e = self._live(k)
        return default if e is None else e[1]

    def __setitem__(self, k, v):
        with self._lock:
            if len(self._d) >= self.maxsize:
                now = time.time()
                for key in [x for x, e in self._d.items() if e[0] < now] or list(self._d)[: self.maxsize // 4]:
                    self._d.pop(key, None)
            self._d[k] = (time.time() + self.ttl, v)

    def add(self, k):                       # شكل set
        self[k] = True

    def clear(self):
        with self._lock:
            self._d.clear()
