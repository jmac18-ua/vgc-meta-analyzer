"""Confirmación única de una red ya entrenada (32e), con parejas de equipos que no salieron en sus ensayos anteriores.

Aplica las mismas condiciones que `base_trial` y no entrena, no exporta a ONNX ni cambia el rival de la aplicación.
`--exclude sorteo:parejas` retira las parejas ya jugadas. Se juegan todas las que quedan, así que no hay otra tanda posible.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.confirm_trial --net pilot-… --parent mc2-r35-20261218 \\
        --name mc5b-20261224 --schedule 20261230 --exclude 20261228:60 20261229:240 --seeds 23 31

Se puede interrumpir y repetir: conserva los cruces terminados. Escribe `runs/base/<nombre>/`.
"""
from __future__ import annotations

import argparse
import json
import time
from concurrent.futures import ProcessPoolExecutor

from .. import config
from .base_trial import RULE, by_teams, decide, play


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--net", required=True)
    ap.add_argument("--parent", required=True, help="red en uso")
    ap.add_argument("--name", required=True)
    ap.add_argument("--schedule", type=int, required=True, help="sorteo sin usar antes")
    ap.add_argument("--exclude", nargs="+", required=True, help="sorteo:parejas de los ensayos anteriores de la red")
    ap.add_argument("--seeds", type=int, nargs="+", required=True)
    ap.add_argument("--pairs", type=int, help="solo para ensayar el circuito; por defecto, todas las que quedan")
    ap.add_argument("--jobs", type=int, default=2, help="cruces a la vez")
    a = ap.parse_args()
    from ..agents.suite import load_eval_pool, pairs as draw
    exclude = tuple(tuple(map(int, x.split(":"))) for x in a.exclude)
    teams = len(load_eval_pool(config.DEFAULT_FORMAT)[0])
    schedule = draw(teams, a.pairs or teams * teams, a.schedule, exclude)
    folder = config.ROOT / "runs" / "base" / a.name
    folder.mkdir(parents=True, exist_ok=True)
    rule = {k: RULE[k] for k in ("mejora_heuristico", "no_retrocede", "datos_reales", "legalidad")}
    protocol = {"argumentos": {k: v for k, v in vars(a).items() if k != "jobs"}, "parejas": len(schedule), "regla": rule}
    file = folder / "protocolo.json"
    if file.exists():
        if json.loads(file.read_text("utf8")) != protocol:
            raise SystemExit(f"{file} tiene otro protocolo. Usa otro --name.")
    else:
        file.write_text(json.dumps(protocol, ensure_ascii=False, indent=1), encoding="utf8")
    with ProcessPoolExecutor(a.jobs) as pool:
        todo = [pool.submit(play, str(folder), x, y, a.schedule, len(schedule), a.seeds, exclude)
                for x, y in ((a.net, a.parent), (a.net, "heuristic"), (a.parent, "heuristic"))]
        direct, new, old = (f.result() for f in todo)
    nll = tuple(json.loads((config.ROOT / "checkpoints" / x / "report.json").read_text("utf8"))["final"]["reales"]["nll_por_accion"]
                for x in (a.net, a.parent))
    decision = decide(new, old, direct, nll)
    decision["mejora_frente_a_anterior"]["ic95_por_equipos"] = by_teams(new, old, schedule)
    brief = lambda m: {k: m[k] for k in ("games", "winrate", "ci95_pair_bootstrap", "per_seed", "by_a_archetype", "rejected", "illegal", "unfinished", "seconds")}
    report = {**protocol, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "decision": decision, "nll_reales": {"nueva": nll[0], "anterior": nll[1]},
              "confirmacion": {"heuristico": brief(new), "heuristico_anterior": brief(old), "directo": brief(direct)}}
    (folder / "informe.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
