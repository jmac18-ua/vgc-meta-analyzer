"""Ensayo completo de un reajuste (34a y 32a): entrena, compara y decide con una regla fijada antes de mirar los resultados.

Parte de un piloto y lo reajusta dos veces con los mismos argumentos. Solo una versión recibe la novedad: las lecciones
del jugador (`--teach`) o las etiquetas de un profesor con búsqueda (`--teacher mcts`). La otra (control) separa el
efecto de esa novedad del efecto de entrenar un poco más. Después juegan contra el heurístico, y la
red enseñada también contra la anterior, con parejas de equipos que no se usaron en evaluaciones previas.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.teach_trial --parent mc2-r35-20261218 --teach data/teaching/….jsonl

Con varias `--train-seeds` se entrena una red por semilla en cada versión y la regla se aplica al promedio, para no
confundir una inicialización afortunada con una mejora. Si se adopta, la elegida es la de mejor validación, no la que más gana.

No exporta a ONNX ni cambia el rival de la aplicación. Escribe `checkpoints/pilot-<nombre>-{control,ensenada}[-semilla]` y
`runs/teach/<nombre>.json`. Con pocas lecciones solo se admite `--rehearsal`, que comprueba el circuito y nunca adopta.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from .. import config

SCHEDULE_SEED = 20261224                             # otras parejas de equipos que las de la evaluación del 18/12
RULE = {"mejora_heuristico": "la diferencia por parejas frente a la red anterior contra el heurístico tiene límite inferior > 0",
        "atribuible": "la red enseñada no queda por debajo del control contra el heurístico",
        "no_retrocede": "gana al menos el 50 % a la red anterior, con límite inferior >= 45 %",
        "datos_reales": "la NLL en decisiones reales reservadas no empeora más de 0,02 frente al control",
        "legalidad": "ninguna jugada que la petición ya prohibiera. No cuentan los rechazos por información oculta, como Sellar"}


def illegal(match: dict, side: str = "a") -> int:
    """Jugadas que la petición ya prohibía. Los cruces anteriores a 32e no las separaban: ahí cuenta cualquier rechazo."""
    return match.get("illegal", match["rejected"])[side]


def pair_scores(match: dict) -> np.ndarray:
    """Puntuación media de A en cada pareja de equipos, juntando semillas, lados y equipos."""
    out = [[] for _ in range(match["pairs"])]
    for g in match["games_detail"]:
        out[g["pair"]].append(g["score"])
    return np.array([np.mean(x) for x in out])


def merge(matches: list[dict]) -> dict:
    """Une los cruces de varias redes de la misma versión con las mismas parejas. El intervalo sigue remuestreando parejas."""
    from ..agents.suite import cluster_bootstrap
    games = [g for m in matches for g in m["games_detail"]]
    out = {"pairs": matches[0]["pairs"], "games": len(games), "games_detail": games, "winrate": round(float(np.mean([g["score"] for g in games])), 4),
           "rejected": {side: sum(m["rejected"][side] for m in matches) for side in ("a", "b")},
           "illegal": {side: sum(illegal(m, side) for m in matches) for side in ("a", "b")}}
    low, high = cluster_bootstrap(pair_scores(out).tolist())
    styles = sorted({g.get("a_archetype", "") for g in games})
    return dict(out, ci95_pair_bootstrap=[round(low, 4), round(high, 4)],
                by_a_archetype={s: {"games": len(x), "winrate": round(float(np.mean(x)), 4)} for s in styles for x in [[g["score"] for g in games if g.get("a_archetype", "") == s]]})


def decide(vs_heuristic: dict, vs_parent: dict, nll: dict, rehearsal: bool = False) -> dict:
    """Aplica RULE. `vs_heuristic` tiene los cruces de parent, control y taught con las mismas parejas."""
    from ..agents.suite import cluster_bootstrap
    scores = {k: pair_scores(m) for k, m in vs_heuristic.items()}
    gain, extra = scores["taught"] - scores["parent"], scores["taught"] - scores["control"]
    low, high = cluster_bootstrap(gain.tolist())
    elow, ehigh = cluster_bootstrap(extra.tolist())
    rejected = vs_parent["rejected"]["a"] + vs_heuristic["taught"]["rejected"]["a"]
    forbidden = illegal(vs_parent) + illegal(vs_heuristic["taught"])
    checks = {"mejora_heuristico": low > 0, "atribuible": float(extra.mean()) >= 0,
              "no_retrocede": vs_parent["winrate"] >= .5 and vs_parent["ci95_pair_bootstrap"][0] >= .45,
              "datos_reales": nll["taught"] - nll["control"] <= .02, "legalidad": forbidden == 0}
    return {"adoptar": all(checks.values()) and not rehearsal, "ensayo": rehearsal, "comprobaciones": checks,
            "mejora_frente_a_anterior": {"media": round(float(gain.mean()), 4), "ic95": [round(low, 4), round(high, 4)]},
            "mejora_frente_a_control": {"media": round(float(extra.mean()), 4), "ic95": [round(elow, 4), round(ehigh, 4)]},
            "contra_anterior": {"victorias": vs_parent["winrate"], "ic95": vs_parent["ci95_pair_bootstrap"]},
            "rechazadas": rejected, "ilegales": forbidden}


def enough(sets: dict) -> list[str]:
    """Motivos por los que las lecciones no bastan para decidir: el resultado dependería de unas pocas partidas."""
    from ..data.teach import LIMITS
    fixes = {k: [d for d, s in v if s == "fix"] for k, v in sets.items()}
    groups = {d.group for v in fixes.values() for d in v}
    needs = ((len(fixes["train"]), LIMITS["minFixes"], "correcciones para entrenar"),
             (len(fixes["validation"]), LIMITS["minReserved"], "correcciones reservadas"), (len(groups), LIMITS["minGroups"], "parejas de equipos corregidas"))
    return [f"{have} de {need} {what}" for have, need, what in needs if have < need]


def on_lessons(run: str, sets: dict) -> dict:
    """Ajuste de una red a las correcciones. La parte reservada mide si aplica lo aprendido a otros equipos."""
    import torch
    from .neural_agent import load_net
    from .pilot import evaluate, from_decisions, tensors
    net = load_net(torch.load(config.ROOT / "checkpoints" / run / "pilot.pt", map_location="cpu", weights_only=True))
    out = {}
    for name, split in (("vistas", "train"), ("reservadas", "validation")):
        rows = [d for d, s in sets[split] if s == "fix"]
        if rows:
            r = evaluate(net, tensors(from_decisions(rows)))
            out[name] = {"decisiones": len(rows), "nll_por_accion": r["nll_por_accion"], "precision_a": r["precision_a"], "precision_b": r["precision_b"]}
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--parent", required=True, help="carpeta de checkpoints/ de la que partir")
    ap.add_argument("--teach", help="exportación vgc-teach/1")
    ap.add_argument("--teacher", choices=("mcts",), help="probar este profesor en lugar de lecciones")
    ap.add_argument("--iterations", type=int, default=200)
    ap.add_argument("--teach-weight", type=float, default=.1)
    ap.add_argument("--epochs", type=int, default=6)
    ap.add_argument("--patience", type=int, default=2)
    ap.add_argument("--lr", type=float, default=3e-5)
    ap.add_argument("--seed", type=int, default=1007, help="partidas simuladas nuevas: repetir las del piloto sobreajusta")
    ap.add_argument("--train-seeds", type=int, nargs="+", help="una red por semilla en cada versión; por defecto, --seed")
    ap.add_argument("--sim-train", type=int, help="partidas simuladas por versión; por defecto, las del piloto de partida")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--schedule-seed", type=int, default=SCHEDULE_SEED, help="sorteo de parejas de equipos")
    ap.add_argument("--pairs", type=int, default=60, help="con 20, el sorteo de equipos movió el resultado de una misma red de 26 a 11 %%")
    ap.add_argument("--seeds", type=int, nargs="+", default=[7, 19])
    ap.add_argument("--name", default=time.strftime("mc3-%Y%m%d-%H%M"))
    ap.add_argument("--rehearsal", action="store_true", help="comprobar el circuito sin exigir un mínimo ni adoptar")
    a = ap.parse_args()
    from ..data.teach import load
    if bool(a.teach) == bool(a.teacher):
        raise SystemExit("Indica --teach o --teacher, solo uno.")
    sets, info = load(a.teach) if a.teach else ({"train": [], "validation": []}, None)
    missing = enough(sets) if a.teach else []
    if missing and not a.rehearsal:
        raise SystemExit("Todavía faltan lecciones: " + ", ".join(missing) + ". Usa --rehearsal para probar solo el circuito.")
    parent = config.ROOT / "checkpoints" / a.parent
    old = json.loads((parent / "report.json").read_text("utf8"))["argumentos"]
    report_path = config.ROOT / "runs" / "teach" / f"{a.name}.json"
    if report_path.exists():
        raise SystemExit(f"Ya existe {report_path}")
    # Mismos datos reales y reparto que el piloto de partida. Entre las dos versiones solo cambia la novedad.
    common = [sys.executable, "-B", "-m", "vgc_ai.train.pilot", "--init", str(parent / "pilot.pt")]
    for key in ("real", "manifest", "real_weight", "sim_eval", "bs", "eps"):
        common += ["--" + key.replace("_", "-"), str(old[key])]
    common += ["--epochs", str(a.epochs), "--lr", str(a.lr), "--patience", str(a.patience), "--threads", str(a.threads),
               "--sim-train", str(a.sim_train or old["sim_train"]), "--data-seed", str(a.seed), "--sim-cache", "--games", "0"]
    seeds = a.train_seeds or [a.seed]
    named = lambda arm: [f"pilot-{a.name}-{arm}" + (f"-{s}" if len(seeds) > 1 else "") for s in seeds]
    runs = {"parent": [a.parent], "control": named("control"), "taught": named("ensenada")}
    novelty = ["--teach", a.teach, "--teach-weight", str(a.teach_weight)] if a.teach else ["--teacher", a.teacher, "--iterations", str(a.iterations)]
    t0 = time.perf_counter()
    for arm, extra in (("control", []), ("taught", novelty)):
        for run, seed in zip(runs[arm], seeds):
            subprocess.run([*common, *extra, "--seed", str(seed), "--out", str(config.ROOT / "checkpoints" / run)], cwd=config.ROOT, check=True, stdout=subprocess.DEVNULL)
    trained = time.perf_counter() - t0
    from .pilot import selection_score
    final = {run: json.loads((config.ROOT / "checkpoints" / run / "report.json").read_text("utf8"))["final"] for arm in ("control", "taught") for run in runs[arm]}
    nll = {arm: round(float(np.mean([final[run]["reales"]["nll_por_accion"] for run in runs[arm]])), 6) for arm in ("control", "taught")}
    lessons = {run: on_lessons(run, sets) for names in runs.values() for run in names} if a.teach else None
    from ..agents import suite
    play = lambda x, rivals: suite.run(x, rivals, a.pairs, a.seeds, schedule_seed=a.schedule_seed)
    played = {run: play(run, ["heuristic", a.parent] if arm == "taught" else ["heuristic"]) for arm, names in runs.items() for run in names}
    taught = played[runs["taught"][0]]
    vs = {arm: merge([played[run]["matchups"][0] for run in names]) for arm, names in runs.items()}
    direct = merge([played[run]["matchups"][1] for run in runs["taught"]])
    decision = decide(vs, direct, nll, a.rehearsal)
    decision["elegida"] = min(runs["taught"], key=lambda run: selection_score(final[run])) if decision["adoptar"] else None
    joint = lambda m: {k: m[k] for k in ("games", "winrate", "ci95_pair_bootstrap", "by_a_archetype", "rejected")}
    brief = lambda m: {k: m[k] for k in ("a", "b", "games", "winrate", "ci95_pair_bootstrap", "rejected", "per_seed")}
    report = {"fecha": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "argumentos": vars(a), "regla": RULE, "faltaban": missing, "lecciones": info,
              "redes": runs, "nll_reales": nll, "ajuste_a_correcciones": lessons, "conjunto": {**{f"{k}_heuristico": joint(m) for k, m in vs.items()}, "taught_anterior": joint(direct)},
              "partidas": [brief(m) for r in played.values() for m in r["matchups"]],
              "decision": decision, "evaluacion": taught["data"], "codigo": taught["code"],
              "segundos": {"entrenar": round(trained, 1), "total": round(time.perf_counter() - t0, 1)}}
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
    print(json.dumps({k: report[k] for k in ("nll_reales", "ajuste_a_correcciones", "conjunto", "decision", "segundos")}, ensure_ascii=False, indent=1))
    print(report_path)


if __name__ == "__main__":
    main()
