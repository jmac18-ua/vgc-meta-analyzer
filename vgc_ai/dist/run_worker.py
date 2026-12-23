"""Entrypoint de contenedor/proceso: un worker de self-play conectado a Redis Streams + checkpoints."""
from __future__ import annotations
import argparse
import logging
import os

from .. import config
from .bus import make_bus
from .checkpoints import make_store
from .worker import SelfPlayWorker, worker_pool


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pool", default=os.environ.get("VGC_POOL", str(config.POOL_PATH)))
    ap.add_argument("--worker-id", type=int, default=int(os.environ.get("WORKER_ID", os.environ.get("HOSTNAME", "0").split("-")[-1] if os.environ.get("HOSTNAME", "0").split("-")[-1].isdigit() else 0)))
    ap.add_argument("--bus", default="auto")
    ap.add_argument("--games", type=int, default=None)
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    teams, archetypes = worker_pool(a.pool)
    SelfPlayWorker(make_bus(a.bus), make_store(), teams, worker_id=a.worker_id, seed=a.worker_id, archetypes=archetypes).run(a.games)


if __name__ == "__main__":
    main()
