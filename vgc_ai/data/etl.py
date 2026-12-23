"""Worker ETL: descarga el Chaos JSON mensual de Smogon, lo normaliza y regenera el pool de equipos."""
from __future__ import annotations
import argparse
import json
import logging
import time
import urllib.error
import urllib.request

from .. import config
from .store import Store
from .teams import generate_pool

log = logging.getLogger("etl")


def chaos_url(fmt: str, cutoff: int, month: str) -> str:
    return f"{config.SMOGON_STATS_URL}/{month}/chaos/{fmt}-{cutoff}.json"


def fetch(url: str, retries: int = 4) -> dict:
    for i in range(retries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "vgc-ai-etl"}), timeout=60) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError) as e:
            if isinstance(e, urllib.error.HTTPError) and e.code == 404:
                raise
            log.warning("fetch %s falló (%s); reintento %d", url, e, i + 1)
            time.sleep(2 ** i)
    raise RuntimeError(f"no se pudo descargar {url}")


def latest_month(fmt: str, cutoff: int, lookback: int = 6) -> str | None:
    """Busca hacia atrás el mes más reciente que contenga el formato."""
    t = time.gmtime()
    y, m = t.tm_year, t.tm_mon
    for _ in range(lookback):
        month = f"{y}-{m:02d}"
        try:
            req = urllib.request.Request(chaos_url(fmt, cutoff, month), method="HEAD", headers={"User-Agent": "vgc-ai-etl"})
            urllib.request.urlopen(req, timeout=30).close()
            return month
        except urllib.error.URLError:
            m -= 1
            if m == 0:
                y, m = y - 1, 12
    return None


def export_pool(store: Store, sid: int, path) -> None:
    """Exporta el pool a JSON para workers sin acceso a la base de datos."""
    from pathlib import Path
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    from tempfile import NamedTemporaryFile
    from .validation import validate
    payload = dict(store.snapshot(sid), source="smogon", teams=store.load_pool(sid))
    validate([packed for _, packed in payload["teams"]], payload["format"])
    with NamedTemporaryFile("w", dir=Path(path).parent, delete=False, encoding="utf8") as f:
        json.dump(payload, f)
    Path(f.name).replace(path)


def run(store: Store, fmt: str, cutoff: int, month: str | None = None, file: str | None = None, pool_size: int = 200) -> int:
    month = month or config.DEFAULT_MONTH
    if pool_size:
        config.require_build(fmt)
    if file:
        chaos = json.load(open(file, encoding="utf8"))
        month = month or "local"
    else:
        month = month or latest_month(fmt, cutoff)
        if not month:
            raise RuntimeError("no hay estadísticas disponibles para ese formato")
        chaos = fetch(chaos_url(fmt, cutoff, month))
    sid = store.ingest_chaos(chaos, fmt, cutoff, month)
    if pool_size:
        store.save_pool(sid, generate_pool(store, sid, pool_size))
        export_pool(store, sid, config.pool_path(fmt))
    log.info("snapshot %d (%s %s, %d batallas) ingerido; pool=%d", sid, fmt, month, chaos["info"].get("number of battles", 0), pool_size)
    return sid


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--format", default=config.DEFAULT_FORMAT)
    ap.add_argument("--cutoff", type=int, default=config.DEFAULT_CUTOFF)
    ap.add_argument("--month")
    ap.add_argument("--file", help="Chaos JSON local (modo offline)")
    ap.add_argument("--pool", type=int, default=200)
    ap.add_argument("--watch", type=int, metavar="HORAS", help="repetir cada N horas (modo worker/cron)")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    store = Store()
    while True:
        try:
            run(store, a.format, a.cutoff, a.month, a.file, a.pool)
        except Exception:
            log.exception("ETL fallido")
            if not a.watch:
                raise
        if not a.watch:
            break
        time.sleep(a.watch * 3600)


if __name__ == "__main__":
    main()
