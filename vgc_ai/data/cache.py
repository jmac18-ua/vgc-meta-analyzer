"""Caché de consultas calientes: Redis si REDIS_URL está definida, si no LRU con TTL en proceso."""
from __future__ import annotations
import json
import time
from collections import OrderedDict
from typing import Any

from .. import config


class MemoryCache:
    def __init__(self, maxsize: int = 4096, ttl: float = 3600.0):
        self.maxsize, self.ttl = maxsize, ttl
        self._d: OrderedDict[str, tuple[float, Any]] = OrderedDict()
        self.hits = self.misses = 0

    def get(self, key: str):
        item = self._d.get(key)
        if item and item[0] > time.monotonic():
            self._d.move_to_end(key)
            self.hits += 1
            return item[1]
        self._d.pop(key, None)
        self.misses += 1
        return None

    def set(self, key: str, value: Any) -> None:
        self._d[key] = (time.monotonic() + self.ttl, value)
        self._d.move_to_end(key)
        while len(self._d) > self.maxsize:
            self._d.popitem(last=False)

    def clear(self) -> None:
        self._d.clear()


class RedisCache:  # pragma: no cover - requiere Redis
    def __init__(self, url: str, ttl: int = 3600):
        import redis
        self.r, self.ttl = redis.Redis.from_url(url), ttl

    def get(self, key: str):
        v = self.r.get("vgc:" + key)
        return json.loads(v) if v else None

    def set(self, key: str, value: Any) -> None:
        self.r.setex("vgc:" + key, self.ttl, json.dumps(value))

    def clear(self) -> None:
        for k in self.r.scan_iter("vgc:*"):
            self.r.delete(k)


def make_cache():
    return RedisCache(config.REDIS_URL) if config.REDIS_URL else MemoryCache()
