"""Piloto de entrenamiento por imitación para un reglamento de Champions (VGC_FORMAT), corto y reproducible.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.pilot --real datos.jsonl --manifest datos.jsonl.split.json --games 0

Datos
- Simuladas: partidas del agente heurístico (estados con ruido ε, etiqueta = acción del heurístico, como train/bc.py).
  Entrenamiento y evaluación son partidas distintas: semillas independientes (`--seed` y `--seed + 50000`).
- Reales: `vgc-replay/1` de A convertidas con data/replays.py. Se dividen por serie (`splitGroup`): todas las
  partidas de una serie BO3 caen del mismo lado. Las acciones desconocidas (-1) no cuentan en la pérdida.

Medidas: precisión top-1 por hueco y de líderes, NLL, elecciones rechazadas por Showdown, memoria, latencia por
decisión y partidas contra el heurístico con lados alternados. Escribe solo en `--out` (por defecto
checkpoints/pilot-<formato>-<fecha>); no toca models/ ni ningún modelo existente.

Coordinación con A (docs/datos-v1.md): no arranca si existe data/.import (importador en marcha) y reserva
data/.training mientras dura; la reserva se retira al terminar, también si falla.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import time
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from .. import config
from ..agents.heuristic import HeuristicAgent
from ..data import replays
from ..memory import peak_mb, rss_mb
from ..sim.actions import N_ACT, random_action
from ..sim.battle import Battle, Bridge
from ..sim.obs import OBS_DIMS, OBS_VERSION, encode
from .model import NEG, PolicyValueNet, cond_mask_b
from .neural_agent import NeuralAgent, load_net
from .simulate import CACHE, KIND, simulated, team_pools

log = logging.getLogger("pilot")


@contextmanager
def reservation(root: Path):
    busy, mine = root / "data" / ".import", root / "data" / ".training"
    if busy.exists():
        raise SystemExit(f"El importador de A está en marcha ({busy}). Espera a que termine.")
    if mine.exists():
        raise SystemExit(f"Ya hay un entrenamiento reservado ({mine}).")
    mine.mkdir(parents=True)
    if busy.exists():
        mine.rmdir()
        raise SystemExit("El importador arrancó durante la reserva")
    (mine / "owner.json").write_text(json.dumps({"by": "pilot", "task": "pilot", "pid": os.getpid(), "since": time.time(),
                                                 "format": config.DEFAULT_FORMAT}), encoding="utf8")
    try:
        yield
    finally:
        for f in mine.iterdir():
            f.unlink()
        mine.rmdir()


# ---- datos ---------------------------------------------------------------------
def from_decisions(ds) -> dict:
    z35, z1, z6 = np.zeros(N_ACT, np.float32), np.zeros(1, np.float32), np.zeros(6, np.float32)
    return {"obs": np.stack([d.obs for d in ds]).astype(np.float32),
            "ma": np.stack([d.masks.get("a", z35) for d in ds]).astype(np.float32),
            "mb": np.stack([d.masks.get("b", z35) for d in ds]).astype(np.float32),
            "ctx": np.stack([d.masks.get("ctx", z1) for d in ds]).astype(np.float32),
            "pick": np.stack([d.masks.get("pick", z6) for d in ds]).astype(np.float32),
            "kind": np.array([KIND[d.kind] for d in ds], np.int64),
            "act": np.array([(d.label + [-1] * 4)[:4] if d.kind == "preview" else d.label + [-1, -1] for d in ds], np.int64),
            "ret": np.array([d.result for d in ds], np.float32)}


def compacted(d: dict, on: bool) -> dict:
    return dict(d, obs=d["obs"].astype(np.float16)) if on else d


def cat(parts: list[dict]) -> dict:
    parts = [p for p in parts if p and len(p["obs"])]
    return {k: np.concatenate([p[k] for p in parts]) for k in parts[0]} if parts else {}


class Joined:
    """Dos fuentes que se leen como una sola. Equivale a unirlas, sin necesitar memoria para la copia."""
    def __init__(self, a, b):
        self.a, self.b = torch.from_numpy(a), torch.from_numpy(b)

    def __len__(self):
        return len(self.a) + len(self.b)

    def __getitem__(self, idx):
        first = idx < len(self.a)
        out = torch.empty((len(idx), *self.a.shape[1:]), dtype=self.a.dtype)
        out[first], out[~first] = self.a[idx[first]], self.b[idx[~first] - len(self.a)]
        return out


def tensors(d: dict) -> dict:
    return {k: torch.from_numpy(v) for k, v in d.items()}


TEACH_CAP = 10.0      # una acción enseñada pesa como mucho diez acciones corrientes


def taught(rows) -> dict:
    """Correcciones y jugadas del jugador (data/teach.py). Las corregidas no aportan valor: su resultado no se jugó."""
    from ..data.teach import WEIGHT
    if not rows:
        return {}
    return dict(from_decisions([d for d, _ in rows]), row_w=np.array([WEIGHT[s] for _, s in rows], np.float32),
                value_ok=np.array([s != "fix" for _, s in rows], np.float32))


def label_counts(part):
    labels = part["act"]
    return np.where(part["kind"] == 0, np.cumprod(labels >= 0, axis=1).sum(axis=1),
                    (labels[:, 0] >= 0) * (1 + (labels[:, 1] >= 0)))


def add_taught(base, stats, part, weight):
    """Añade la fuente enseñada a una mezcla ya normalizada, con cuota `weight` limitada por TEACH_CAP."""
    counts, others = label_counts(part), sum(s["actions"] for s in stats)
    effective = float((counts * part["row_w"]).sum())
    if not effective:
        raise ValueError("Correcciones sin etiquetas de política")
    share = min(weight, TEACH_CAP * effective / (TEACH_CAP * effective + others))
    old, new = len(base["act"]), len(part["act"])
    total = old + new
    valued = float(part["value_ok"].sum())
    # Sin filas con valor, el valor se aprende solo de las demás fuentes.
    value_share = share if valued else 0.0
    extra = dict({k: part[k] for k in base if k not in ("policy_w", "value_w")},
                 policy_w=(share * total / effective * part["row_w"]).astype(np.float32),
                 value_w=(value_share * total / max(valued, 1) * part["value_ok"]).astype(np.float32))
    kept = {k: v.numpy() for k, v in base.items()}
    kept["policy_w"] = kept["policy_w"] * np.float32((1 - share) * total / old)
    kept["value_w"] = kept["value_w"] * np.float32((1 - value_share) * total / old)
    return tensors(cat([kept, extra])), stats + [dict(rows=new, actions=int(counts.sum()), weight=round(share, 6), taught=True)]


def mixture(sim, real, weight, joined=False):
    """Normalize each source by supervised actions for policy and by rows for value. `joined` avoids copying the observations."""
    parts = [sim, real] if real else [sim]
    shares = (1 - weight, weight) if real else (1.,)
    total = sum(len(p["act"]) for p in parts)
    stats = []
    weighted = []
    for part, share in zip(parts, shares):
        counts = label_counts(part)
        actions, rows = int(counts.sum()), len(part["act"])
        if not actions:
            raise ValueError("Fuente sin etiquetas de política")
        weighted.append(dict(part, policy_w=np.full(rows, share * total / actions, np.float32),
                             value_w=np.full(rows, share * total / rows, np.float32)))
        stats.append(dict(rows=rows, actions=actions, weight=share))
    if joined and real:
        rest = tensors(cat([{k: v for k, v in p.items() if k != "obs"} | {"obs": p["act"]} for p in weighted]))
        return dict(rest, obs=Joined(sim["obs"], real["obs"])), stats
    return tensors(cat(weighted)), stats


def real_split(file, manifest_path):
    from ..data.partitions import checked_records, digest
    plan = json.loads(Path(manifest_path).read_text("utf8"))
    sets = {"train": [], "validation": []}
    modes = {k: {} for k in sets}
    for split, record in checked_records(file, plan):
        if split in sets:
            usable = [d for d in replays.convert(record) if d.usable]
            mode = record.get("mode", "unknown")
            modes[split][mode] = modes[split].get(mode, 0) + len(usable)
            sets[split].extend(usable)
    if not all(sets.values()):
        raise ValueError("Se necesitan decisiones de entrenamiento y validación")
    info = {"manifest": digest(plan), "partidas": len(plan["rooms"]),
            "decisiones_train": len(sets["train"]), "decisiones_validacion": len(sets["validation"]), "modes": modes}
    return sets["train"], sets["validation"], info


# ---- pérdida con etiquetas parciales ----------------------------------------------
def partial(net: PolicyValueNet, b: dict):
    """log-verosimilitud de las partes conocidas (-1 = desconocida), aciertos top-1 y valor."""
    tokens, g, v = net.trunk(b["obs"].float())       # con --compact los datos están en 16 bits
    kind, act = b["kind"], b["act"]
    lp = torch.zeros(len(kind))
    n = torch.zeros(len(kind))
    hits = {"a": [0, 0], "b": [0, 0], "a_con_opciones": [0, 0], "b_con_opciones": [0, 0], "lideres": [0, 0]}
    a = act[:, 0]
    ka = (kind > 0) & (a >= 0)
    la = F.log_softmax(net.logits_a(tokens, g).masked_fill(b["ma"] < 0.5, NEG), -1)
    lp += la.gather(1, a.clamp(min=0)[:, None])[:, 0] * ka
    n += ka
    hits["a"] = [int(((la.argmax(-1) == a) & ka).sum()), int(ka.sum())]
    ca = ka & ((b["ma"] > 0.5).sum(-1) > 1)          # con más de una opción legal
    hits["a_con_opciones"] = [int(((la.argmax(-1) == a) & ca).sum()), int(ca.sum())]
    bb = act[:, 1]
    kb = ka & (bb >= 0)
    lb = F.log_softmax(net.logits_b(tokens, g, a.clamp(min=0)).masked_fill(cond_mask_b(b["mb"], a.clamp(min=0), b["ctx"]) < 0.5, NEG), -1)
    lp += lb.gather(1, bb.clamp(min=0)[:, None])[:, 0] * kb
    n += kb
    hits["b"] = [int(((lb.argmax(-1) == bb) & kb).sum()), int(kb.sum())]
    cb = kb & ((cond_mask_b(b["mb"], a.clamp(min=0), b["ctx"]) > 0.5).sum(-1) > 1)
    hits["b_con_opciones"] = [int(((lb.argmax(-1) == bb) & cb).sum()), int(cb.sum())]
    pl = net.logits_pick(tokens, g)
    avail = b["pick"].clone()
    known = kind == 0
    greedy = []
    for i in range(4):
        k = known & (act[:, i] >= 0)
        p = torch.where(k, act[:, i], torch.zeros_like(act[:, i]))     # las filas de turno llevan índices de acción aquí
        lq = F.log_softmax(pl.masked_fill(avail < 0.5, NEG), -1)
        lp += lq.gather(1, p.clamp(min=0)[:, None])[:, 0] * k
        n += k
        if i < 2:
            greedy.append(lq.argmax(-1))
        avail = torch.where(k[:, None], avail.scatter(1, p.clamp(min=0)[:, None], 0.0), avail)
        known = k
    if len(greedy) == 2:
        lead_known = (kind == 0) & (act[:, 0] >= 0) & (act[:, 1] >= 0)
        same = ((greedy[0] == act[:, 0]) & (greedy[1] == act[:, 1])) | ((greedy[0] == act[:, 1]) & (greedy[1] == act[:, 0]))
        hits["lideres"] = [int((same & lead_known).sum()), int(lead_known.sum())]
    return lp, n, v, hits


def evaluate(net, d: dict) -> dict:
    if not d:
        return {}
    net.eval()
    with torch.no_grad():
        hits = {}
        logp, actions = 0., 0
        for i in range(0, len(d["obs"]), 128):
            lp, n, _, chunk = partial(net, {k: v[i:i+128] for k, v in d.items()})
            logp += float(lp.sum())
            actions += int(n.sum())
            for key, (h, t) in chunk.items():
                a, b = hits.get(key, (0, 0))
                hits[key] = (a+h, b+t)
    if not actions:
        raise ValueError("Validación sin acciones")
    return {"nll_por_accion": round(-logp / actions, 6),
            **{f"precision_{k}": (round(h / t, 4) if t else None) for k, (h, t) in hits.items()},
            "acciones": {k: t for k, (h, t) in hits.items()}}


def selection_score(row: dict) -> float:
    """Media de las NLL de validación simulada y real. Las correcciones no cuentan: elegir por ellas favorecería memorizarlas."""
    return float(np.mean([row[k]["nll_por_accion"] for k in ("simuladas", "reales") if k in row]))


def train(net, d: dict, epochs: int, bs: int, lr: float, vf: float, seed: int, evals: dict, patience: int = 0) -> list[dict]:
    """Con `patience` > 0 se queda con la mejor época de validación y para tras ese número de épocas sin mejorar."""
    torch.manual_seed(seed)
    opt = torch.optim.Adam(net.parameters(), lr=lr)
    n = len(d["obs"])
    hist = []
    best, state = None, None
    for ep in range(epochs):
        net.train()
        perm = torch.randperm(n)
        tot = 0.0
        for i in range(0, n, bs):
            idx = perm[i:i + bs]
            b = {k: v[idx] for k, v in d.items()}
            lp, cnt, v, _ = partial(net, b)
            loss = -(lp * b["policy_w"]).mean() + vf * (((v - b["ret"]) ** 2) * b["value_w"]).mean()
            opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0); opt.step()
            tot += loss.item() * len(idx)
        row = {"epoca": ep + 1, "perdida_train": round(tot / n, 4), **{k: evaluate(net, e) for k, e in evals.items()}}
        log.info(json.dumps(row, ensure_ascii=False))
        hist.append(row)
        if patience:
            score = selection_score(row)
            if best is None or score < best[0]:
                best, state = (score, ep), {k: v.clone() for k, v in net.state_dict().items()}
            elif ep - best[1] >= patience:
                break
    if state is not None:
        net.load_state_dict(state)
        hist[best[1]]["elegida"] = True
    net.eval()
    return hist


# ---- partidas contra el heurístico ---------------------------------------------------
def versus(net, pool: list[str], games: int, seed: int) -> dict:
    rng = np.random.default_rng(seed)
    bridge = Bridge()
    agent = NeuralAgent(net, deterministic=True, seed=seed)
    wins = draws = rejected_nn = rejected_h = decisions = 0
    lat = []
    for g in range(games):
        t1, t2 = pool[rng.integers(len(pool))], pool[rng.integers(len(pool))]
        nn_side = "p1" if g % 2 == 0 else "p2"
        bt = Battle(bridge, t1, t2, seed=[seed, g, 3, 4])
        heur = HeuristicAgent(seed + g)
        k = 0
        while not bt.ended and k < 150:
            acts = {}
            for s, m in bt.pending().items():
                obs, masks = encode(bt.tr[s])
                if s == nn_side:
                    t0 = time.perf_counter()
                    acts[s] = agent.act(bt.tr[s], obs, masks)
                    lat.append((time.perf_counter() - t0) * 1000)
                    decisions += 1
                else:
                    acts[s] = heur.act(bt.tr[s], obs, masks)
            bt.submit(acts)
            k += 1
        wins += bt.winner == nn_side
        draws += bt.winner not in ("p1", "p2")
        rejected_nn += bt.rejected[nn_side]
        rejected_h += bt.rejected["p2" if nn_side == "p1" else "p1"]
        bt.close()
    bridge.close()
    lat.sort()
    score = (wins + 0.5 * draws) / max(games, 1)
    se = (score * (1 - score) / max(games, 1)) ** 0.5
    return {"partidas": games, "victorias": wins, "empates": draws, "puntuacion": round(score, 4),
            "intervalo_95": [round(max(0.0, score - 1.96 * se), 3), round(min(1.0, score + 1.96 * se), 3)],
            "rechazadas_red": rejected_nn, "rechazadas_heuristico": rejected_h, "decisiones_red": decisions,
            "latencia_ms": {"mediana": round(lat[len(lat) // 2], 2), "p95": round(lat[int(len(lat) * 0.95)], 2)} if lat else None}


def initialize_stage(net, path, fmt, teams, manifest):
    """Solo pesos. Reinicia el optimizador y comprueba el reparto del piloto."""
    path = Path(path)
    report = json.loads(path.with_name("report.json").read_text("utf8"))
    data = report["datos"]
    if not manifest or data["reales"].get("manifest") != manifest or teams != data["equipos"]:
        raise ValueError("Particiones incompatibles")
    ck = torch.load(path, weights_only=True, map_location="cpu")
    if ck["format"] != fmt or report["formato"] != fmt or ck["args"] != report["argumentos"]:
        raise ValueError("Piloto incompatible con el informe o reglamento")
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if report.get("sha256", sha) != sha:
        raise ValueError("Hash del piloto incorrecto")
    if "observation" in ck:
        from ..serve.compat import fingerprint
        if ck["observation"] != fingerprint(net.obs_version):
            raise ValueError("Vocabulario incompatible")
    net.load_state_dict(ck["state"])
    return sha


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sim-train", type=int, default=200, help="partidas simuladas de entrenamiento")
    ap.add_argument("--sim-eval", type=int, default=40, help="partidas simuladas de evaluación (otras semillas)")
    ap.add_argument("--real", help="Una exportación acumulativa vgc-replay/1")
    ap.add_argument("--manifest", help="Reparto congelado de esa exportación")
    ap.add_argument("--real-weight", type=float, default=.5)
    ap.add_argument("--teach", help="Exportación vgc-teach/1 con correcciones y jugadas del jugador")
    ap.add_argument("--teach-weight", type=float, default=.1, help="cuota máxima de esa fuente")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--bs", type=int, default=256)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--patience", type=int, default=0, help="parada temprana por validación; 0 conserva la última época")
    ap.add_argument("--eps", type=float, default=0.15)
    ap.add_argument("--games", type=int, default=0, help="solo tras la selección del modelo")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--data-seed", type=int, help="semilla de las partidas simuladas; por defecto, la de entrenamiento")
    ap.add_argument("--sim-cache", action="store_true", help="guardar y reutilizar las simuladas por bloques en data/sim")
    ap.add_argument("--compact", action="store_true", help="guardar las observaciones en 16 bits: la mitad de memoria (requiere --sim-cache)")
    ap.add_argument("--teacher", choices=("heuristic", "mcts"), default="heuristic", help="quién etiqueta las simuladas")
    ap.add_argument("--iterations", type=int, default=200, help="iteraciones de MCTS por decisión (profesor)")
    ap.add_argument("--out", default=None)
    ap.add_argument("--init", help="pilot.pt del que continuar con el mismo reparto")
    ap.add_argument("--obs", type=int, choices=tuple(OBS_DIMS), help="versión de la observación que usa la red; por defecto, la última")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    fmt = config.DEFAULT_FORMAT
    config.require_sim(fmt)
    out = Path(a.out or config.ROOT / "checkpoints" / f"pilot-{fmt}-{time.strftime('%Y%m%d-%H%M')}")
    if out.resolve().is_relative_to((config.ROOT / "models").resolve()):
        raise SystemExit("El piloto no escribe en models/.")
    with reservation(config.ROOT):
        torch.manual_seed(a.seed)
        if a.compact and (not a.sim_cache or a.teach):
            raise ValueError("--compact requiere --sim-cache y no admite --teach")
        if not 0 <= a.real_weight <= 1 or not 0 < a.teach_weight < 1 or a.threads < 1:
            raise ValueError("Peso o número de hilos no válido")
        torch.set_num_threads(min(a.threads, os.cpu_count() or 1))
        t0 = time.perf_counter()
        from ..data.partitions import digest
        if bool(a.real) != bool(a.manifest):
            raise ValueError("Usar --real y --manifest juntos")
        if out.exists():
            raise FileExistsError(out)
        from ..data.teach import load as load_taught
        lessons, teach_info = load_taught(a.teach) if a.teach else ({"train": [], "validation": []}, None)
        if a.teach and not lessons["train"]:
            raise ValueError("La exportación no contiene decisiones de entrenamiento")
        real_tr, real_ev, real_info = real_split(a.real, a.manifest) if a.real else ([], [], {})
        pools = team_pools(fmt)
        teams = {k: [digest(t) for t in v] for k, v in pools.items()}
        if a.init:              # se continúa con la observación de la red de partida
            net = load_net(torch.load(a.init, weights_only=True, map_location="cpu"))
            if a.obs and a.obs != net.obs_version:
                raise ValueError("--obs no puede cambiar la observación de --init")
        else:
            net = PolicyValueNet(obs_version=a.obs or OBS_VERSION)
        parent = initialize_stage(net, a.init, fmt, teams, real_info.get("manifest")) if a.init else None
        data_seed = a.seed if a.data_seed is None else a.data_seed
        cache = CACHE if a.sim_cache else None
        sim_tr = simulated(pools["train"], a.sim_train, data_seed, a.eps, a.teacher, a.iterations, cache, compact=a.compact)
        # Mantener las mismas etiquetas de validación al cambiar de profesor.
        sim_ev = simulated(pools["validation"], a.sim_eval, data_seed + 50000, a.eps, cache=cache)
        t_data = time.perf_counter() - t0
        train_d, source_info = mixture(sim_tr, compacted(from_decisions(real_tr), a.compact) if real_tr else {}, a.real_weight, joined=a.compact)
        if lessons["train"]:
            train_d, source_info = add_taught(train_d, source_info, taught(lessons["train"]), a.teach_weight)
        evals = {"simuladas": tensors(sim_ev)}
        # Separadas para distinguir aprender la corrección de generalizarla a partidas reservadas.
        for name, split in (("correcciones_train", "train"), ("correcciones_reservadas", "validation")):
            rows = [r for r in lessons[split] if r[1] == "fix"]
            if rows:
                evals[name] = tensors(from_decisions([d for d, _ in rows]))
        if real_ev:
            evals["reales"] = tensors(from_decisions(real_ev))
        before = {k: evaluate(net, e) for k, e in evals.items()}
        t1 = time.perf_counter()
        hist = train(net, train_d, a.epochs, a.bs, a.lr, 0.5, a.seed, evals, a.patience)
        t_train = time.perf_counter() - t1
        rss_after_train = rss_mb()
        t2 = time.perf_counter()
        vs = versus(net, pools["test"], a.games, a.seed + 90000) if a.games else None
        t_vs = time.perf_counter() - t2
        out.mkdir(parents=True, exist_ok=False)
        from ..serve.compat import fingerprint
        torch.save({"state": net.state_dict(), "format": fmt, "version": f"pilot-{fmt}", "args": vars(a),
                    "observation": fingerprint(net.obs_version)}, out / "pilot.pt")
        report = {
            "formato": fmt, "observacion": net.obs_version, "semilla": a.seed, "argumentos": vars(a),
            "sha256": hashlib.sha256((out / "pilot.pt").read_bytes()).hexdigest(),
            "parent_sha256": parent, "validation_teacher": "heuristic",
            "datos": {"equipos": teams, "simuladas_train_decisiones": int(len(sim_tr["obs"])), "simuladas_eval_decisiones": int(len(sim_ev["obs"])),
                      "reales": real_info, "ensenadas": teach_info, "fuentes_sim_real": source_info, "train_total": int(len(train_d["obs"]))},
            "antes": before, "historia": hist, "final": next((h for h in hist if h.get("elegida")), hist[-1] if hist else None), "contra_heuristico": vs,
            "parametros": sum(p.numel() for p in net.parameters()),
            "recursos": {"memoria_pico_mb": peak_mb(), "memoria_tras_entrenar_mb": rss_after_train,
                         "segundos": {"datos": round(t_data, 1), "entrenamiento": round(t_train, 1), "partidas": round(t_vs, 1),
                                      "total": round(time.perf_counter() - t0, 1)}},
            "salida": str(out)}
        (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
        print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
