"""Evaluación de un autojuego (37): elige una versión del run y la confirma frente a la red de la que partió.

La regla está fijada antes de entrenar. Las versiones candidatas se indican de antemano, se eligen en unas parejas de
equipos y se confirman en otras. No entrena, no exporta a ONNX ni cambia el rival de la aplicación.

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.selfplay_trial --run mc-ppo --parent pilot-… \\
        --versions 26 51 76 101 --name mc6-20261226

`--only-nll` mide solo el ajuste a las decisiones reales, sin jugar. Sirve para vigilar el olvido. Se puede interrumpir y
repetir: conserva los cruces terminados. Escribe `checkpoints/pilot-<nombre>-v…` y `runs/base/<nombre>/`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import torch

from .. import config
from ..dist.checkpoints import CheckpointStore
from .base_trial import RULE as BASE, by_teams, decide, paired, play

NLL_CAP = 1.642             # 1,622 de mc2-r35-20261218, la red de la aplicación el 25/12/2026, más el margen de 0,02
RULE = {"candidatas": "solo las versiones indicadas en --versions, fijadas antes de entrenar, con NLL real de validación <= 1,642",
        "eleccion": "la candidata con más victorias contra el heurístico en las parejas de selección. En caso de empate, la de menor versión",
        "mejora_heuristico": BASE["mejora_heuristico"].replace("la red anterior", "la red de partida"),
        "no_retrocede": BASE["no_retrocede"].replace("la red anterior", "la red de partida"),
        "datos_reales": "la NLL en decisiones reales de validación no pasa de 1,642: la de la red de la aplicación (1,622) más 0,02",
        "legalidad": BASE["legalidad"],
        "heuristico": "la IA por reglas que megaevoluciona (`heuristic`). `heuristic-v2`, que no lo hacía, no decide",
        "hito": "aparte de la adopción: más del 50 % contra el heurístico con límite inferior del IC 95 % por parejas > 50 %",
        "informativo": "MCTS y el intervalo que remuestrea equipos no deciden"}
SELECT, CONFIRM = 20261231, 20270101        # sorteos sin usar. La confirmación excluye las parejas de la selección


def real_nll(nets: dict, report: dict) -> dict[str, dict]:
    """NLL en las decisiones reales de validación con las que se midió la red de partida."""
    from .pilot import evaluate, from_decisions, real_split, tensors
    old = report["argumentos"]
    _, rows, info = real_split(config.ROOT / old["real"], config.ROOT / old["manifest"])
    if info["manifest"] != report["datos"]["reales"]["manifest"]:
        raise ValueError("El reparto de decisiones reales no es el de la red de partida")
    data = tensors(from_decisions(rows))
    return {k: evaluate(net, data) for k, net in nets.items()}


def as_pilot(folder: Path, ck: dict, parent: dict, row: dict, run: str) -> None:
    """Guarda una versión con el formato de los pilotos, que es el que leen la evaluación y la exportación."""
    from ..serve.compat import fingerprint
    from .model import obs_version_of
    folder.mkdir(parents=True, exist_ok=True)
    args = {**parent["argumentos"], "epochs": ck["version"], "selfplay_run": run}
    torch.save({"state": ck["state"], "format": config.DEFAULT_FORMAT, "version": f"{run}-v{ck['version']}", "args": args,
                "observation": fingerprint(obs_version_of(ck["state"]))}, folder / "pilot.pt")
    report = {"formato": config.DEFAULT_FORMAT, "observacion": obs_version_of(ck["state"]), "argumentos": args, "datos": parent["datos"],
              "sha256": hashlib.sha256((folder / "pilot.pt").read_bytes()).hexdigest(), "parent_sha256": parent["sha256"],
              "autojuego": {"run": run, "version": ck["version"], "decisiones": ck["meta"].get("steps", 0)}, "final": {"reales": row}}
    (folder / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")


def choose(selection: dict[int, dict], nll: dict[int, float]) -> int | None:
    """Versión elegida según RULE, o None si ninguna conserva el ajuste a las decisiones reales."""
    valid = [v for v in sorted(selection) if nll[v] <= NLL_CAP]
    return max(valid, key=lambda v: selection[v]["winrate"]) if valid else None


def verdict(new: dict, old: dict, direct: dict, nll: float) -> dict:
    """Las cuatro condiciones de adopción y, aparte, el hito."""
    out = decide(new, old, direct, (nll, nll))
    checks = {**out["comprobaciones"], "datos_reales": nll <= NLL_CAP}
    return {**out, "adoptar": all(checks.values()), "comprobaciones": checks, "hito_supera_reglas": new["winrate"] > .5 and new["ci95_pair_bootstrap"][0] > .5}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True, help="carpeta de checkpoints/ con las versiones del autojuego")
    ap.add_argument("--parent", required=True, help="red de partida")
    ap.add_argument("--versions", type=int, nargs="+", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--pairs", type=int, default=60, help="parejas de selección y de MCTS")
    ap.add_argument("--confirm-pairs", type=int, default=240)
    ap.add_argument("--schedules", type=int, nargs=2, default=[SELECT, CONFIRM])
    ap.add_argument("--only-nll", action="store_true")
    ap.add_argument("--jobs", type=int, default=2, help="cruces a la vez")
    a = ap.parse_args()
    config.require_sim()
    say = lambda **k: print(json.dumps(k, ensure_ascii=False), flush=True)
    root, store = config.ROOT / "checkpoints", CheckpointStore(config.CHECKPOINT_DIR / a.run)
    parent = json.loads((root / a.parent / "report.json").read_text("utf8"))
    first = store.load(min(store.versions()))["meta"]
    if first.get("init_sha256", parent["sha256"]) != parent["sha256"]:
        raise SystemExit(f"{a.run} no partió de {a.parent}")
    from .neural_agent import load_net
    cks = {v: store.load(v) for v in a.versions}
    rows = real_nll({v: load_net(ck) for v, ck in cks.items()}, parent)
    nll = {v: r["nll_por_accion"] for v, r in rows.items()}
    say(nll_real=nll, partida=parent["final"]["reales"]["nll_por_accion"], limite=NLL_CAP)
    if a.only_nll:
        return
    from ..agents.suite import load_eval_pool, pairs as draw
    select, confirm = a.schedules
    exclude = ((select, a.pairs),)
    schedule = draw(len(load_eval_pool(config.DEFAULT_FORMAT)[0]), a.confirm_pairs, confirm, exclude)
    folder = config.ROOT / "runs" / "base" / a.name
    folder.mkdir(parents=True, exist_ok=True)
    protocol = {"argumentos": {k: v for k, v in vars(a).items() if k not in ("jobs", "only_nll")}, "regla": RULE}
    file = folder / "protocolo.json"
    if file.exists():
        if json.loads(file.read_text("utf8")) != protocol:
            raise SystemExit(f"{file} tiene otro protocolo. Usa otro --name.")
    else:
        file.write_text(json.dumps(protocol, ensure_ascii=False, indent=1), encoding="utf8")
    name = {v: f"pilot-{a.name}-v{v}" for v in a.versions}
    for v, ck in cks.items():
        if not (root / name[v] / "report.json").exists():
            as_pilot(root / name[v], ck, parent, rows[v], a.run)

    def matches(jobs: list[tuple]) -> list[dict]:
        with ProcessPoolExecutor(a.jobs) as pool:
            todo = [pool.submit(play, str(folder), *job) for job in jobs]
            out = []
            for (x, rival, sorteo, *_), f in zip(jobs, todo):
                out.append(m := f.result())
                say(cruce=f"{x} - {rival}", sorteo=sorteo, victorias=m["winrate"], ic95=m["ci95_pair_bootstrap"], segundos=m["seconds"])
        return out

    valid = [v for v in a.versions if nll[v] <= NLL_CAP]
    brief = lambda m: {k: m[k] for k in ("games", "winrate", "ci95_pair_bootstrap", "by_a_archetype", "rejected", "illegal", "unfinished", "seconds")}
    selection = dict(zip(valid, matches([(name[v], "heuristic", select, a.pairs, [7]) for v in valid])))
    chosen = choose(selection, nll)
    report = {**protocol, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "nll_reales": nll, "seleccion": {v: brief(m) for v, m in selection.items()},
              "elegida": chosen, "decision": {"adoptar": False, "motivo": "ninguna candidata conserva el ajuste a las decisiones reales"}}
    if chosen is not None:
        x = name[chosen]
        games = [(x, "heuristic"), (a.parent, "heuristic"), (x, a.parent), (x, "mcts"), (a.parent, "mcts")]
        new, old, direct, *mcts = matches([(p, q, confirm, a.pairs if q == "mcts" else a.confirm_pairs, [7, 19], exclude) for p, q in games])
        decision = verdict(new, old, direct, nll[chosen])
        decision["mejora_frente_a_anterior"]["ic95_por_equipos"] = by_teams(new, old, schedule)
        report |= {"decision": decision, "confirmacion": {"heuristico": brief(new), "heuristico_partida": brief(old), "directo": brief(direct),
                                                          "mcts": brief(mcts[0]), "mcts_partida": brief(mcts[1]), "mejora_mcts": paired(*mcts)}}
    (folder / "informe.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
    say(elegida=chosen, decision=report["decision"], informe=str(folder / "informe.json"))


if __name__ == "__main__":
    main()
