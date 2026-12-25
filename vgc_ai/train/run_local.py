"""Entrenamiento completo en un único host: red inicial -> (workers self-play + learner PPO).

Pensado para hardware modesto: pocos workers (por defecto 2) y sin Docker. La red inicial imita a la IA por reglas o,
con `--init`, es un piloto ya entrenado del mismo reglamento (37):

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.run_local --run mc-ppo --init checkpoints/pilot-…/pilot.pt

No exporta a ONNX ni cambia el rival de la aplicación. Escribe `checkpoints/<run>/` y `runs/<run>/`.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import logging
import multiprocessing as mp
import os
import time
from pathlib import Path

import torch

from .. import config
from ..dist.bus import LocalBus
from ..dist.checkpoints import CheckpointStore
from ..dist.launcher import spawn_workers
from .bc import collect, fit
from .model import PolicyValueNet
from .neural_agent import load_net
from .pilot import reservation
from .ppo import Learner, PPOConfig
from ..serve.compat import checkpoint_matches, fingerprint

log = logging.getLogger("run_local")


def starting_net(path: str | Path) -> tuple[PolicyValueNet, dict]:
    """Pesos de un piloto del mismo reglamento y vocabulario, con su procedencia. El optimizador empieza de cero."""
    path = Path(path)
    raw = path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    ck = torch.load(path, map_location="cpu", weights_only=True)
    if ck.get("format") != config.DEFAULT_FORMAT:
        raise ValueError(f"La red de partida es de {ck.get('format')}, no de {config.DEFAULT_FORMAT}")
    report = path.with_name("report.json")
    if report.exists() and json.loads(report.read_text("utf8")).get("sha256", sha) != sha:
        raise ValueError("Los pesos de partida no coinciden con su informe")
    problems = checkpoint_matches(ck["state"])
    if problems:
        raise ValueError("Vocabulario incompatible: " + "; ".join(problems))
    net = load_net(ck)
    if "observation" in ck and ck["observation"] != fingerprint(net.obs_version):
        raise ValueError("La red de partida usa otra observación o vocabulario")
    return net, {"phase": "init", "init": path.parent.name, "init_sha256": sha, "observation": fingerprint(net.obs_version)}


class Fallen:
    """Se activa si termina algún trabajador: seguir con menos cambiaría la mezcla y la velocidad sin avisar."""
    def __init__(self, procs):
        self.procs = procs

    def is_set(self) -> bool:
        return any(not p.is_alive() for p in self.procs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="run1")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--bc-games", type=int, default=400)
    ap.add_argument("--bc-epochs", type=int, default=12)
    ap.add_argument("--updates", type=int, default=60)
    ap.add_argument("--batch-steps", type=int, default=3072)
    ap.add_argument("--pool", default=str(config.pool_path()), help="por defecto, la colección del reglamento")
    ap.add_argument("--init", help="pilot.pt del que partir, en vez de imitar a la IA por reglas")
    ap.add_argument("--mix", help="autojuego,versiones anteriores,IA por reglas. Por ejemplo 0.3,0.1,0.6")
    ap.add_argument("--lr", type=float, default=PPOConfig.lr)
    ap.add_argument("--entropy-updates", type=int, help="actualizaciones en las que baja la entropía, contando las anteriores a una reanudación")
    ap.add_argument("--keep", type=int, default=30, help="versiones que se conservan")
    ap.add_argument("--resume", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    torch.manual_seed(0)
    ck_dir = config.CHECKPOINT_DIR / a.run
    ckpts = CheckpointStore(ck_dir, keep=a.keep)
    resume = a.resume and ckpts.latest_version() is not None
    if ckpts.versions() and not resume:      # empezar de cero encima mezclaría y podaría versiones
        ap.error(f"el run '{a.run}' ya tiene checkpoints en {ck_dir}: " +
                 ("falta un latest.json legible" if a.resume else "usa --resume para continuarlo u otro --run"))
    if a.mix:
        os.environ["VGC_MIX"] = a.mix            # la leen los workers (dist/launcher.py)
    with reservation(config.ROOT):
        train(a, ckpts, ck_dir, resume)


def train(a, ckpts: CheckpointStore, ck_dir: Path, resume: bool) -> None:
    from ..data.validation import read_pool
    read_pool(a.pool)
    if resume:
        ck = ckpts.load()
        net = load_net(ck); version = ck["version"]
    elif a.init:
        net, meta = starting_net(a.init)
        version = 1
        ckpts.save(net.state_dict(), version, meta)
        log.info("red de partida: %s", meta["init"])
    else:
        net = PolicyValueNet()
        t0 = time.time()
        data = collect(a.pool, a.bc_games, procs=max(a.workers, 2))
        log.info("BC dataset: %d decisiones en %.0fs", len(data["obs"]), time.time() - t0)
        log.info("BC: %s", fit(net, data, a.bc_epochs))
        version = 1
        ckpts.save(net.state_dict(), version, {"phase": "bc", "observation": fingerprint()})
    folder = config.ROOT / "runs" / a.run
    folder.mkdir(parents=True, exist_ok=True)
    with open(folder / "ejecuciones.jsonl", "a", encoding="utf8") as f:      # con qué ajustes se hizo cada tramo
        f.write(json.dumps({"desde": version, "ts": time.time(), "formato": config.DEFAULT_FORMAT, "mezcla": os.environ.get("VGC_MIX"), **vars(a)}, ensure_ascii=False) + "\n")
    ctx = mp.get_context("spawn")
    bus = LocalBus(256, ctx)
    # La semilla depende de la versión: al reanudar, los workers no repiten los equipos y sorteos del primer tramo.
    procs, stop = spawn_workers(a.workers, bus, ck_dir, a.pool, ctx, seed=version - 1)
    learner = Learner(net, bus, ckpts, PPOConfig(batch_steps=a.batch_steps, lr=a.lr), log_path=folder / "metrics.jsonl", version=version)
    if resume:
        learner.restore(ck.get("meta"))
    try:
        fallen = Fallen(procs)
        learner.run(a.updates, stop=fallen, horizon=a.entropy_updates)
        if fallen.is_set():
            raise SystemExit(f"Un trabajador terminó antes de tiempo. La versión {learner.version} está guardada: continúa con --resume.")
    finally:
        stop.set()
        for p in procs:
            p.join(timeout=10)
            if p.is_alive():
                p.terminate()


if __name__ == "__main__":
    main()
