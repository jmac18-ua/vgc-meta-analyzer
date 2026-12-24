"""Generador de pools de equipos válidos (formato packed) a partir del meta de Smogon."""
from __future__ import annotations
import argparse
import json
import os
import random
from pathlib import Path

from . import dex
from .. import config
from .validation import showdown
from .sets import SetSampler
from .store import Store

RESTRICTED = {
    "Koraidon", "Miraidon", "Mewtwo", "Lugia", "Ho-Oh", "Kyogre", "Groudon", "Rayquaza", "Dialga", "Palkia",
    "Giratina", "Giratina-Origin", "Reshiram", "Zekrom", "Kyurem", "Kyurem-Black", "Kyurem-White",
    "Necrozma-Dusk-Mane", "Necrozma-Dawn-Wings", "Zacian", "Zacian-Crowned", "Zamazenta", "Zamazenta-Crowned",
    "Eternatus", "Calyrex-Ice", "Calyrex-Shadow", "Terapagos", "Terapagos-Terastal", "Terapagos-Stellar",
}
ARCHETYPES = {
    "trick-room": {"Trick Room"}, "rain": {"Rain Dance"}, "sun": {"Sunny Day"},
    "sand": {"Sandstorm"}, "tailwind": {"Tailwind"},
}
MOVE_ARCH = {"trickroom": "trick-room", "raindance": "rain", "sunnyday": "sun", "sandstorm": "sand", "tailwind": "tailwind"}


def archetype(sets) -> str:
    votes: dict[str, int] = {}
    for s in sets:
        for m in s.moves:
            if m in MOVE_ARCH:
                votes[MOVE_ARCH[m]] = votes.get(MOVE_ARCH[m], 0) + 1
    return max(votes, key=votes.get) if votes else "balanced"


def valid_set(s, fmt=None) -> bool:
    return bool(dex.species(s.species, fmt)) and len(s.moves) >= 1 and all(dex.move(m, fmt) for m in s.moves)


def _candidate(sampler, usage, bases, rng, size):
    names = list(usage)
    team: list[str] = []
    while len(team) < size:
        used = {bases[t] for t in team}
        restricted = any(t in RESTRICTED for t in team)
        cand = [n for n in names if bases[n] not in used and not (restricted and n in RESTRICTED)]
        if not cand:
            return None
        weights = []
        for n in cand:
            w = usage[n]
            if team:  # sinergia: media de la frecuencia de compañeros ya elegidos
                syn = 0.0
                for t in team:
                    tm = dict(sampler.dist(t, "teammate", 80))
                    syn += tm.get(n, 0.0)
                w = w * (0.2 + syn / len(team))
            weights.append(max(w, 1e-6))
        team.append(rng.choices(cand, weights=weights)[0])
    sets, items = [], set()
    for sp in team:
        for _ in range(8):
            s = sampler.sample(sp, rng, unavailable_items=items)
            if valid_set(s, sampler.dex_format) and s.item not in items:
                break
        else:
            return None
        items.add(s.item)
        sets.append(s)
    return archetype(sets), "]".join(s.pack() for s in sets), sets


def generate_teams(store, sid, rng, n, size=6, pool_top=60):
    fmt = store.snapshot(sid)["format"]
    config.require_build(fmt)
    if size != config.mechanics(fmt)["teamSize"] or n < 1:
        raise ValueError("Se necesita al menos un equipo de seis")
    sampler = SetSampler(store, sid)
    usage = {u["species"]: u["usage"] for u in store.usage(sid, pool_top)
             if u["usage"] > 0 and dex.species(u["species"], sampler.dex_format)}
    bases = dict(zip(usage, showdown(fmt, names=list(usage))))
    if len(set(bases.values())) < size:
        raise ValueError("Faltan especies distintas para formar el equipo")
    result = []
    for _ in range(5):
        pending = [_candidate(sampler, usage, bases, rng, size) for _ in range(max(4, n-len(result)))]
        batch = [row for row in pending if row]
        if not batch:
            continue
        errors = showdown(fmt, teams=[row[1] for row in batch])
        result.extend(row for row, problems in zip(batch, errors) if not problems)
        if len(result) >= n:
            return result[:n]
    raise ValueError(f"Solo se pudieron generar {len(result)} de {n} equipos legales")


def generate_team(store, sid, rng, size=6, pool_top=60):
    return generate_teams(store, sid, rng, 1, size, pool_top)[0]


def generate_pool(store: Store, sid: int, n: int = 200, seed: int = 0):
    return [(a, packed) for a, packed, _ in generate_teams(store, sid, random.Random(seed), n)]


def repair(path: Path, seed: int = 35) -> int:
    """Corrige una colección guardada cuyos Pokémon empiezan con la habilidad de su mega (35). No cambia nada más."""
    data = json.loads(path.read_text(encoding="utf8"))
    store = Store(read_only=True)
    sid = store.latest_snapshot(data["format"], cutoff=data["cutoff"], month=data["month"])
    if sid is None:
        raise SystemExit(f"Faltan las estadísticas {data['month']} de {data['format']}")
    sampler, rng, changed, teams = SetSampler(store, sid), random.Random(seed), 0, []
    for arch, packed in data["teams"]:
        mons = []
        for mon in packed.split("]"):
            part = mon.split("|")
            name = part[1] or part[0]
            own = (dex.species(name, sampler.dex_format) or {}).get("abilities") or []
            if own and dex.to_id(part[3]) not in {dex.to_id(a) for a in own}:
                part[3], changed = sampler.base_ability(name, rng), changed + 1
            mons.append("|".join(part))
        teams.append([arch, "]".join(mons)])
    if any(showdown(data["format"], teams=[packed for _, packed in teams])):
        raise ValueError("La colección corregida no es válida")
    if changed:
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(data, teams=teams), ensure_ascii=False), encoding="utf8")
        os.replace(temp, path)
    return changed


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Corregir habilidades de mega en colecciones guardadas")
    ap.add_argument("--repair", type=Path, nargs="+", required=True)
    for target in ap.parse_args().repair:
        print(target, repair(target), "habilidades corregidas")
