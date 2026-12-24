"""Codificación del estado a un vector float32 plano de tamaño fijo OBS_DIM.

Formato: [ids (12 tokens × N_IDS)] [floats (12 tokens × N_FLT)] [campo (N_FIELD)]          versión 1, OBS_DIMS[1]
         [efectos temporales (12 tokens × N_FX)] [turnos restantes del campo (N_CLOCK)]     versión 2 (36), OBS_DIMS[2]
`encode` devuelve siempre la última versión. Cada versión es el comienzo exacto de la siguiente, así que una red antigua
recibe lo mismo que cuando se entrenó al recortar el vector a su tamaño.
Los 12 tokens son 6 propios (orden del request) + 6 rivales (orden de Team Preview).
Los ids se guardan como float y el modelo los castea a long para sus embeddings.
"""
from __future__ import annotations
import functools

import numpy as np

from ..data import dex
from ..data.dex import to_id
from .actions import build_masks
from .damage import damage_fraction, est_stats
from .tracker import BOOST_KEYS, EFFECT_TURNS, EFFECTS, LONG, SCREENS, SIDE_CONDS, TERRAINS, WEATHERS, Mon, Tracker

NT = len(dex.load()["types"])
N_TOK = 12
N_IDS = 9
STATUSES = ("brn", "par", "slp", "frz", "psn", "tox")
N_FLT = 3 + 6 + 6 + 7 + 3 + NT + 6 + 3 + 4 + 8 + 1
N_FIELD = 5 + 5 + 1 + 2 + 6 + 2 + 1 + 2 + 3 + 2
N_FX = len(EFFECTS)
N_CLOCK = 2 + 2 + 1 + 2 * (1 + 2 * len(SCREENS))    # clima, campo, Espacio Raro y, por lado, Viento Afín y pantallas
_V1 = N_TOK * N_IDS + N_TOK * N_FLT + N_FIELD
OBS_DIMS = {1: _V1, 2: _V1 + N_TOK * N_FX + N_CLOCK}
OBS_VERSION = 2
OBS_DIM = OBS_DIMS[OBS_VERSION]
VOCAB_SIZES = {}


@functools.lru_cache(maxsize=1)
def vocab() -> dict[str, dict[str, int]]:
    d = dex.load()
    v = {
        "species": {k: i + 1 for i, k in enumerate(sorted(d["species"]))},
        "item": {k: i + 1 for i, k in enumerate(sorted(d["items"]))},
        "ability": {k: i + 1 for i, k in enumerate(sorted(d["abilities"]))},
        "move": {k: i + 1 for i, k in enumerate(sorted(d["moves"]))},
        "type": {k: i + 1 for i, k in enumerate(d["types"])},
    }
    VOCAB_SIZES.update({k: len(x) + 1 for k, x in v.items()})
    return v


@functools.lru_cache(maxsize=1)
def mega_stones() -> frozenset[str]:
    """Megapiedras del Pokédex del proceso (vacío en Reg. G: dex.json no las marca)."""
    return frozenset(s["item"] for s in dex.load()["species"].values() if s.get("item"))


def vocab_sizes() -> dict[str, int]:
    vocab()
    return dict(VOCAB_SIZES)


def _types_multihot(types: list[str]) -> np.ndarray:
    v = np.zeros(NT, np.float32)
    ti = vocab()["type"]
    for t in types:
        if t in ti:
            v[ti[t] - 1] = 1
    return v


def _mon_dict(m: Mon, own: bool) -> dict:
    if own and m.stats:
        stats = {k: m.stats.get(k, 100) for k in ("hp", "atk", "def", "spa", "spd", "spe")}
    else:
        stats = est_stats(m.species)
    hp_max = m.hp_max if (own and m.hp_max) else stats["hp"]
    return {"species": to_id(m.species), "stats": stats, "boosts": m.boosts, "types": m.types or ["Normal"],
            "orig_types": m.orig_types or m.types or ["Normal"], "tera": m.tera_type if m.terastallized else None,
            "status": m.status, "ability": m.ability, "item": m.item, "hp_max": hp_max}


