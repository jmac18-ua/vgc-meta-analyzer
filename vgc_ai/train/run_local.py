"""Entrenamiento completo en un único host: BC -> (workers self-play + learner PPO) -> evaluación.

Pensado para hardware modesto: pocos workers (por defecto 2) y sin Docker.
"""
from __future__ import annotations
import argparse
import logging
import multiprocessing as mp
import time

import torch

from .. import config
from ..dist.bus import LocalBus
from ..dist.checkpoints import CheckpointStore
from ..dist.launcher import spawn_workers
from .bc import collect, fit
from .model import PolicyValueNet
from .neural_agent import load_net
from .ppo import Learner, PPOConfig
from ..serve.compat import fingerprint

log = logging.getLogger("run_local")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="run1")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--bc-games", type=int, default=400)
    ap.add_argument("--bc-epochs", type=int, default=12)
    ap.add_argument("--updates", type=int, default=60)
    ap.add_argument("--batch-steps", type=int, default=3072)
    ap.add_argument("--pool", default=str(config.POOL_PATH))
    ap.add_argument("--resume", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    torch.manual_seed(0)
    ck_dir = config.CHECKPOINT_DIR / a.run
    ckpts = CheckpointStore(ck_dir)
    resume = a.resume and ckpts.latest_version() is not None
    if ckpts.versions() and not resume:      # empezar de cero encima mezclaría y podaría versiones
        ap.error(f"el run '{a.run}' ya tiene checkpoints en {ck_dir}: " +
                 ("falta un latest.json legible" if a.resume else "usa --resume para continuarlo u otro --run"))
    from ..data.validation import read_pool
    read_pool(a.pool)
    net = PolicyValueNet()
    version = 0
    if resume:
        ck = ckpts.load()
        net = load_net(ck); version = ck["version"]
    else:
        t0 = time.time()
        data = collect(a.pool, a.bc_games, procs=max(a.workers, 2))
        log.info("BC dataset: %d decisiones en %.0fs", len(data["obs"]), time.time() - t0)
        log.info("BC: %s", fit(net, data, a.bc_epochs))
        version = 1
        ckpts.save(net.state_dict(), version, {"phase": "bc", "observation": fingerprint()})
    ctx = mp.get_context("spawn")
    bus = LocalBus(256, ctx)
    procs, stop = spawn_workers(a.workers, bus, ck_dir, a.pool, ctx)
    learner = Learner(net, bus, ckpts, PPOConfig(batch_steps=a.batch_steps), log_path=config.ROOT / "runs" / a.run / "metrics.jsonl", version=version)
    if resume:
        learner.restore(ck.get("meta"))
    try:
        learner.run(a.updates)
    finally:
        stop.set()
        for p in procs:
            p.join(timeout=10)
            if p.is_alive():
                p.terminate()


if __name__ == "__main__":
    main()
