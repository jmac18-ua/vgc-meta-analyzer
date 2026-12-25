"""Colección provisional para un reglamento sin estadísticas de Smogon (02c).

Parte de lo que hay: las hojas de equipo abiertas de las partidas públicas guardadas y la colección de un reglamento
hermano cuyos equipos también son legales. Primero van los equipos vistos; el resto son equipos del hermano con
algunos Pokémon cambiados por sets vistos. Las hojas no enseñan los puntos de estadística: se toman de la colección
hermana (misma especie y naturaleza) o, si no hay, se deducen de la naturaleza.

No sirve para entrenar ni para medir el metajuego: `read_pool` la rechaza. Cuando existan estadísticas se sustituye
con `python -m vgc_ai.data.etl --format …`.

    python -m vgc_ai.data.provisional --format gen9championsvgc2026regmd --base gen9championsvgc2026regmc
    python -m vgc_ai.data.provisional … --eval 100      -> equipos de evaluación aparte (vgc_ai/agents/suite.py)
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sqlite3
from pathlib import Path

from .. import config
from . import dex
from .teams import archetype
from .validation import showdown

SOURCE = "provisional"
# Naturaleza -> (estadística que sube, estadística que baja).
NATURES = {n: p for n, p in zip(
    "lonely brave adamant naughty bold relaxed impish lax timid hasty jolly naive modest mild quiet rash calm gentle sassy careful".split(),
    [("atk", "def"), ("atk", "spe"), ("atk", "spa"), ("atk", "spd"), ("def", "atk"), ("def", "spe"), ("def", "spa"), ("def", "spd"),
     ("spe", "atk"), ("spe", "def"), ("spe", "spa"), ("spe", "spd"), ("spa", "atk"), ("spa", "def"), ("spa", "spe"), ("spa", "spd"),
     ("spd", "atk"), ("spd", "def"), ("spd", "spe"), ("spd", "spa")])}
STATS = ("hp", "atk", "def", "spa", "spd", "spe")
SWAP, NEW = 0.5, 0.35                 # cambios por Pokémon y equipos con una especie que el hermano prohíbe
_id = dex.to_id


def sheets(db: Path, fmt: str) -> list[list[dict]]:
    """Equipos distintos de las hojas abiertas del reglamento, por sala."""
    rooms = config.rule(fmt)["rooms"]
    con = sqlite3.connect(f"{db.resolve().as_uri()}?mode=ro", uri=True)
    try:
        rows = con.execute(f"SELECT o.details FROM battles b JOIN observations o USING(room) WHERE b.format IN ({','.join('?' * len(rooms))}) "
                           "ORDER BY b.room", rooms).fetchall()
    finally:
        con.close()
    found = {}
    for (raw,) in rows:
        for e in (json.loads(raw or "{}").get("public") or {}).get("events", []):
            team = (e.get("sheet") or {}).get("team") or []
            if len(team) == config.mechanics(fmt)["teamSize"]:
                key = tuple(sorted((_id(m["species"]), _id(m["item"]), *sorted(map(_id, m["moves"]))) for m in team))
                found.setdefault(key, team)
    return list(found.values())


def spread_for(mon: dict, known: dict, fmt: str) -> str:
    """Reparto en formato packed: el de la colección hermana o uno deducido de la naturaleza y los ataques."""
    name, nature = _id(mon["species"]), _id(mon["nature"])
    for key in ((name, nature), (name, None)):
        if known.get(key) and (key[1] or NATURES.get(nature, ("", ""))[0] != "spe"):
            return known[key][0]
    cats = [(dex.move(_id(m), fmt) or {}).get("cat") for m in mon["moves"]]
    offense = "atk" if cats.count("Physical") >= cats.count("Special") else "spa"
    up, _ = NATURES.get(nature, ("", ""))
    points = {offense: 32, "spe" if up == "spe" else "hp": 32}
    points["hp" if up == "spe" else "spd"] = 2
    return ",".join(str(points.get(s, "")) for s in STATS)


def pack(mon: dict, known: dict, fmt: str) -> str:
    moves = ",".join(_id(m) for m in mon["moves"])
    return f"{mon['species']}||{_id(mon['item'])}|{_id(mon['ability'])}|{moves}|{mon['nature']}|{spread_for(mon, known, fmt)}||||50|"


def _name(packed: str) -> str:
    part = packed.split("|")
    return part[1] or part[0]


def fingerprint(packed: str) -> tuple:
    """El mismo equipo en otro orden es el mismo equipo."""
    return tuple(sorted(packed.split("]")))


class _Votes:
    """Lo mínimo que mira `archetype`: los movimientos."""
    def __init__(self, packed):
        self.moves = packed.split("|")[4].split(",")


def build(seen: list[list[dict]], base: list[list], fmt: str, base_fmt: str, n: int = 200, seed: int = 0,
          exclude: set | None = None) -> tuple[list[list], int]:
    """(equipos [arquetipo, packed], cuántos son hojas vistas tal cual). Todos pasan el validador de `fmt`.
    `exclude`: colección de la que hay que separarse (huellas de `fingerprint`); entonces no se incluyen las hojas."""
    rng = random.Random(seed)
    known: dict = {}
    for _, packed in base:
        for mon in packed.split("]"):
            part = mon.split("|")
            for key in ((_id(_name(mon)), _id(part[5])), (_id(_name(mon)), None)):
                known.setdefault(key, []).append(part[6])
    real = ["]".join(pack(m, known, fmt) for m in team) for team in seen]
    sets: dict[str, list[str]] = {}
    for team in real:
        for mon in team.split("]"):
            if mon not in sets.setdefault(_id(_name(mon)), []):
                sets[_id(_name(mon))].append(mon)
    names = sorted({*sets, *(_id(_name(m)) for _, t in base for m in t.split("]"))})
    bases = dict(zip(names, showdown(fmt, names=names)))

    def trial(k):
        """Un equipo del hermano con esa especie sin objeto: lo prohibido podría ser el objeto y no la especie."""
        part = sets[k][0].split("|")
        part[2] = ""
        return "]".join(["|".join(part), *[m for m in base[0][1].split("]") if bases[_id(_name(m))] != bases[k]][:5]])
    seen_names = sorted(sets)
    trials = [trial(k) for k in seen_names]
    new = [k for k, before, now in zip(seen_names, showdown(base_fmt, teams=trials), showdown(fmt, teams=trials)) if before and not now] if trials else []

    out = [t for t, bad in zip(real, showdown(fmt, teams=real)) if not bad] if real and exclude is None else []
    used, count = {fingerprint(t) for t in out} | (exclude or set()), len(out)
    for _ in range(8):
        if len(out) >= n:
            break
        batch = []
        while len(batch) < n:
            team = rng.choice(base)[1].split("]")
            for i, mon in enumerate(team):
                if (own := sets.get(_id(_name(mon)))) and rng.random() < SWAP:
                    team[i] = rng.choice(own)
            if new and rng.random() < NEW:
                team[rng.randrange(len(team))] = rng.choice(sets[rng.choice(new)])
            items = [m.split("|")[2] for m in team]
            packed = "]".join(team)
            if len(set(items)) == len(items) and len({bases[_id(_name(m))] for m in team}) == len(team) and fingerprint(packed) not in used:
                used.add(fingerprint(packed))
                batch.append(packed)
        out += [t for t, bad in zip(batch, showdown(fmt, teams=batch)) if not bad]
    if len(out) < n:
        raise ValueError(f"Solo se pudieron formar {len(out)} de {n} equipos legales")
    return [[archetype([_Votes(m) for m in t.split("]")]), t] for t in out[:n]], count


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--format", required=True)
    ap.add_argument("--base", required=True, help="reglamento hermano con colección, cuyos equipos también son legales")
    ap.add_argument("--db", type=Path, default=config.ROOT / "data" / "showdown.sqlite")
    ap.add_argument("--teams", type=int, default=200)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--eval", type=int, metavar="N", help="crear N equipos de evaluación distintos de los de la colección")
    a = ap.parse_args()
    config.require_build(a.format)
    if config.rule(a.format).get("stats"):
        raise SystemExit(f"{a.format} ya tiene estadísticas: usa python -m vgc_ai.data.etl")
    base = json.loads(config.pool_path(a.base).read_text(encoding="utf8"))
    seen = sheets(a.db, a.format)
    if a.eval:
        from ..agents.suite import EVAL_SEED, eval_pool_path
        used = {fingerprint(t) for _, t in json.loads(config.pool_path(a.format).read_text(encoding="utf8"))["teams"]}
        teams, _ = build(seen, base["teams"], a.format, a.base, a.eval, EVAL_SEED, used)
        with eval_pool_path(a.format).open("x", encoding="utf8") as target:       # nunca se sustituye en silencio
            json.dump({"format": a.format, "purpose": "evaluación (16): no usar para entrenar", "source": SOURCE, "seed": EVAL_SEED,
                       "teams": teams}, target, ensure_ascii=False)
        print(json.dumps({"archivo": str(eval_pool_path(a.format)), "equipos": len(teams)}, ensure_ascii=False))
        return
    teams, real = build(seen, base["teams"], a.format, a.base, a.teams, a.seed)
    path = config.pool_path(a.format)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps({"format": a.format, "source": SOURCE, "base": a.base, "baseMonth": base.get("month"), "seed": a.seed,
                                "sheets": len(seen), "real": real, "teams": teams}, ensure_ascii=False), encoding="utf8")
    os.replace(temp, path)
    print(json.dumps({"archivo": str(path), "equipos": len(teams), "vistos": real}, ensure_ascii=False))


if __name__ == "__main__":
    main()
