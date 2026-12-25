"""Lanza N workers locales (procesos) y consume el bus midiendo el throughput. Sirve de 'learner nulo'."""
from __future__ import annotations
import argparse
import multiprocessing as mp
import os
import time

from .. import config
from .bus import LocalBus
from .checkpoints import CheckpointStore
from .matchmaker import Matchmaker
from .serde import loads
from .worker import SelfPlayWorker, worker_pool


def _entry(bus, ckpt_dir, pool_path, wid, stop, seed=0):
    mix = os.environ.get("VGC_MIX")        # "p_self,p_fsp,p_heur", p.ej. "0.2,0.1,0.7"
    mm = Matchmaker(*[float(x) for x in mix.split(",")], seed=seed * 100 + wid) if mix else None
    teams, archetypes = worker_pool(pool_path)
    SelfPlayWorker(bus, CheckpointStore(ckpt_dir), teams, worker_id=wid, seed=seed * 100_000 + wid, mm=mm,
                   archetypes=archetypes).run(stop=stop)


def spawn_workers(n, bus, ckpt_dir, pool_path, ctx, seed=0):
    stop = ctx.Event()
    procs = [ctx.Process(target=_entry, args=(bus, str(ckpt_dir), pool_path, i, stop, seed), daemon=True) for i in range(n)]
    for p in procs:
        p.start()
    return procs, stop


def measure(n_workers: int, seconds: float, ckpt_dir, pool_path) -> dict:
    ctx = mp.get_context("spawn")
    bus = LocalBus(256, ctx)
    procs, stop = spawn_workers(n_workers, bus, ckpt_dir, pool_path, ctx)
    time.sleep(6)                       # arranque de Node + importaciones; no cuenta
    t0, steps, trajs = time.time(), 0, 0
    while time.time() - t0 < seconds:
        for _, p in bus.consume(32, 200):
            t = loads(p)
            steps += len(t); trajs += 1
    dt = time.time() - t0
    stop.set()
    for p in procs:
        p.join(timeout=15)
        if p.is_alive():
            p.terminate()
    return {"workers": n_workers, "decisions_per_s": steps / dt, "trajectories_per_s": trajs / dt}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, nargs="+", default=[1, 2])
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--pool", default=str(config.pool_path()))
    a = ap.parse_args()
    base = None
    for n in a.workers:
        r = measure(n, a.seconds, config.CHECKPOINT_DIR / "_scaling", a.pool)
        base = base or r["decisions_per_s"]
        print(f"{n} workers: {r['decisions_per_s']:.0f} decisiones/s ({r['decisions_per_s']/base:.2f}x), {r['trajectories_per_s']:.1f} traj/s", flush=True)
