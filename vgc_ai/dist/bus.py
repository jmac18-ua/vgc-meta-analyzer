"""Bus de experiencias desacoplado entre workers (CPU) y learner (GPU).

* RedisStreamBus : Redis Streams con grupo de consumidores, ACK y tope de longitud (backpressure).
* LocalBus       : cola multiproceso con límite (misma interfaz) para un único host sin Redis.
"""
from __future__ import annotations
import multiprocessing as mp
import queue
import time

from .. import config


class LocalBus:
    def __init__(self, maxsize: int = 512, ctx=None):
        self.q = (ctx or mp).Queue(maxsize)

    def publish(self, payload: bytes, timeout: float = 5.0) -> bool:
        try:
            self.q.put(payload, timeout=timeout)    # bloquea si está lleno => backpressure
            return True
        except queue.Full:
            return False

    def consume(self, count: int = 16, block_ms: int = 500) -> list[tuple[str, bytes]]:
        out, deadline = [], time.monotonic() + block_ms / 1000
        while len(out) < count:
            try:
                out.append(("", self.q.get(timeout=max(0.0, deadline - time.monotonic()))))
            except queue.Empty:
                break
        return out

    def ack(self, ids) -> None:
        pass

    def lag(self) -> int:
        try:
            return self.q.qsize()
        except NotImplementedError:   # macOS
            return -1


class RedisStreamBus:
    STREAM, GROUP = "vgc:experience", "learners"

    def __init__(self, url: str | None = None, consumer: str = "learner-0", maxlen: int = 5000, client=None):
        if client is None:
            import redis
            client = redis.Redis.from_url(url or config.REDIS_URL or "redis://localhost:6379/0")
        self.r, self.consumer, self.maxlen = client, consumer, maxlen
        try:
            self.r.xgroup_create(self.STREAM, self.GROUP, id="0", mkstream=True)
        except Exception as e:   # BUSYGROUP: ya existe
            if "BUSYGROUP" not in str(e):
                raise

    def publish(self, payload: bytes, timeout: float = 5.0) -> bool:
        deadline = time.monotonic() + timeout
        while self.r.xlen(self.STREAM) >= self.maxlen:    # el learner va por detrás: frenar al worker
            if time.monotonic() > deadline:
                return False
            time.sleep(0.05)
        self.r.xadd(self.STREAM, {b"d": payload}, maxlen=self.maxlen * 2, approximate=True)
        return True

    def consume(self, count: int = 16, block_ms: int = 500) -> list[tuple[str, bytes]]:
        res = self.r.xreadgroup(self.GROUP, self.consumer, {self.STREAM: ">"}, count=count, block=block_ms)
        out = []
        for _, msgs in res or []:
            for mid, fields in msgs:
                out.append((mid.decode() if isinstance(mid, bytes) else mid, fields[b"d"] if b"d" in fields else fields["d"]))
        return out

    def ack(self, ids) -> None:
        ids = [i for i in ids if i]
        if ids:
            self.r.xack(self.STREAM, self.GROUP, *ids)
            self.r.xdel(self.STREAM, *ids)     # los mensajes consumidos no se reutilizan (on-policy)

    def lag(self) -> int:
        return int(self.r.xlen(self.STREAM))


def make_bus(kind: str = "auto", **kw):
    if kind == "redis" or (kind == "auto" and config.REDIS_URL):
        return RedisStreamBus(**kw)
    return LocalBus(**kw)
