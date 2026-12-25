"""Ensayo de una red base nueva (32c y 32d): cuántas partidas simuladas y cuánto peso real convienen, y con qué observación.

Entrena desde cero una red por versión de la observación, cantidad de partidas, peso de las reales y semilla. Todas comparten decisiones
reales, reparto, validación y equipos. Una primera tanda de parejas elige la variante y otra distinta la confirma frente
a la red anterior, para no premiar a la que tuvo suerte en la selección. La regla está fijada antes de ver resultados.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.base_trial --parent mc2-r35-20261218 --name mc4-20261224

Se puede interrumpir y repetir: conserva las partidas, las redes y los cruces terminados. No exporta a ONNX ni cambia el
rival de la aplicación. Escribe `checkpoints/pilot-<nombre>-…` y `runs/base/<nombre>/`.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from itertools import product
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from .. import config
from .teach_trial import illegal, merge, pair_scores

RULE = {"variante": "la de mayor media de victorias contra el heurístico en las parejas de selección, juntando sus semillas",
        "red": "dentro de la variante, la de mejor validación (media de NLL simulada y real), no la que más gana",
        "mejora_heuristico": "confirmación: la diferencia por parejas frente a la red anterior contra el heurístico tiene límite inferior > 0",
        "no_retrocede": "confirmación: gana al menos el 50 % a la red anterior, con límite inferior >= 45 %",
        "datos_reales": "la NLL en decisiones reales de validación no empeora más de 0,02 frente a la red anterior",
        "legalidad": "ninguna jugada que la petición ya prohibiera. No cuentan los rechazos por información oculta, como Sellar"}
SELECT, CONFIRM = 20261226, 20261227                 # sorteos de 32c. Cada ensayo nuevo debe usar otros


def play(folder: str, x: str, rival: str, schedule: int, pairs: int, seeds: list[int], exclude: tuple = ()) -> dict:
    """Un cruce, guardado en disco para poder continuar. Cada jugada depende de la semilla, no del proceso que la calcula."""
    from ..agents import suite
    saved = Path(folder) / f"{schedule}-{x}-{rival}.json"
    if not saved.exists():
        text = json.dumps(suite.run(x, [rival], pairs, seeds, schedule_seed=schedule, exclude=exclude), ensure_ascii=False)
        tmp = saved.with_suffix(".tmp")
        tmp.write_text(text, encoding="utf8")
        tmp.replace(saved)
    return json.loads(saved.read_text("utf8"))["matchups"][0]


def paired(a: dict, b: dict) -> dict:
    """Diferencia de puntuación entre dos cruces con las mismas parejas y el mismo rival."""
    from ..agents.suite import cluster_bootstrap
    diff = pair_scores(a) - pair_scores(b)
    low, high = cluster_bootstrap(diff.tolist())
    return {"media": round(float(diff.mean()), 4), "ic95": [round(low, 4), round(high, 4)]}


def by_teams(a: dict, b: dict, schedule: list[tuple[int, int]], reps: int = 2000) -> list[float]:
    """Intervalo de la misma diferencia remuestreando equipos. Las parejas comparten equipos, así que el otro es optimista."""
    diff, teams = pair_scores(a) - pair_scores(b), np.array(schedule)
    n, rng = int(teams.max()) + 1, np.random.default_rng(0)
    means = []
    for _ in range(reps):
        times = np.bincount(rng.integers(0, n, n), minlength=n)
        w = times[teams[:, 0]] * times[teams[:, 1]]
        if w.sum():
            means.append(float((diff * w).sum() / w.sum()))
    return [round(float(np.percentile(means, q)), 4) for q in (2.5, 97.5)]


def choose(arms: dict[str, dict], validation: dict[str, dict[str, float]]) -> tuple[str, str]:
    """(variante, red) según RULE. `arms`: cruce conjunto de cada variante; `validation`: NLL de cada una de sus redes."""
    arm = max(arms, key=lambda k: arms[k]["winrate"])
    return arm, min(validation[arm], key=validation[arm].get)


def decide(new: dict, old: dict, direct: dict, nll: tuple[float, float]) -> dict:
    """`new` y `old`: cruces de la red elegida y la anterior contra el heurístico. `direct`: elegida contra anterior."""
    gain = paired(new, old)
    checks = {"mejora_heuristico": gain["ic95"][0] > 0,
              "no_retrocede": direct["winrate"] >= .5 and direct["ci95_pair_bootstrap"][0] >= .45,
              "datos_reales": nll[0] - nll[1] <= .02,
              "legalidad": illegal(new) + illegal(direct) == 0}
    return {"adoptar": all(checks.values()), "comprobaciones": checks, "mejora_frente_a_anterior": gain}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--parent", required=True, help="red en uso, de la que se toman datos reales, reparto y mezcla")
    ap.add_argument("--name", required=True)
    ap.add_argument("--obs", type=int, nargs="+", default=[1, 2])
    ap.add_argument("--sizes", type=int, nargs="+", default=[200, 1000, 3500])
    ap.add_argument("--train-seeds", type=int, nargs="+", default=[1, 2, 3])
    ap.add_argument("--data-seed", type=int, default=3007)
    ap.add_argument("--sim-eval", type=int, default=125)
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--patience", type=int, default=3)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--pairs", type=int, default=60, help="parejas de selección y de MCTS")
    ap.add_argument("--confirm-pairs", type=int, default=60)
    ap.add_argument("--real-weights", type=float, nargs="+", help="peso de las decisiones reales; por defecto, el de la red en uso")
    ap.add_argument("--schedules", type=int, nargs=2, default=[SELECT, CONFIRM], help="sorteos de selección y confirmación, sin usar antes")
    ap.add_argument("--reference", nargs="*", default=[], help="redes ya entrenadas que se miden en la selección sin poder ser elegidas")
    ap.add_argument("--jobs", type=int, default=2, help="cruces a la vez")
    a = ap.parse_args()
    root = config.ROOT
    folder = root / "runs" / "base" / a.name
    folder.mkdir(parents=True, exist_ok=True)
    protocol = {"argumentos": {k: v for k, v in vars(a).items() if k != "jobs"}, "regla": RULE}
    file = folder / "protocolo.json"
    if file.exists():
        if json.loads(file.read_text("utf8")) != protocol:
            raise SystemExit(f"{file} tiene otro protocolo. Usa otro --name.")
    else:
        file.write_text(json.dumps(protocol, ensure_ascii=False, indent=1), encoding="utf8")
    parent = json.loads((root / "checkpoints" / a.parent / "report.json").read_text("utf8"))
    old = parent["argumentos"]
    base = [sys.executable, "-B", "-m", "vgc_ai.train.pilot", "--sim-cache", "--compact", "--games", "0"]
    for key in ("real", "manifest", "bs", "eps"):
        base += ["--" + key.replace("_", "-"), str(old[key])]
    for key in ("data_seed", "sim_eval", "epochs", "patience", "lr", "threads"):
        base += ["--" + key.replace("_", "-"), str(getattr(a, key))]
    # Primero las pequeñas: cualquier fallo del circuito aparece pronto.
    weights, (select, confirm) = a.real_weights or [old["real_weight"]], a.schedules
    label = lambda n, o, w: f"o{o}-s{n}" + (f"-r{round(100 * w)}" if len(weights) > 1 else "")
    arms = {label(n, o, w): [(f"pilot-{a.name}-{label(n, o, w)}-{s}", o, n, w, s) for s in a.train_seeds] for n, o, w in product(a.sizes, a.obs, weights)}
    say = lambda **k: print(json.dumps(k, ensure_ascii=False), flush=True)
    reports = {}
    for arm, nets in arms.items():
        for run, o, n, w, s in nets:
            out = root / "checkpoints" / run
            if not (out / "report.json").exists():
                subprocess.run([*base, "--obs", str(o), "--sim-train", str(n), "--real-weight", str(w), "--seed", str(s), "--out", str(out)],
                               cwd=root, check=True, stdout=subprocess.DEVNULL)
            r = reports[run] = json.loads((out / "report.json").read_text("utf8"))
            f = r["final"]
            say(red=run, epoca=f["epoca"], nll_sim=f["simuladas"]["nll_por_accion"], nll_real=f["reales"]["nll_por_accion"],
                segundos=r["recursos"]["segundos"]["total"], pico_mb=r["recursos"]["memoria_pico_mb"])

    def matches(jobs: list[tuple[str, str, int, int, list[int]]]) -> list[dict]:
        with ProcessPoolExecutor(a.jobs) as pool:
            todo = [pool.submit(play, str(folder), x, rival, schedule, pairs, seeds) for x, rival, schedule, pairs, seeds in jobs]
            out = []
            for (x, rival, schedule, *_), f in zip(jobs, todo):
                out.append(m := f.result())
                say(cruce=f"{x} - {rival}", sorteo=schedule, victorias=m["winrate"], ic95=m["ci95_pair_bootstrap"], segundos=m["seconds"])
        return out

    from .pilot import selection_score
    names = [run for nets in arms.values() for run, *_ in nets]
    entrants = [*names, *a.reference, a.parent]
    first = dict(zip(entrants, matches([(x, "heuristic", select, a.pairs, [7]) for x in entrants])))
    selected, previous = {arm: merge([first[run] for run, *_ in nets]) for arm, nets in arms.items()}, first[a.parent]
    validation = {arm: {run: selection_score(reports[run]["final"]) for run, *_ in nets} for arm, nets in arms.items()}
    arm, run = choose(selected, validation)
    say(variante=arm, red=run)
    # Los cruces contra MCTS son informativos: no deciden.
    games = [(run, "heuristic"), (a.parent, "heuristic"), (run, a.parent), (run, "mcts"), (a.parent, "mcts")]
    new, before, direct, *mcts = matches([(x, y, confirm, a.pairs if y == "mcts" else a.confirm_pairs, [7, 19]) for x, y in games])
    decision = decide(new, before, direct, tuple(r["final"]["reales"]["nll_por_accion"] for r in (reports[run], parent)))
    from ..agents.suite import load_eval_pool, pairs as draw
    decision["mejora_frente_a_anterior"]["ic95_por_equipos"] = by_teams(new, before, draw(len(load_eval_pool(config.DEFAULT_FORMAT)[0]), a.confirm_pairs, seed=confirm))
    brief = lambda m: {k: m[k] for k in ("games", "winrate", "ci95_pair_bootstrap", "by_a_archetype", "rejected", "illegal") if k in m}
    report = {**protocol, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "variante": arm, "red": run, "decision": decision,
              "seleccion": {**{k: brief(m) for k, m in selected.items()}, "anterior": brief(previous)},
              "referencia": brief(merge([first[x] for x in a.reference])) if a.reference else None,
              "efecto_observacion": {str(n): paired(selected[f"o2-s{n}"], selected[f"o1-s{n}"]) for n in a.sizes} if set(a.obs) == {1, 2} and len(weights) == 1 else None,
              "validacion": {k: {r: round(v, 6) for r, v in x.items()} for k, x in validation.items()},
              "confirmacion": {"heuristico": brief(new), "heuristico_anterior": brief(before), "directo": brief(direct),
                               "mcts": brief(mcts[0]), "mcts_anterior": brief(mcts[1]), "mejora_mcts": paired(*mcts)},
              "nll_reales": {"nueva": reports[run]["final"]["reales"]["nll_por_accion"], "anterior": parent["final"]["reales"]["nll_por_accion"]}}
    (folder / "informe.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
    say(decision=decision, informe=str(folder / "informe.json"))


if __name__ == "__main__":
    main()
