"""Contraste del tracker con el estado real del simulador (22).

Juega partidas con el puente Node y, tras cada decisión, compara lo que reconstruye el tracker de cada jugador
con el estado interno de Showdown (`truth`): especie y forma de los activos, PS, estado, cambios de
características, teracristal, clima, campo, Espacio Raro, condiciones de lado, efectos temporales y turnos que quedan. Lo propio se compara con el
valor exacto; lo del rival con lo que el jugador puede ver (PS en %, disfraz de Ilusión).

    python -m vgc_ai.sim.verify --games 100 --agent heuristic
"""
from __future__ import annotations
import argparse
import collections
import json
import math
import time

import numpy as np

from .. import config
from .actions import random_action
from .battle import Bridge, Battle
from .tracker import BOOST_KEYS, EFFECT_TURNS, EFFECTS, SIDE_CONDS, WEATHER_ALIAS
from ..data.dex import to_id

# Volátiles que la observación no modela: se cuentan para documentar el alcance, no son discrepancias.
VOLATILE_IGNORE = {"stall", "protect", "detect", "lockedmove", "mustrecharge", "choicelock", "twoturnmove", "flinch",
                   "fakeout", "perishsong", *EFFECTS}


def truth(bt: Battle) -> dict:
    bt.bridge.send(cmd="truth", id=bt.id)
    while True:
        ev = bt.bridge.recv()
        if ev.get("id") == bt.id and ev.get("ev") == "truth":
            return ev
        if ev.get("ev") == "error":
            raise RuntimeError(ev["msg"])


def _shared_percent(hp: int, maxhp: int) -> int:
    """Porcentaje que Showdown publica al rival en Reg. G (gen 9, no Champions)."""
    if hp <= 0:
        return 0
    p = math.ceil(100 * hp / maxhp)
    return 99 if p == 100 and hp < maxhp else p


def compare(bt: Battle, real: dict) -> list[tuple[str, str]]:
    """Discrepancias (categoría, detalle) entre los trackers y el estado real."""
    out: list[tuple[str, str]] = []
    for viewer in ("p1", "p2"):
        tr = bt.tr[viewer]
        for side in ("p1", "p2"):
            own = side == viewer
            for slot, t in enumerate(real[side]["active"]):
                name = tr.active[side][slot]
                m = tr.mons[side].get(name) if name else None
                where = f"{viewer}→{side}{'ab'[slot]} t{real['turn']}"
                if t is None:
                    if m is not None and not m.fainted:
                        out.append(("activo", f"{where}: el tracker ve a {m.species} y el hueco está vacío"))
                    continue
                if m is None:
                    out.append(("activo", f"{where}: el tracker no ve a {t['species']}"))
                    continue
                shown = t["illusion"] if (t["illusion"] and not own) else None
                species = shown["species"] if shown else t["species"]
                if m.species != species:
                    out.append(("forma", f"{where}: {m.species} ≠ {species}"))
                if own:
                    if abs(m.hp - t["hp"] / t["maxhp"]) > 1e-6:
                        out.append(("ps", f"{where}: {m.hp:.3f} ≠ {t['hp']}/{t['maxhp']}"))
                else:
                    if round(m.hp * 100) != _shared_percent(t["hp"], t["maxhp"]):
                        out.append(("ps", f"{where}: {m.hp * 100:.0f} % ≠ {_shared_percent(t['hp'], t['maxhp'])} %"))
                if (m.status or "") != t["status"]:
                    out.append(("estado", f"{where}: «{m.status}» ≠ «{t['status']}» ({t['species']})"))
                diff = {k: (m.boosts.get(k, 0), t["boosts"].get(k, 0)) for k in BOOST_KEYS if m.boosts.get(k, 0) != t["boosts"].get(k, 0)}
                if diff:
                    out.append(("cambios", f"{where}: {t['species']} {diff}"))
                if bool(m.terastallized) != bool(t["tera"]) or (t["tera"] and m.tera_type != t["tera"]):
                    out.append(("tera", f"{where}: {m.terastallized}/{m.tera_type} ≠ {t['tera']}"))
                seen = {"perish" if v == "perishsong" else v for v in t["volatiles"]} & set(EFFECTS)
                if seen != set(m.effects):
                    out.append(("efectos", f"{where}: {sorted(m.effects)} ≠ {sorted(seen)} ({t['species']})"))
                turns = real[side]["effects"][slot]
                for e in seen & set(m.effects):
                    got = tr.left(m.effects[e])[0] if e in EFFECT_TURNS else m.effects[e] if e == "perish" else None
                    want = min(turns.get("perishsong", 0), 3) if e == "perish" else turns.get(e)
                    if got is not None and got != want:
                        out.append(("turnos", f"{where}: a {e} le quedan {want} y el tracker cuenta {got}"))
        # campo
        weather = WEATHER_ALIAS.get(to_id(real["weather"]), "")
        if tr.weather != weather:
            out.append(("clima", f"{viewer} t{real['turn']}: «{tr.weather}» ≠ «{weather}»"))
        terrain = to_id(real["terrain"])
        if tr.terrain != terrain:
            out.append(("campo", f"{viewer} t{real['turn']}: «{tr.terrain}» ≠ «{terrain}»"))
        if tr.trick_room != ("trickroom" in real["pseudo"]):
            out.append(("espacio raro", f"{viewer} t{real['turn']}: {tr.trick_room}"))
        clocks = [("weather", real["left"]["weather"]), ("terrain", real["left"]["terrain"]), ("trickroom", real["left"].get("trickroom", 0))]
        clocks += [((side, c), real[side]["left"].get(c, 0)) for side in ("p1", "p2") for c in SIDE_CONDS]
        for where, want in clocks:
            low, high = tr.left(tr.timers.get(where))
            forever = where == "weather" and to_id(real["weather"]) in ("desolateland", "primordialsea")
            if not low <= want <= high and not forever:
                out.append(("turnos", f"{viewer} t{real['turn']}: a {where} le quedan {want} y el tracker cuenta {low}–{high}"))
        for side in ("p1", "p2"):
            for cond in SIDE_CONDS:
                if (cond in tr.side_cond[side]) != (cond in real[side]["conditions"]):
                    out.append(("lado", f"{viewer}→{side} t{real['turn']}: {cond} {'falta' if cond in real[side]['conditions'] else 'sobra'}"))
    return out


