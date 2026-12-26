"""Partidas simuladas de un profesor contra sí mismo, con etiquetas para el piloto. No carga PyTorch.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.simulate --teacher mcts --games 1000 --seed 2007

Con `cache` se guardan en bloques de SHARD partidas. Una ejecución interrumpida continúa donde quedó, dos procesos pueden
repartirse los bloques con `--part 0/2` y `--part 1/2`, y varias semillas de entrenamiento comparten las mismas partidas.
Cada bloque se identifica por reglamento, equipos, profesor, semilla, ruido, simulador y código que lo produce.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import time
from pathlib import Path

import numpy as np

from .. import config
from ..agents.heuristic import HeuristicAgent
from ..agents.mcts import MCTSAgent
from ..dist.serde import pack_masks
from ..memory import peak_mb
from ..sim.actions import N_ACT, random_action
from ..sim.battle import Battle, Bridge
from ..sim.obs import encode

KIND = {"preview": 0, "move": 1, "switch": 2}
SHARD = 125
CACHE = config.ROOT / "data" / "sim"


def collect(pool: list[str], n_games: int, seed: int, eps: float, teacher: str = "heuristic", iterations: int = 200):
    """Partidas del profesor contra sí mismo; estados con ruido ε, etiqueta = acción del profesor (como bc._collect).

    `mcts`: la búsqueda decide los turnos (iteraciones fijas: reproducible y sin depender del reloj); la selección
    de equipo y los cambios obligados los decide su heurística."""
    rng = np.random.default_rng(seed)
    bridge = Bridge()
    make = HeuristicAgent
    if teacher == "mcts":
        from ..data.store import Store
        store = Store(read_only=True)
        make = lambda k: MCTSAgent(k, iterations=iterations, store=store)
    experts = {"p1": make(seed), "p2": make(seed + 1)}
    rows = []
    for g in range(n_games):
        bt = Battle(bridge, pool[rng.integers(len(pool))], pool[rng.integers(len(pool))], seed=[seed, g, 1, 2])
        traj = {"p1": [], "p2": []}
        k = 0
        while not bt.ended and k < 120:
            acts = {}
            for s, m in bt.pending().items():
                obs, masks = encode(bt.tr[s])
                label = experts[s].act(bt.tr[s], obs, masks)
                lab = list(label) + [0, 0] if masks["kind"] != "preview" else list(label)
                traj[s].append([obs.astype(np.float16), pack_masks(masks), KIND[masks["kind"]], np.array(lab[:4], np.int16), 0.0])
                acts[s] = random_action(masks, rng) if rng.random() < eps else label
            bt.submit(acts)
            k += 1
        for s in ("p1", "p2"):
            z = 1.0 if bt.winner == s else -1.0 if bt.winner else 0.0
            n = len(traj[s])
            for i, r in enumerate(traj[s]):
                r[4] = z * 0.97 ** (n - 1 - i)
            rows += traj[s]
        bt.close()
    bridge.close()
    return rows

def from_sim(rows) -> dict:
    cols = list(zip(*rows))
    mask = np.stack(cols[1]).astype(np.float32)
    return {"obs": np.stack(cols[0]).astype(np.float32), "ma": mask[:, :N_ACT], "mb": mask[:, N_ACT:2 * N_ACT],
            "ctx": mask[:, 2 * N_ACT:2 * N_ACT + 1], "pick": mask[:, -6:], "kind": np.array(cols[2], np.int64),
            "act": np.stack(cols[3]).astype(np.int64), "ret": np.array(cols[4], np.float32)}

def team_pools(fmt: str) -> dict[str, list[str]]:
    """Equipos de la colección repartidos por huella: los mismos conjuntos en todos los ensayos."""
    from ..data.partitions import bucket, digest
    from ..data.validation import read_pool
    pools = {name: [] for name in ("train", "validation", "test")}
    for _, team in read_pool(str(config.pool_path(fmt))):
        pools[bucket(digest(sorted(team.split("]"))))].append(team)
    if not all(pools.values()):
        raise ValueError("Faltan equipos reservados")
    return pools


def source_hash() -> str:
    """Código que decide las jugadas y las observaciones. Los cambios de entrenamiento o evaluación no invalidan los bloques."""
    root, h = config.ROOT / "vgc_ai", hashlib.sha256()
    files = [*(root / "sim").rglob("*.py"), root / "agents" / "heuristic.py", root / "agents" / "mcts.py",
             root / "data" / "sets.py", config.SIM_DIR / "bridge.js"]
    for f in sorted(f for f in files if f.exists()):
        h.update(f.name.encode() + f.read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()


def shards(pool: list[str], games: int, seed: int, eps: float, teacher: str, iterations: int) -> list[tuple[str, int, int]]:
    """(huella, partidas, semilla) de cada bloque."""
    base = {"format": config.DEFAULT_FORMAT, "sim": config.rule(config.DEFAULT_FORMAT).get("sim"), "code": source_hash(),
            "pool": hashlib.sha256("\n".join(pool).encode()).hexdigest(), "teacher": teacher, "eps": eps,
            "iterations": iterations if teacher == "mcts" else None}
    out = []
    for i, start in enumerate(range(0, games, SHARD)):
        spec = dict(base, games=min(SHARD, games - start), seed=seed + 10 * i)   # el profesor usa seed y seed + 1
        out.append((hashlib.sha256(json.dumps(spec, sort_keys=True).encode()).hexdigest()[:24], spec["games"], spec["seed"]))
    return out


def simulated(pool: list[str], games: int, seed: int, eps: float, teacher: str = "heuristic", iterations: int = 200,
              cache: Path | None = None, part: tuple[int, int] = (0, 1), compact: bool = False, load: bool = True) -> dict:
    """Filas de `games` partidas. Sin `cache`, una sola tanda como hasta ahora. `compact` deja la observación en 16 bits.
    Sin `load` solo se guardan los bloques que falten."""
    if cache is None:
        return from_sim(collect(pool, games, seed, eps, teacher, iterations))
    cache.mkdir(parents=True, exist_ok=True)
    files = []
    for i, (key, n, s) in enumerate(shards(pool, games, seed, eps, teacher, iterations)):
        if i % part[1] != part[0]:
            continue
        file = cache / f"{teacher}-{key}.npz"
        if not file.exists():
            t0 = time.perf_counter()
            rows = from_sim(collect(pool, n, s, eps, teacher, iterations))
            tmp = cache / f"{key}.{os.getpid()}.tmp"
            with open(tmp, "wb") as f:
                np.savez(f, **{k: v.astype(np.float16) if k in ("obs", "ma", "mb", "ctx", "pick") else v for k, v in rows.items()})
            os.replace(tmp, file)
            print(json.dumps({"bloque": i, "partidas": n, "filas": len(rows["obs"]), "segundos": round(time.perf_counter() - t0, 1), "pico_mb": peak_mb()}), flush=True)
        files.append(file)
    if not load:
        return {}
    # Se reserva el total y se copia bloque a bloque: unirlos al final necesitaría el doble de memoria.
    sizes = []
    for file in files:
        with np.load(file) as z:
            sizes.append(len(z["act"]))
    out, at = {}, 0
    for file, n in zip(files, sizes):
        with np.load(file) as z:
            for k in z.files:
                v = z[k]
                if k not in out:
                    out[k] = np.empty((sum(sizes), *v.shape[1:]), v.dtype if v.dtype != np.float16 or (compact and k == "obs") else np.float32)
                out[k][at:at + n] = v
        at += n
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--teacher", choices=("heuristic", "mcts"), default="heuristic")
    ap.add_argument("--iterations", type=int, default=200)
    ap.add_argument("--games", type=int, required=True)
    ap.add_argument("--seed", type=int, required=True)
    ap.add_argument("--eps", type=float, default=.15)
    ap.add_argument("--part", default="0/1", help="bloques que hace este proceso, por ejemplo 0/2 y 1/2")
    ap.add_argument("--no-load", action="store_true", help="solo guardar los bloques, sin reunirlos en memoria al final")
    a = ap.parse_args()
    k, n = map(int, a.part.split("/"))
    config.require_sim(config.DEFAULT_FORMAT)
    if (config.ROOT / "data" / ".import").exists():
        raise SystemExit("El importador está en marcha. Espera a que termine.")
    d = simulated(team_pools(config.DEFAULT_FORMAT)["train"], a.games, a.seed, a.eps, a.teacher, a.iterations, CACHE, (k, n), compact=True, load=not a.no_load)
    print(json.dumps({"filas": len(d["obs"])} if d else {"parte": a.part, "terminada": True}))


if __name__ == "__main__":
    main()
