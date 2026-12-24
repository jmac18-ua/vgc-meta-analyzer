"""Estimador de daño Gen 9 (nivel 50) en Python puro, sin llamadas a Node.

Se usa tanto como *feature* de la observación (daño esperado de cada movimiento propio sobre
cada rival activo) como para la heurística y la búsqueda de la Fase 3. Fórmula oficial con el
promedio de la tirada aleatoria; omite críticos y efectos de habilidades/objetos poco frecuentes.
"""
from __future__ import annotations
from typing import NamedTuple

from ..data import dex

LEVEL = 50
STAT_KEYS = ("hp", "atk", "def", "spa", "spd", "spe")
IMMUNE_ABILITY = {
    "levitate": "Ground", "eartheater": "Ground", "waterabsorb": "Water", "stormdrain": "Water", "dryskin": "Water",
    "voltabsorb": "Electric", "lightningrod": "Electric", "motordrive": "Electric", "flashfire": "Fire",
    "sapsipper": "Grass", "wellbakedbody": "Fire",
}
WEATHER_BOOST = {"sunnyday": ("Fire", "Water"), "desolateland": ("Fire", "Water"),
                 "raindance": ("Water", "Fire"), "primordialsea": ("Water", "Fire")}


TERRAIN_BOOST = {"electricterrain": "Electric", "grassyterrain": "Grass", "psychicterrain": "Psychic"}
TERRAIN_TYPE = {**TERRAIN_BOOST, "mistyterrain": "Fairy"}
SCREEN_BREAKERS = {"brickbreak", "psychicfangs", "ragingbull"}      # quitan las pantallas antes de golpear
ALWAYS_CRIT = {"surgingstrikes", "wickedblow", "flowertrick", "frostbreath", "stormthrow", "zippyzap"}   # un crítico ignora las pantallas
TERRAIN_MULT, SCREEN_MULT = 5325 / 4096, 2732 / 4096                # pantallas en dobles


class Field(NamedTuple):
    """Condiciones que ve el defensor: campo activo y pantallas de su lado."""
    terrain: str = ""
    screens: frozenset = frozenset()


def grounded(mon: dict) -> bool:
    """Si le afectan los campos. Sin Gravedad, Levitón ni Antiaéreo, que la partida observada no conserva."""
    if mon.get("item") == "ironball":
        return True
    return "Flying" not in mon["types"] and mon.get("ability") != "levitate" and mon.get("item") != "airballoon"


def hits_both(move_id: str, atk: dict, field: "Field | None") -> bool:
    """Vasta Fuerza alcanza a los dos rivales en Campo Psíquico."""
    return move_id == "expandingforce" and field is not None and field.terrain == "psychicterrain" and grounded(atk)


def field_mult(move_id: str, mv: dict, mtype: str, atk: dict, dfn: dict, field: Field) -> float:
    """Multiplicador del campo y las pantallas (moves.ts de Showdown). 0 si el Campo Psíquico bloquea la prioridad."""
    m, terrain = 1.0, field.terrain
    if terrain:
        up, down = grounded(atk), grounded(dfn)
        if TERRAIN_BOOST.get(terrain) == mtype and up:
            m *= TERRAIN_MULT
        if terrain == "psychicterrain":
            if mv["prio"] > 0 and down:
                return 0.0
            if hits_both(move_id, atk, field):
                m *= 1.5
        elif terrain == "electricterrain":
            if move_id == "risingvoltage" and down:
                m *= 2.0
            elif move_id == "psyblade":
                m *= 1.5
            if atk.get("ability") == "hadronengine" and mv["cat"] == "Special":
                m *= 5461 / 4096
        elif terrain == "grassyterrain":
            if move_id in ("earthquake", "bulldoze", "magnitude") and down:
                m *= 0.5
        elif terrain == "mistyterrain":
            if mtype == "Dragon" and down:
                m *= 0.5
            if move_id == "mistyexplosion" and up:
                m *= 1.5
        if move_id == "terrainpulse" and up:
            m *= 2.0
    wall = "lightscreen" if mv["cat"] == "Special" else "reflect"
    if (wall in field.screens or "auroraveil" in field.screens) and atk.get("ability") != "infiltrator" \
            and move_id not in SCREEN_BREAKERS and move_id not in ALWAYS_CRIT:
        m *= SCREEN_MULT
    return m