def active_moves(tr: Tracker, slot: int, m: Mon) -> list[str]:
    req = tr.request
    if req and req.get("active") and slot < len(req["active"]) and req["active"][slot]:
        return [to_id(x.get("id") or x.get("move", "")) for x in req["active"][slot]["moves"]][:4]
    return m.moves[:4]


def damage_table(tr: Tracker) -> np.ndarray:
    """dmg[side(0 propio,1 rival)][slot][move 0..3][foe slot 0..1] como fracción del PS máx del objetivo."""
    out = np.zeros((2, 2, 4, 2), np.float32)
    me, opp = tr.me, tr.opp
    for ai, (as_, ds_) in enumerate(((me, opp), (opp, me))):
        for slot in range(2):
            an = tr.active[as_][slot]
            if not an:
                continue
            a = tr.mons[as_][an]
            ad = _mon_dict(a, as_ == me)
            moves = active_moves(tr, slot, a) if as_ == me else a.moves[:4]
            nfoes = sum(1 for x in tr.active[ds_] if x)
            for fs in range(2):
                dn = tr.active[ds_][fs]
                if not dn:
                    continue
                dd = _mon_dict(tr.mons[ds_][dn], ds_ == me)
                for mi, mid in enumerate(moves):
                    out[ai, slot, mi, fs] = damage_fraction(mid, ad, dd, tr.weather, nfoes)
    return out


def _token(tr: Tracker, m: Mon | None, own: bool, pos: int, dmg: np.ndarray, kind: str):
    ids = np.zeros(N_IDS, np.float32)
    f = np.zeros(N_FLT, np.float32)
    if m is None:
        return ids, f
    v = vocab()
    ids[0] = v["species"].get(to_id(m.species), 0)
    ids[1] = v["item"].get(m.item, 0) if m.item not in ("", "none") else 0
    ids[2] = v["ability"].get(to_id(m.ability), 0) if m.ability else 0
    for i, mid in enumerate(m.moves[:4]):
        ids[3 + i] = v["move"].get(mid, 0)
    ids[7] = v["type"].get(m.tera_type, 0) if m.tera_type else 0
    ids[8] = v["move"].get(m.last_move, 0) if m.last_move else 0
    o = 0
    f[o:o + 3] = (1, 0 if m.fainted else 1, m.hp); o += 3
    if 0 <= pos < 6:
        f[o + pos] = 1
    o += 6
    if m.status in STATUSES:
        f[o + STATUSES.index(m.status)] = 1
    o += 6
    for i, k in enumerate(BOOST_KEYS):
        f[o + i] = m.boosts.get(k, 0) / 6
    o += 7
    # Mecanismo de la generación: teracristal (Reg. G) o megaevolución (Champions; las formas Mega llevan «item»).
    is_mega = bool((dex.species(m.species) or {}).get("item"))
    can_mech = own and (m.tera_type or (m.item in mega_stones() and not is_mega))
    f[o:o + 3] = (1.0 if (m.terastallized or is_mega) else 0.0, 1.0 if (can_mech and not tr.tera_used[tr.me]) else 0.0, 1.0 if m.slot >= 0 else 0.0); o += 3
    f[o:o + NT] = _types_multihot(m.types); o += NT
    sp = dex.species(m.species)
    if sp:
        f[o:o + 6] = np.array(sp["base"], np.float32) / 150
    o += 6
    f[o:o + 3] = (1.0 if m.revealed else 0.0, 1.0 if m.item not in ("",) else 0.0, 1.0 if m.item == "none" else 0.0); o += 3
    if own and m.slot >= 0 and tr.request and tr.request.get("active") and kind != "preview":
        act = tr.request["active"][m.slot] if m.slot < len(tr.request["active"]) else None
        for i, mv in enumerate((act or {}).get("moves", [])[:4]):
            f[o + i] = 0.0 if (mv.get("disabled") or mv.get("pp", 1) == 0) else 1.0
    o += 4
    if m.slot >= 0 and kind != "preview":
        side_i = 0 if own else 1
        if own:
            f[o:o + 8] = np.clip(dmg[0, m.slot].reshape(-1), 0, 2) / 2
        else:
            f[o:o + 2] = np.clip(dmg[1, m.slot].max(axis=0), 0, 2) / 2  # mejor daño conocido sobre mis activos
    o += 8
    if m.slot >= 0:
        cond = tr.side_cond[tr.me if own else tr.opp]
        mult = boost = 1.0
        stat = (m.stats.get("spe") if own and m.stats else est_stats(m.species)["spe"]) or 100
        f[o] = stat * ((2 + m.boosts["spe"]) / 2 if m.boosts["spe"] >= 0 else 2 / (2 - m.boosts["spe"])) \
            * (2.0 if "tailwind" in cond else 1.0) * (0.5 if m.status == "par" else 1.0) / 400
    return ids, f


