"""Red base con la IA por reglas que megaevoluciona (32f): repite la receta de 32d y decide con una regla escrita antes.

Tres redes desde cero con 10.000 partidas simuladas nuevas, observación v2, peso real de 0,15 y las semillas de 32d. Solo
cambia la profesora. La red se elige por validación, sin mirar victorias, y se confirma en parejas de equipos que no
decidieron nada en 32d. Cada fase comprueba antes la memoria libre, se puede interrumpir y repetir, y se lanza aparte:

    VGC_FORMAT=gen9championsvgc2026regmc python -m vgc_ai.train.mega_trial --name mc5f-20261226 --phase generar
    … --phase entrenar
    … --phase evaluar

No exporta a ONNX, no cambia el rival de la aplicación ni empieza el autojuego. Escribe `data/sim`,
`checkpoints/pilot-<nombre>-<semilla>` y `runs/base/<nombre>/`.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager

import numpy as np

from .. import config
from ..memory import free_mb
from .base_trial import RULE as BASE, by_teams, decide, paired, play

APP, OLD = "mc2-r35-20261218", "pilot-mc5-20261224-o2-s10000-r15-2"        # red de la aplicación y red de 32d
OLD_SEEDS = [f"pilot-mc5-20261224-o2-s10000-r15-{s}" for s in (1, 2, 3)]   # misma receta con la profesora anterior
NLL_CAP = 1.642                                                            # el mismo límite que en 37: 1,622 más 0,02
MEGA = .5
RULE = {"red": "de las tres semillas, la de mejor validación (media de NLL simulada y real). No se miran sus victorias",
        "rival": "`heuristic`, la IA por reglas que megaevoluciona",
        "mejora_heuristico": BASE["mejora_heuristico"], "no_retrocede": BASE["no_retrocede"],
        "datos_reales": "la NLL en decisiones reales de validación no pasa de 1,642", "legalidad": BASE["legalidad"],
        "adoptable": "cumple las cuatro condiciones con la red de la aplicación como red anterior. Sustituirla sigue necesitando permiso del jugador",
        "partida_37": "cumple las cuatro condiciones con la red de 32d como red anterior. Si no, no se demuestra que sea mejor punto de partida y decide el jugador",
        "mega_aprendida": "no decide: contra la IA por reglas, megaevoluciona en al menos la mitad de los turnos en que puede",
        "informativo": "no deciden: MCTS, la comparación de las tres semillas de cada profesora, las megas en posiciones reales y el intervalo por equipos"}
CONFIRM, SEEDS_SCHEDULE = 20270102, 20270103        # sorteos sin usar
EXCLUDE = ((20261228, 60), (20261231, 60))          # parejas que eligieron la receta de 32d y las que elegirán la versión en 37
NEED = {"generar": 700, "entrenar": 1050, "evaluar": 900}     # MB libres para empezar: pico medido en 32d y 37, más margen


@contextmanager
def watched(folder, phase: str):
    """No empieza sin memoria suficiente y apunta el mínimo libre durante la fase."""
    before = free_mb()
    print(json.dumps({"fase": phase, "libre_mb": before, "necesario_mb": NEED[phase]}), flush=True)
    if before < NEED[phase]:
        raise SystemExit(f"Hay {before:.0f} MB libres y la fase «{phase}» necesita {NEED[phase]}. Cierra aplicaciones y repite.")
    low, stop, t0 = [before], threading.Event(), time.perf_counter()

    def sample():
        while not stop.wait(2):
            low[0] = min(low[0], free_mb())
    threading.Thread(target=sample, daemon=True).start()
    try:
        yield
    finally:
        stop.set()
        row = {"fase": phase, "libre_antes_mb": before, "libre_minimo_mb": low[0], "segundos": round(time.perf_counter() - t0, 1)}
        with open(folder / "memoria.jsonl", "a", encoding="utf8") as f:
            f.write(json.dumps(row) + "\n")
        print(json.dumps(row), flush=True)


def verdict(new: dict, old: dict, direct: dict, nll: float) -> dict:
    """Las cuatro condiciones frente a una red anterior."""
    out = decide(new, old, direct, (nll, nll))
    checks = {**out["comprobaciones"], "datos_reales": nll <= NLL_CAP}
    return {"cumple": all(checks.values()), "comprobaciones": checks, "mejora": out["mejora_frente_a_anterior"]}


def mega_rate(match: dict, side: str = "a") -> dict:
    """Con qué frecuencia usa la mega cuando la petición la ofrece: por turnos y por partidas."""
    s = match["special"][side]
    rate = lambda used, n: round(used / n, 4) if n else None
    return {**s, "por_turno": rate(s["used"], s["turns"]), "por_partida": rate(s["games_used"], s["games"])}


def real_megas(nets: dict, rows: list) -> dict:
    """En decisiones reales de validación con opción de mega y ambas acciones conocidas: jugadores y jugada preferida de cada red."""
    import torch
    from ..sim.actions import TERA_HI, TERA_LO
    from .model import policy_step
    from .pilot import from_decisions, tensors
    can = lambda d: any(d.masks[k][TERA_LO:TERA_HI].any() for k in "ab")
    d = tensors(from_decisions([r for r in rows if r.kind == "move" and min(r.label[:2]) >= 0 and can(r)]))
    used = lambda acts: int(((acts[:, :2] >= TERA_LO) & (acts[:, :2] < TERA_HI)).any(1).sum())
    out = {"turnos": len(d["act"]), "jugadores": used(d["act"])}
    with torch.no_grad():
        for name, net in nets.items():
            out[name] = used(policy_step(net, d["obs"].float(), d["ma"], d["mb"], d["ctx"], d["pick"], d["kind"], deterministic=True)[0])
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--name", required=True)
    ap.add_argument("--phase", choices=tuple(NEED), required=True)
    ap.add_argument("--games", type=int, default=10000)
    ap.add_argument("--train-seeds", type=int, nargs="+", default=[1, 2, 3])
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--confirm-pairs", type=int, default=480)
    ap.add_argument("--pairs", type=int, default=60, help="parejas de los cruces que no deciden")
    ap.add_argument("--schedules", type=int, nargs=2, default=[CONFIRM, SEEDS_SCHEDULE], help="otros solo para ensayar el circuito")
    ap.add_argument("--jobs", type=int, default=2, help="procesos a la vez al generar y al evaluar")
    a = ap.parse_args()
    config.require_sim()
    root = config.ROOT
    folder = root / "runs" / "base" / a.name
    folder.mkdir(parents=True, exist_ok=True)
    protocol = {"argumentos": {k: v for k, v in vars(a).items() if k not in ("jobs", "phase")}, "regla": RULE}
    file = folder / "protocolo.json"
    if file.exists():
        if json.loads(file.read_text("utf8")) != protocol:
            raise SystemExit(f"{file} tiene otro protocolo. Usa otro --name.")
    else:
        file.write_text(json.dumps(protocol, ensure_ascii=False, indent=1), encoding="utf8")
    say = lambda **k: print(json.dumps(k, ensure_ascii=False), flush=True)
    report_of = lambda run: json.loads((root / "checkpoints" / run / "report.json").read_text("utf8"))
    old = report_of(OLD)["argumentos"]                # la receta sale del informe de 32d, no se copia a mano
    nets = {s: f"pilot-{a.name}-{s}" for s in a.train_seeds}

    if a.phase == "generar":
        with watched(folder, a.phase):
            jobs = [subprocess.Popen([sys.executable, "-B", "-m", "vgc_ai.train.simulate", "--games", str(a.games), "--seed", str(old["data_seed"]),
                                      "--eps", str(old["eps"]), "--part", f"{k}/{a.jobs}", "--no-load"], cwd=root) for k in range(a.jobs)]
            codes = [j.wait() for j in jobs]
        if any(codes):
            raise SystemExit("La generación no ha terminado. Repite la fase: conserva los bloques hechos.")
        return

    if a.phase == "entrenar":
        base = [sys.executable, "-B", "-m", "vgc_ai.train.pilot", "--sim-cache", "--compact", "--games", "0", "--sim-train", str(a.games), "--epochs", str(a.epochs)]
        for key in ("real", "manifest", "bs", "eps", "data_seed", "sim_eval", "patience", "lr", "threads", "obs", "real_weight"):
            base += ["--" + key.replace("_", "-"), str(old[key])]
        for s, run in nets.items():
            out = root / "checkpoints" / run
            if not (out / "report.json").exists():
                with watched(folder, a.phase):
                    subprocess.run([*base, "--seed", str(s), "--out", str(out)], cwd=root, check=True, stdout=subprocess.DEVNULL)
            r = report_of(run)
            say(red=run, epoca=r["final"]["epoca"], nll_sim=r["final"]["simuladas"]["nll_por_accion"], nll_real=r["final"]["reales"]["nll_por_accion"],
                segundos=r["recursos"]["segundos"]["total"], pico_mb=r["recursos"]["memoria_pico_mb"])
        return

    from .pilot import selection_score
    reports = {run: report_of(run) for run in nets.values()}
    validation = {run: selection_score(r["final"]) for run, r in reports.items()}
    run = min(validation, key=validation.get)
    nll = reports[run]["final"]["reales"]["nll_por_accion"]
    say(red=run, validacion=validation, nll_real=nll)
    confirm, informative = a.schedules
    decisive = [(x, y, confirm, a.confirm_pairs, [7, 19], EXCLUDE) for x, y in ((run, "heuristic"), (APP, "heuristic"), (OLD, "heuristic"), (run, APP), (run, OLD))]
    extra = [(x, "heuristic", informative, a.pairs, [7], EXCLUDE) for x in (*nets.values(), *OLD_SEEDS)] + \
            [(x, "mcts", informative, a.pairs, [7], EXCLUDE) for x in (run, OLD)]
    with watched(folder, a.phase):
        with ProcessPoolExecutor(a.jobs) as pool:
            done = {}
            for job, f in [(j, pool.submit(play, str(folder), *j)) for j in decisive + extra]:
                done[job[:3]] = m = f.result()
                say(cruce=f"{job[0]} - {job[1]}", sorteo=job[2], victorias=m["winrate"], ic95=m["ci95_pair_bootstrap"], mega=mega_rate(m)["por_turno"], segundos=m["seconds"])
        import torch
        from .neural_agent import load_net
        from .pilot import real_split
        _, rows, _ = real_split(root / old["real"], root / old["manifest"])
        load = lambda x: load_net(torch.load(root / "checkpoints" / x / "pilot.pt", map_location="cpu", weights_only=True))
        on_real = real_megas({x: load(x) for x in (run, OLD, APP)}, rows)
    from ..agents.suite import load_eval_pool, pairs as draw
    schedule = draw(len(load_eval_pool(config.DEFAULT_FORMAT)[0]), a.confirm_pairs, confirm, EXCLUDE)
    new, app, before = (done[x, "heuristic", confirm] for x in (run, APP, OLD))
    decision = {}
    for key, previous, name in (("adoptable", app, APP), ("partida_37", before, OLD)):
        decision[key] = verdict(new, previous, done[run, name, confirm], nll)
        decision[key]["mejora"]["ic95_por_equipos"] = by_teams(new, previous, schedule)
    decision["mega_aprendida"] = (mega_rate(new)["por_turno"] or 0) >= MEGA
    brief = lambda m: {k: m[k] for k in ("games", "winrate", "ci95_pair_bootstrap", "per_seed", "by_a_archetype", "rejected", "illegal", "unfinished", "seconds")} | \
        {"mega": mega_rate(m), "mega_rival": mega_rate(m, "b")}
    # Media de las tres semillas de cada profesora en las mismas parejas: separa el efecto de la profesora de la suerte de una red.
    from .teach_trial import merge
    recipes = [merge([done[x, "heuristic", informative] for x in group]) for group in (nets.values(), OLD_SEEDS)]
    report = {**protocol, "fecha": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "red": run, "sha256": reports[run]["sha256"], "validacion": validation, "nll_real": nll,
              "decision": decision, "cruces": {f"{x} - {y} ({s})": brief(m) for (x, y, s), m in done.items()},
              "profesoras": {"nueva": recipes[0]["winrate"], "anterior": recipes[1]["winrate"], "diferencia": paired(*recipes)},
              "mega_en_posiciones_reales": on_real}
    (folder / "informe.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf8")
    say(decision=decision, profesoras=report["profesoras"], mega_real=on_real, informe=str(folder / "informe.json"))


if __name__ == "__main__":
    main()
