"""Evaluación reproducible de agentes antes de promover un modelo (16).

- **Equipos de evaluación separados** de los de entrenamiento (`data/pool.json`): se generan con otra semilla del mismo
  snapshot y se descarta cualquier equipo idéntico a uno de entrenamiento.
- **Cada pareja de equipos se juega cuatro veces**: A con el equipo X en cada lado y A con el equipo Y en cada lado,
  con la misma semilla de batalla. Así la suerte del equipo y del lado se reparte por igual.
- **Semillas repetidas** y agentes deterministas (MCTS con iteraciones fijas, red en argmax): dos ejecuciones con los
  mismos argumentos dan el mismo resultado.
- Los pilotos locales se evalúan con PyTorch. Para el ONNX servido usar la ruta de su carpeta.
  Se registra la huella de los pesos o grafos utilizados.

Informe: victorias con intervalo de Wilson y bootstrap por parejas, por arquetipo y por lado, acciones rechazadas,
latencia por decisión, memoria, versiones de código y datos. Se guarda en `runs/eval/` (JSON y Markdown).

    python -m vgc_ai.agents.suite --a run2-v252 --b heuristic run1-v252 mcts random --pairs 50 --seeds 1 2
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
import platform
import random
import sys
import time
from pathlib import Path

import numpy as np

from .. import config
from ..sim.battle import Battle, Bridge
from ..sim.actions import TERA_HI, TERA_LO
from ..sim.obs import encode
from .base import Agent, RandomAgent
from .heuristic import HeuristicAgent

EVAL_SEED = 20261217            # semilla de generación de los equipos de evaluación
MCTS_ITERATIONS = 280           # fijas (mediana medida con 100 ms en este equipo): el presupuesto en ms depende de la máquina
ORIENTATIONS = ((0, "p1"), (0, "p2"), (1, "p1"), (1, "p2"))   # (equipo de A: 0 = X, 1 = Y; lado de A)


# ---- agentes ---------------------------------------------------------------------------------------------------
class OnnxAgent(Agent):
    """La política servida (ONNX), en determinista: la opción más probable de `OnnxPolicy.suggest`."""

    def __init__(self, policy, name: str):
        self.policy, self.name = policy, name

    def act(self, tr, obs, masks):
        option = self.policy.suggest(obs, masks, 1)["options"][0]["action"]
        return list(option) if masks["kind"] == "preview" else tuple(option)


from ..memory import peak_mb, rss_mb  # noqa: E402,F401  (Linux, macOS y Windows)


def model_path(name: str, fmt: str) -> Path | None:
    for p in (Path(name), config.ROOT / "models" / config.model_format(fmt) / name):
        if (p / "manifest.json").is_file():
            return p
    return None


class AgentSpec:
    """Construye el agente por partida (con su semilla) y guarda lo que se registra de él."""

    def __init__(self, name: str, fmt: str, mcts_iterations: int = MCTS_ITERATIONS):
        self.name, self.info = name, {"name": name}
        before = rss_mb()
        if name == "random":
            self.make = lambda seed: RandomAgent(seed)
        elif name == "heuristic":
            self.make = lambda seed: HeuristicAgent(seed=seed)
        elif name == "heuristic-v1":                              # sin campos ni pantallas (referencia hasta la 41)
            self.make = lambda seed: HeuristicAgent(seed=seed, fields=False, mega=False)
        elif name == "heuristic-v2":                              # con campos, sin megaevolución (referencia hasta la 37)
            self.make = lambda seed: HeuristicAgent(seed=seed, mega=False)
        elif name == "mcts":
            from ..data.store import Store
            from .mcts import MCTSAgent
            store = Store(read_only=True)
            self.info.update(iterations=mcts_iterations, determinizations=4)
            self.make = lambda seed: MCTSAgent(seed=seed, iterations=mcts_iterations, store=store)
        elif name.startswith("pilot-") or name.startswith("mc2-"):
            import torch
            from ..train.neural_agent import NeuralAgent, load_net
            root = (config.ROOT / "checkpoints").resolve()
            path = (root / name / "pilot.pt").resolve()
            if path.parent.parent != root or path.parent.name != name:
                raise ValueError("Identificador de piloto inválido")
            checkpoint = torch.load(path, map_location="cpu", weights_only=True)
            if checkpoint.get("format") != config.model_format(fmt):
                raise ValueError("El checkpoint pertenece a otro reglamento")
            torch.set_num_threads(2)
            net = load_net(checkpoint)
            self.info.update(kind="torch", sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                             version=torch.__version__)
            self.make = lambda seed: NeuralAgent(net, deterministic=True, seed=seed)
        else:
            path = model_path(name, fmt)
            if path is None:
                raise SystemExit(f"Agente desconocido o modelo sin manifest.json: {name}")
            from ..serve.policy import OnnxPolicy
            policy = OnnxPolicy(path, quantized=False)           # verifica la compatibilidad antes de cargar
            report = policy.report
            self.info.update(kind="onnx", path=str(path.relative_to(config.ROOT) if path.is_relative_to(config.ROOT) else path),
                             source=report["model"]["source"], g1_sha256=report["model"]["g1_sha256"],
                             checks=f"{sum(c['ok'] for c in report['checks'])}/{len(report['checks'])}")
            self.make = lambda seed: OnnxAgent(policy, name)
        self.info["load_rss_mb"] = round(rss_mb() - before, 1)


# ---- equipos -----------------------------------------------------------------------------------------------------
def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def training_pool(fmt: str) -> list[tuple[str, str]]:
    data = json.loads(config.pool_path(fmt).read_text(encoding="utf8"))
    return [tuple(t) for t in data["teams"]]


def eval_pool_path(fmt: str) -> Path:
    return config.ROOT / "data" / "pools" / f"eval-{fmt}.json"


def make_eval_pool(fmt: str, n: int = 100, seed: int = EVAL_SEED) -> Path:
    """Genera los equipos de evaluación con otra semilla del snapshot de la colección de entrenamiento."""
    from ..data.store import Store
    from ..data.teams import generate_pool
    train = json.loads(config.pool_path(fmt).read_text(encoding="utf8"))
    st = Store(read_only=True)
    sid = st.latest_snapshot(fmt, cutoff=train.get("cutoff", config.DEFAULT_CUTOFF), month=train.get("month"))
    if sid is None:
        raise SystemExit(f"No hay snapshot {train.get('month')} de {fmt} para generar los equipos de evaluación")
    seen = {tuple(sorted(packed.split("]"))) for _, packed in train["teams"]}
    teams, extra = [], 0
    while len(teams) < n:
        for arch, packed in generate_pool(st, sid, n + extra, seed=seed):
            fingerprint = tuple(sorted(packed.split("]")))
            if fingerprint not in seen:
                teams.append((arch, packed))
                seen.add(fingerprint)
            if len(teams) == n:
                break
        extra += 20
        if extra > 200 and len(teams) < n:
            raise ValueError("No hay suficientes equipos independientes")
    out = eval_pool_path(fmt)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("x", encoding="utf8") as target:
        json.dump({"format": fmt, "purpose": "evaluación (16): no usar para entrenar", "seed": seed,
                   "snapshot": sid, "month": train.get("month"), "cutoff": train.get("cutoff"),
                   "teams": teams}, target, ensure_ascii=False)
    return out


def load_eval_pool(fmt: str) -> tuple[list[tuple[str, str]], dict]:
    path = eval_pool_path(fmt)
    if not path.is_file():
        raise SystemExit(f"Faltan los equipos de evaluación: python -m vgc_ai.agents.suite --make-pool ({path})")
    data = json.loads(path.read_text(encoding="utf8"))
    if data.get("format") != fmt:
        raise SystemExit("Los equipos de evaluación son de otro reglamento")
    teams = [tuple(t) for t in data["teams"]]
    train = {packed for _, packed in training_pool(fmt)}
    normalized = {tuple(sorted(t.split("]"))) for t in train}
    overlap = sum(tuple(sorted(packed.split("]"))) in normalized for _, packed in teams)
    if overlap:
        raise SystemExit(f"{overlap} equipos de evaluación están también en la colección de entrenamiento")
    from ..data.validation import validate
    validate([packed for _, packed in teams])
    species = lambda packed: frozenset(m.split("|")[1] or m.split("|")[0] for m in packed.split("]"))
    train_species = {species(p) for p in train}
    meta = {"path": str(path.relative_to(config.ROOT)), "sha256": sha256_text(path.read_text(encoding="utf8")),
            "teams": len(teams), "seed": data.get("seed"), "snapshot": data.get("snapshot"), "month": data.get("month"),
            "identical_to_training": overlap,
            "same_six_species_as_training": sum(species(p) in train_species for _, p in teams),
            "training_pool_sha256": sha256_text(config.pool_path(fmt).read_text(encoding="utf8"))}
    return teams, meta


def pairs(n_teams: int, n_pairs: int, seed: int, exclude: list[tuple[int, int]] | tuple = ()) -> list[tuple[int, int]]:
    """`exclude`: (sorteo, parejas) ya jugados, cuyas parejas no se repiten."""
    rng = random.Random(seed)
    used = {p for old, n in exclude for p in pairs(n_teams, n, old)}
    all_pairs = [(i, j) for i in range(n_teams) for j in range(i + 1, n_teams) if (i, j) not in used]
    return rng.sample(all_pairs, min(n_pairs, len(all_pairs)))


# ---- estadística -----------------------------------------------------------------------------------------------
def wilson(score: float, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (0.0, 1.0)
    p = score / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return (max(0.0, centre - half), min(1.0, centre + half))


def cluster_bootstrap(per_pair: list[float], reps: int = 2000, seed: int = 0) -> tuple[float, float]:
    """IC 95 % remuestreando parejas de equipos (las 4 partidas de una pareja no son independientes)."""
    if not per_pair:
        return (0.0, 1.0)
    rng = np.random.default_rng(seed)
    x = np.asarray(per_pair)
    means = x[rng.integers(0, len(x), (reps, len(x)))].mean(1)
    return (float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5)))


def lat_summary(values: list[float]) -> dict:
    if not values:
        return {"n": 0}
    ms = np.asarray(values) * 1000
    return {"n": int(ms.size), "mean_ms": round(float(ms.mean()), 2), "p50_ms": round(float(np.percentile(ms, 50)), 2),
            "p95_ms": round(float(np.percentile(ms, 95)), 2), "max_ms": round(float(ms.max()), 2)}


# ---- partidas ----------------------------------------------------------------------------------------------------
def play(bridge: Bridge, agents: dict, p1_team: str, p2_team: str, seed: list[int], max_steps: int = 300) -> dict:
    bt = Battle(bridge, p1_team, p2_team, seed=seed)
    lat = {"p1": [], "p2": []}
    decisions = {"p1": 0, "p2": 0}
    special = {"p1": [0, 0], "p2": [0, 0]}                       # turnos en que podía megaevolucionar o teracristalizar, y en que lo eligió
    for steps in range(max_steps):
        if bt.ended:
            break
        acts = {}
        for s, m in bt.pending().items():
            obs, masks = encode(bt.tr[s])
            t0 = time.perf_counter()
            acts[s] = agents[s].act(bt.tr[s], obs, masks)
            lat[s].append(time.perf_counter() - t0)
            decisions[s] += 1
            if masks["kind"] == "move" and any(masks[k][TERA_LO:TERA_HI].any() for k in "ab"):
                special[s][0] += 1
                special[s][1] += any(TERA_LO <= x < TERA_HI for x in acts[s])
        bt.submit(acts)
    out = {"winner": bt.winner, "ended": bt.ended, "turns": bt.tr["p1"].turn, "lat": lat, "decisions": decisions,
           "rejected": dict(bt.rejected), "illegal": dict(bt.illegal), "special": special}
    bt.close()
    return out


def matchup(bridge, a: AgentSpec, b: AgentSpec, teams, schedule: list[tuple[int, int]], seeds: list[int]) -> dict:
    games, per_pair, lat_a, lat_b = [], [], [], []
    t0 = time.perf_counter()
    for seed in seeds:
        for k, (x, y) in enumerate(schedule):
            pair_score = 0.0
            for o, (a_team, a_side) in enumerate(ORIENTATIONS):
                ta, tb = (teams[x], teams[y]) if a_team == 0 else (teams[y], teams[x])
                b_side = "p2" if a_side == "p1" else "p1"
                agent_seed = seed * 100003 + k * 4 + o
                agents = {a_side: a.make(agent_seed), b_side: b.make(agent_seed + 50000)}
                p1, p2 = (ta[1], tb[1]) if a_side == "p1" else (tb[1], ta[1])
                r = play(bridge, agents, p1, p2, [seed, k + 1, o + 1, 7])
                score = 1.0 if r["winner"] == a_side else 0.5 if r["winner"] is None else 0.0
                pair_score += score / 4
                lat_a += r["lat"][a_side]
                lat_b += r["lat"][b_side]
                games.append({"seed": seed, "pair": k, "orientation": o, "a_side": a_side, "a_archetype": ta[0],
                              "b_archetype": tb[0], "score": score, "ended": r["ended"], "turns": r["turns"],
                              "a_decisions": r["decisions"][a_side], "b_decisions": r["decisions"][b_side],
                              "a_rejected": r["rejected"][a_side], "b_rejected": r["rejected"][b_side],
                              "a_illegal": r["illegal"][a_side], "b_illegal": r["illegal"][b_side],
                              "a_special": r["special"][a_side], "b_special": r["special"][b_side]})
            per_pair.append(pair_score)
    n = len(games)
    score = sum(g["score"] for g in games)
    by = lambda key: {v: {"games": len(gs), "winrate": round(sum(g["score"] for g in gs) / len(gs), 3)}
                      for v in sorted({g[key] for g in games}) for gs in [[g for g in games if g[key] == v]]}
    per_seed = {s: round(sum(g["score"] for g in games if g["seed"] == s) / max(1, sum(g["seed"] == s for g in games)), 3)
                for s in seeds}
    lo, hi = wilson(score, n)
    # Seeds repeat the same pairs. Resample independent pairs, not individual seeds.
    clusters = np.asarray(per_pair).reshape(len(seeds), len(schedule)).mean(axis=0)
    blo, bhi = cluster_bootstrap(clusters.tolist(), seed=seeds[0])
    rejected_a, rejected_b = sum(g["a_rejected"] for g in games), sum(g["b_rejected"] for g in games)
    dec_a, dec_b = sum(g["a_decisions"] for g in games), sum(g["b_decisions"] for g in games)
    return {"a": a.name, "b": b.name, "games": n, "pairs": len(schedule), "seeds": seeds,
            "wins": sum(g["score"] == 1 for g in games), "draws": sum(g["score"] == 0.5 for g in games),
            "losses": sum(g["score"] == 0 for g in games), "unfinished": sum(not g["ended"] for g in games),
            "winrate": round(score / n, 4), "ci95_wilson": [round(lo, 4), round(hi, 4)],
            "ci95_pair_bootstrap": [round(blo, 4), round(bhi, 4)], "per_seed": per_seed,
            "by_a_archetype": by("a_archetype"), "by_a_side": by("a_side"),
            "rejected": {"a": rejected_a, "b": rejected_b, "a_per_100_decisions": round(100 * rejected_a / max(1, dec_a), 3),
                         "b_per_100_decisions": round(100 * rejected_b / max(1, dec_b), 3)},
            "illegal": {side: sum(g[f"{side}_illegal"] for g in games) for side in ("a", "b")},     # la petición ya las prohibía
            "special": {side: {"turns": sum(g[f"{side}_special"][0] for g in games), "used": sum(g[f"{side}_special"][1] for g in games),
                               "games": sum(g[f"{side}_special"][0] > 0 for g in games), "games_used": sum(g[f"{side}_special"][1] > 0 for g in games)}
                        for side in ("a", "b")},
            "latency": {"a": lat_summary(lat_a), "b": lat_summary(lat_b)},
            "avg_turns": round(float(np.mean([g["turns"] for g in games])), 2), "seconds": round(time.perf_counter() - t0, 1),
            "games_detail": games}


# ---- informe -----------------------------------------------------------------------------------------------------
def code_fingerprint() -> dict:
    files = sorted((config.ROOT / "vgc_ai").rglob("*.py")) + [config.SIM_DIR / "bridge.js"]
    h = hashlib.sha256()
    for f in files:
        h.update(f.relative_to(config.ROOT).as_posix().encode())
        h.update(f.read_bytes())
    sims = config.RULES["simulators"]
    install = sims["installs"][config.rule(config.DEFAULT_FORMAT).get("sim", sims["default"])]
    folder = config.ROOT / install["path"]
    showdown = json.loads((folder / "package.json").read_text(encoding="utf8"))
    versions = {"python": platform.python_version(), "numpy": np.__version__, "pokemon-showdown": showdown.get("version")}
    if "commit" in install:
        versions["commit"] = (folder / ".commit").read_text().strip()
        if versions["commit"] != install["commit"]:
            raise ValueError("Revisión inesperada del simulador")
    try:
        import onnxruntime
        versions["onnxruntime"] = onnxruntime.__version__
    except ImportError:
        pass
    return {"sha256": h.hexdigest(), "files": len(files), "versions": versions}


def markdown(report: dict) -> str:
    pct = lambda x: f"{100 * x:.1f} %".replace(".", ",")
    num = lambda x: "—" if x is None else f"{x:g}".replace(".", ",")
    lines = [f"# Evaluación · {report['label']}", "",
             f"{report['format_label']} · {report['date']} · equipos de evaluación `{report['data']['sha256'][:12]}` "
             f"({report['data']['teams']} equipos, 0 iguales a los de entrenamiento) · código `{report['code']['sha256'][:12]}`", "",
             "| A | B | Partidas | Victorias de A | IC 95 % (Wilson) | IC 95 % (bootstrap por parejas) | Rechazos A / B | Latencia p50 · p95 de A | De B |",
             "| :--- | :--- | ---: | ---: | :--- | :--- | :--- | :--- | :--- |"]
    for m in report["matchups"]:
        la, lb = m["latency"]["a"], m["latency"].get("b", {})
        lines.append(f"| {m['a']} | {m['b']} | {m['games']} | {pct(m['winrate'])} | {pct(m['ci95_wilson'][0])}–{pct(m['ci95_wilson'][1])} "
                     f"| {pct(m['ci95_pair_bootstrap'][0])}–{pct(m['ci95_pair_bootstrap'][1])} | {m['rejected']['a']} / {m['rejected']['b']} "
                     f"| {num(la.get('p50_ms'))} · {num(la.get('p95_ms'))} ms | {num(lb.get('p50_ms'))} · {num(lb.get('p95_ms'))} ms |")
    lines += ["", "Por arquetipo del equipo de A (victorias de A):", ""]
    for m in report["matchups"]:
        arch = " · ".join(f"{k} {pct(v['winrate'])} ({v['games']})" for k, v in m["by_a_archetype"].items())
        lines.append(f"- {m['a']} contra {m['b']}: {arch}")
    lines += ["", "Por lado de A y por semilla (victorias de A):", ""]
    for m in report["matchups"]:
        sides = " · ".join(f"{k} {pct(v['winrate'])}" for k, v in m.get("by_a_side", {}).items())
        seeds = " · ".join(f"semilla {k} {pct(v)}" for k, v in m.get("per_seed", {}).items())
        lines.append(f"- {m['a']} contra {m['b']}: {sides} · {seeds}")
    lines += ["", "Agentes:", ""]
    for a in report["agents"]:
        extra = f" · `{a['path']}` · g1 `{a['g1_sha256'][:16]}` · {a['checks']} comprobaciones" if a.get("kind") == "onnx" else \
            f" · {a['iterations']} iteraciones" if a.get("iterations") else ""
        lines.append(f"- {a['name']}{extra} · +{num(a['load_rss_mb'])} MB al cargar")
    lines += ["", f"Memoria máxima del proceso Python: {num(report['memory']['peak_rss_mb'])} MB (sin el simulador de Node). "
                  f"Duración: {num(report['seconds'])} s.",
              "Las victorias cuentan los empates como media. No es una probabilidad de ganar partidas reales."]
    return "\n".join(lines) + "\n"


def run(a: str, bs: list[str], n_pairs: int, seeds: list[int], fmt: str | None = None, label: str | None = None,
        out_dir: Path | None = None, mcts_iterations: int = MCTS_ITERATIONS, schedule_seed: int = EVAL_SEED,
        exclude: list[tuple[int, int]] | tuple = ()) -> dict:
    fmt = fmt or config.DEFAULT_FORMAT
    config.require_sim(fmt)
    teams, data = load_eval_pool(fmt)
    schedule = pairs(len(teams), n_pairs, seed=schedule_seed, exclude=exclude)
    t0 = time.perf_counter()
    specs = {name: AgentSpec(name, fmt, mcts_iterations) for name in dict.fromkeys([a, *bs])}
    bridge = Bridge()
    try:
        results = [matchup(bridge, specs[a], specs[b], teams, schedule, seeds) for b in bs]
    finally:
        bridge.close()
    report = {"label": label or f"{a} frente a {', '.join(bs)}", "format": fmt, "format_label": config.rule(fmt).get("label", fmt),
              "date": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "command": sys.argv, "seeds": seeds, "pairs": len(schedule), "schedule_seed": schedule_seed, "exclude": [list(x) for x in exclude],
              "games_per_pair": len(ORIENTATIONS), "data": data, "code": code_fingerprint(),
              "agents": [s.info for s in specs.values()], "matchups": results,
              "memory": {"peak_rss_mb": peak_mb(), "rss_mb": rss_mb()}, "seconds": round(time.perf_counter() - t0, 1)}
    if out_dir is not None:
        out_dir.mkdir(parents=True, exist_ok=True)
        stem = time.strftime("%Y%m%d-%H%M%S") + "-" + "-".join([a, *bs]).replace("/", "_")[:80]
        (out_dir / f"{stem}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
        (out_dir / f"{stem}.md").write_text(markdown(report), encoding="utf8")
        report["files"] = [str(out_dir / f"{stem}.json"), str(out_dir / f"{stem}.md")]
    return report


def main():
    ap = argparse.ArgumentParser(description="Evaluación reproducible de agentes (16)")
    ap.add_argument("--a", default="run2-v252", help="agente evaluado: random, heuristic, mcts o un modelo de models/<formato>/")
    ap.add_argument("--b", nargs="+", default=["heuristic"], help="rivales")
    ap.add_argument("--pairs", type=int, default=50, help="parejas de equipos (4 partidas cada una por semilla)")
    ap.add_argument("--seeds", type=int, nargs="+", default=[1])
    ap.add_argument("--mcts-iterations", type=int, default=MCTS_ITERATIONS)
    ap.add_argument("--schedule-seed", type=int, default=EVAL_SEED, help="sorteo de parejas de equipos: solo se comparan resultados con el mismo")
    ap.add_argument("--label")
    ap.add_argument("--out", default=str(config.ROOT / "runs" / "eval"))
    ap.add_argument("--make-pool", action="store_true", help="generar los equipos de evaluación y salir")
    ap.add_argument("--pool-size", type=int, default=100)
    args = ap.parse_args()
    if args.make_pool:
        print(make_eval_pool(config.DEFAULT_FORMAT, args.pool_size))
        return
    report = run(args.a, args.b, args.pairs, args.seeds, label=args.label, out_dir=Path(args.out), mcts_iterations=args.mcts_iterations,
                 schedule_seed=args.schedule_seed)
    print(markdown(report))
    print("\n".join(report.get("files", [])))


if __name__ == "__main__":
    main()