def _effects(tr: Tracker, m: Mon | None) -> list[float]:
    """Un valor por efecto de EFFECTS: fracción de turnos que quedan, o 1 si no tiene duración pública."""
    if m is None or not m.effects:
        return [0.0] * N_FX
    return [0.0 if e not in m.effects else tr.left(m.effects[e])[0] / 5 if e in EFFECT_TURNS
            else m.effects[e] / 3 if e == "perish" else 1.0 for e in EFFECTS]


def _clocks(tr: Tracker) -> list[float]:
    """Turnos que quedan de cada condición. Donde un objeto oculto puede alargarla van el mínimo y el máximo."""
    out = [x for where in ("weather", "terrain") for x in tr.left(tr.timers.get(where))]
    out.append(tr.left(tr.timers.get("trickroom"))[0])
    for side in (tr.me, tr.opp):
        out.append(tr.left(tr.timers.get((side, "tailwind")))[0])
        out += [x for c in SCREENS for x in tr.left(tr.timers.get((side, c)))]
    return [x / LONG for x in out]


def encode(tr: Tracker) -> tuple[np.ndarray, dict]:
    """Devuelve (obs[OBS_DIM], masks) para la petición pendiente del tracker."""
    masks = build_masks(tr)
    kind = masks["kind"]
    own = [tr.mons[tr.me][p["ident"].split(": ", 1)[1]] for p in (tr.request or {}).get("side", {}).get("pokemon", [])]
    opp = tr.team(tr.opp)[:6]
    dmg = damage_table(tr) if kind in ("move", "switch") else np.zeros((2, 2, 4, 2), np.float32)
    ids = np.zeros((N_TOK, N_IDS), np.float32)
    flt = np.zeros((N_TOK, N_FLT), np.float32)
    for i in range(6):
        m = own[i] if i < len(own) else None
        pos = i if m is not None else -1
        ids[i], flt[i] = _token(tr, m, True, pos, dmg, kind)
        mo = opp[i] if i < len(opp) else None
        pos_o = mo.slot if mo is not None and mo.slot >= 0 else (2 if mo is not None else -1)
        ids[6 + i], flt[6 + i] = _token(tr, mo, False, pos_o, dmg, kind)
    fld = np.zeros(N_FIELD, np.float32)
    o = 0
    fld[o + WEATHERS.index(tr.weather)] = 1; o += 5
    fld[o + TERRAINS.index(tr.terrain if tr.terrain in TERRAINS else "")] = 1; o += 5
    fld[o] = float(tr.trick_room); o += 1
    for side in (tr.me, tr.opp):
        fld[o] = float("tailwind" in tr.side_cond[side]); o += 1
    for side in (tr.me, tr.opp):
        for c in SIDE_CONDS[1:]:
            fld[o] = float(c in tr.side_cond[side]); o += 1
    fld[o:o + 2] = (float(tr.tera_used[tr.me]), float(tr.tera_used[tr.opp])); o += 2
    fld[o] = min(tr.turn, 30) / 30; o += 1
    fld[o:o + 2] = (tr.alive_count(tr.me) / 4, tr.alive_count(tr.opp) / 4) if kind != "preview" else (1, 1); o += 2
    fld[o + {"preview": 0, "move": 1, "switch": 2}.get(kind, 1)] = 1; o += 3
    fx = [x for team in (own, opp) for i in range(6) for x in _effects(tr, team[i] if i < len(team) else None)]
    obs = np.concatenate([ids.ravel(), flt.ravel(), fld, np.array(fx + _clocks(tr), np.float32)])
    assert obs.shape[0] == OBS_DIM
    return obs, masks