def boost_mult(stage: int) -> float:
    return (2 + stage) / 2 if stage >= 0 else 2 / (2 - stage)


def est_stat(base: int, ev: int = 84, iv: int = 31, nature: float = 1.0, hp: bool = False) -> int:
    core = (2 * base + iv + ev // 4) * LEVEL // 100
    return core + LEVEL + 10 if hp else int((core + 5) * nature)


def est_stats(species: str) -> dict[str, int]:
    """Stats rivales asumiendo 84 EVs/naturaleza neutra (spread medio) por falta de información."""
    sp = dex.species(species)
    base = sp["base"] if sp else [80] * 6
    return {k: est_stat(b, hp=(k == "hp")) for k, b in zip(STAT_KEYS, base)}


def effectiveness(move_type: str, def_types: list[str]) -> float:
    chart = dex.load()["chart"][move_type]
    m = 1.0
    for t in def_types:
        m *= chart.get(t, 1.0)
    return m


def damage_fraction(move_id: str, atk: dict, dfn: dict, weather: str = "", spread_targets: int = 1,
                    field: Field | None = None) -> float:
    """Daño medio esperado como fracción del PS máximo del defensor (puede superar 1.0).

    atk/dfn: dict con species, stats{..}, boosts{}, types[], tera(str|None), status, ability, item, hp_max.
    Sin `field` se ignoran campos y pantallas. Así lo reciben las redes entrenadas (obs.damage_table), y debe
    seguir igual mientras se usen.
    """
    mv = dex.move(move_id)
    if not mv or mv["cat"] == "Status":
        return 0.0
    mtype = mv["type"]
    if move_id == "terrainpulse" and field and field.terrain and grounded(atk):
        mtype = TERRAIN_TYPE[field.terrain]
    dtypes = dfn["types"]
    eff = effectiveness(mtype, dtypes)
    if eff == 0 or IMMUNE_ABILITY.get(dfn.get("ability") or "") == mtype:
        return 0.0
    extra = field_mult(move_id, mv, mtype, atk, dfn, field) if field else 1.0
    if not extra:
        return 0.0
    bp = mv["bp"] or 80
    special = mv["cat"] == "Special"
    a_key, d_key = ("spa", "spd") if special else ("atk", "def")
    if move_id == "bodypress":
        a_key = "def"
    a = atk["stats"][a_key] * boost_mult(atk["boosts"].get(a_key, 0))
    d = dfn["stats"][d_key] * boost_mult(max(dfn["boosts"].get(d_key, 0), 0) if False else dfn["boosts"].get(d_key, 0))
    base = int(int(int(2 * LEVEL / 5 + 2) * bp * a / max(d, 1)) / 50) + 2
    dmg = float(base)
    if (mv["spread"] or hits_both(move_id, atk, field)) and spread_targets > 1:
        dmg *= 0.75
    if weather in WEATHER_BOOST:
        up, down = WEATHER_BOOST[weather]
        dmg *= 1.5 if mtype == up else 0.5 if mtype == down else 1.0
    orig = atk.get("orig_types", atk["types"])
    tera = atk.get("tera")
    if mtype in orig:
        dmg *= 2.0 if tera == mtype else 1.5
    elif tera == mtype:
        dmg *= 1.5
    dmg *= eff
    if atk.get("status") == "brn" and not special:
        dmg *= 0.5
    item = atk.get("item") or ""
    if item == "lifeorb":
        dmg *= 1.3
    elif (item == "choiceband" and not special) or (item == "choicespecs" and special):
        dmg *= 1.5
    elif item == "expertbelt" and eff > 1:
        dmg *= 1.2
    if dfn.get("item") == "assaultvest" and special:
        dmg /= 1.5
    dmg *= extra
    return dmg * 0.925 / max(dfn["hp_max"], 1)
