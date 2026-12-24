"""Muestreo de sets plausibles a partir de las distribuciones marginales de Smogon.

Smogon publica marginales (habilidad, objeto, movimientos, spread, teratipo), no sets
conjuntos. Se asume independencia condicionada y se permite *condicionar* a lo observado
(movimientos/objeto revelados), que es lo que necesita la inferencia de equipo rival.
"""
from __future__ import annotations
import random
from dataclasses import dataclass, field

from . import dex
from .. import config
from .store import Store

STAT_ORDER = ("hp", "atk", "def", "spa", "spd", "spe")


@dataclass
class PokemonSet:
    species: str
    item: str
    ability: str
    moves: list[str]
    nature: str
    evs: tuple[int, ...]
    tera: str
    level: int = 50
    prob: float = field(default=1.0, compare=False)

    def pack(self) -> str:
        evs = ",".join(str(e) if e else "" for e in self.evs)
        misc = f",,,,,{self.tera.capitalize()}" if self.tera else ""  # sin teracristal (Champions)
        return "|".join([
            self.species, "", self.item, self.ability, ",".join(self.moves), self.nature,
            evs, "", "", "", str(self.level), misc])


def parse_spread(s: str) -> tuple[str, tuple[int, ...]]:
    nature, evs = s.split(":")
    return nature, tuple(int(x) for x in evs.split("/"))


def _choice(rng: random.Random, dist: list[tuple[str, float]], exclude=()):
    items = [(n, w) for n, w in dist if n not in exclude and n != "nothing"]
    if not items:
        return None
    return rng.choices([n for n, _ in items], weights=[w for _, w in items])[0]


class SetSampler:
    """Muestrea sets de `species` condicionados a información observada."""

    def __init__(self, store: Store, sid: int):
        self.store, self.sid = store, sid
        self.format = store.snapshot(sid)["format"]
        rules = config.mechanics(self.format)
        self.tera = rules["tera"]
        # Sin spreads registrados: reparto neutro dentro del límite (510 EVs o 66 puntos de estadística).
        self.default_spread = "Serious:11/11/11/11/11/11" if rules["statPoints"] else "Serious:84/84/84/84/84/84"
        self.dex_format = None if self.format == config.DEFAULT_FORMAT else self.format
        self._memo: dict[tuple[str, str], list[tuple[str, float]]] = {}

    def dist(self, species: str, kind: str, limit: int = 24):
        k = (species, kind)
        if k not in self._memo:
            self._memo[k] = self.store.distribution(self.sid, species, kind, limit)
        return self._memo[k]

    def base_ability(self, species: str, rng: random.Random) -> str:
        """Habilidad con la que empieza una especie. Smogon publica las megas aparte, con la habilidad ya transformada."""
        names = (dex.species(species, self.dex_format) or {}).get("abilities") or ["pressure"]
        own = {dex.to_id(n) for n in names}
        return _choice(rng, [(n, w) for n, w in self.dist(species, "ability") if n in own]) or dex.to_id(names[0])

    def sample(self, species: str, rng: random.Random, moves_seen=(), item_seen: str | None = None,
               unavailable_items=()) -> PokemonSet:
        seen = [dex.to_id(m) for m in moves_seen]
        item = item_seen or _choice(rng, self.dist(species, "item"), exclude=unavailable_items) or "leftovers"
        ability = _choice(rng, self.dist(species, "ability")) or (dex.species(species, self.dex_format) or {"abilities": ["pressure"]})["abilities"][0]
        mv = list(seen)
        pool = [(n, w) for n, w in self.dist(species, "move", 40) if n not in mv]
        while len(mv) < 4 and pool:
            pick = _choice(rng, pool)
            if pick is None:
                break
            mv.append(pick)
            pool = [(n, w) for n, w in pool if n != pick]
        nature, evs = parse_spread(_choice(rng, self.dist(species, "spread", 10)) or self.default_spread)
        tera = (_choice(rng, self.dist(species, "tera")) or "normal") if self.tera else ""
        info = dex.species(species, self.dex_format) or {}
        if info.get("item"):  # forma Mega: el equipo lleva la especie base con su megapiedra
            species, item = info["team"], info["item"]
            ability = self.base_ability(species, rng)
        return PokemonSet(species, item, ability, mv[:4], nature, evs, tera)

    def top_sets(self, species: str, moves_seen=(), item_seen: str | None = None, k: int = 3) -> list[PokemonSet]:
        """Sets deterministas más probables (modo de cada marginal), para la API de inferencia."""
        seen = [dex.to_id(m) for m in moves_seen]
        out: list[PokemonSet] = []
        items = [(item_seen, 1.0)] if item_seen else self.dist(species, "item", k)
        spreads = self.dist(species, "spread", k)
        for i, (item, wi) in enumerate(items[:k]):
            ability = (self.dist(species, "ability", 1) or [("pressure", 1)])[0][0]
            mv = seen + [n for n, _ in self.dist(species, "move", 12) if n not in seen]
            nature, evs = parse_spread(spreads[min(i, len(spreads) - 1)][0]) if spreads else ("Serious", (84,) * 6)
            tera = (self.dist(species, "tera", 1) or [("normal", 1)])[0][0]
            ws = spreads[min(i, len(spreads) - 1)][1] if spreads else 1
            out.append(PokemonSet(species, item, ability, mv[:4], nature, evs, tera, prob=wi * ws))
        return out