def volatiles(real: dict) -> collections.Counter:
    c = collections.Counter()
    for side in ("p1", "p2"):
        for t in real[side]["active"]:
            for v in (t or {}).get("volatiles", []):
                if v not in VOLATILE_IGNORE:
                    c[v] += 1
    return c


def run(games: int = 50, agent: str = "random", seed: int = 0, fmt: str = config.DEFAULT_FORMAT, examples: int = 3) -> dict:
    """Juega `games` partidas y devuelve el recuento de discrepancias, rechazos y volátiles no modelados."""
    pool = json.loads(config.pool_path(fmt).read_text(encoding="utf8"))
    if pool.get("format") != fmt:
        raise ValueError("la colección no corresponde al reglamento")
    teams = [t[1] for t in pool["teams"]]
    rng = np.random.default_rng(seed)
    heuristic = None
    if agent == "heuristic":
        from ..agents.heuristic import HeuristicAgent
        heuristic = {s: HeuristicAgent(seed=seed + i) for i, s in enumerate(("p1", "p2"))}
    bridge = Bridge()
    found: collections.Counter = collections.Counter()
    samples: dict[str, list[str]] = collections.defaultdict(list)
    vol: collections.Counter = collections.Counter()
    checks = rejected = turns = finished = 0
    t0 = time.time()
    try:
        for g in range(games):
            a, b = teams[rng.integers(len(teams))], teams[rng.integers(len(teams))]
            bt = Battle(bridge, a, b, seed=[seed + 1, g + 1, 7, 11])
            for k in range(400):
                if bt.ended:
                    break
                pending = bt.pending()
                if heuristic:
                    acts = {s: heuristic[s].act(bt.tr[s], None, m) for s, m in pending.items()}
                else:
                    acts = {s: random_action(m, rng) for s, m in pending.items()}
                bt.submit(acts)
                if bt.ended:
                    break
                real = truth(bt)
                checks += 1
                vol += volatiles(real)
                for cat, detail in compare(bt, real):
                    found[cat] += 1
                    if len(samples[cat]) < examples:
                        samples[cat].append(detail)
            rejected += bt.fallbacks
            turns += bt.tr["p1"].turn
            finished += bt.ended
            bt.close()
    finally:
        bridge.close()
    return {"format": fmt, "agent": agent, "games": games, "finished": finished, "turns": turns, "checks": checks,
            "rejected": rejected, "discrepancies": dict(found), "examples": dict(samples),
            "unmodelled_volatiles": dict(vol.most_common(15)), "seconds": round(time.time() - t0, 1)}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--games", type=int, default=50)
    ap.add_argument("--agent", choices=("random", "heuristic"), default="random")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    print(json.dumps(run(a.games, a.agent, a.seed), ensure_ascii=False, indent=1))
