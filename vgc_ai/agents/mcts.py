"""MCTS de movimientos simultáneos con determinización (Fase 3).

* Modelo de transición *abstracto* en Python (daño medio de la calculadora, orden por prioridad/velocidad,
  Protect, Fake Out, Tailwind, Trick Room, redirección, Helping Hand, curación y estados básicos). No es
  el simulador real: Showdown no es clonable de forma barata, así que se busca sobre una abstracción rápida.
* Selección UCB1 *descentralizada*: cada jugador elige su acción conjunta (slot A × slot B) de forma
  independiente en cada nodo y el par resultante determina el hijo.
* Determinización: el equipo rival oculto se muestrea N veces (sets de Smogon condicionados a lo revelado).
"""
from __future__ import annotations
import math
import random
import time
from dataclasses import dataclass

import numpy as np

from .. import config
from ..data import dex
from ..data.sets import SetSampler
from ..sim.actions import PASS, SW0, TERA_LO, conditional_b
from ..sim.damage import boost_mult, damage_fraction, est_stat
from ..sim.obs import _mon_dict
from .base import Agent
from .heuristic import BOOSTERS, HEALS, PROTECT, REDIRECT, STATUSERS, HeuristicAgent

NATURES = {  # nombre: (sube, baja)
    "adamant": ("atk", "spa"), "bold": ("def", "atk"), "brave": ("atk", "spe"), "calm": ("spd", "atk"), "careful": ("spd", "spa"),
    "gentle": ("spd", "def"), "hasty": ("spe", "def"), "impish": ("def", "spa"), "jolly": ("spe", "spa"), "lax": ("def", "spd"),
    "lonely": ("atk", "def"), "mild": ("spa", "def"), "modest": ("spa", "atk"), "naive": ("spe", "spd"), "naughty": ("atk", "spd"),
    "quiet": ("spa", "spe"), "rash": ("spa", "spd"), "relaxed": ("def", "spe"), "sassy": ("spd", "spe"), "timid": ("spe", "atk"),
}
STAT_KEYS = ("hp", "atk", "def", "spa", "spd", "spe")
# índices del estado mutable de una unidad
HP, ST, BA, BD, BSA, BSD, BSP, PL, FRESH, TERA, SLEEP, FLINCH, PROT, HH, REDIR = range(15)
MEGA = bool(config.mechanics(config.DEFAULT_FORMAT).get("mega"))   # Champions: TERA marca la megaevolución
ME, OPP = 0, 1


def build_stats(species: str, evs, nature: str) -> dict:
    """Estadísticas a nivel 50. En Champions `evs` son puntos de estadística (0-32): PS = base + puntos + 75 y el
    resto base + puntos + 20, con la naturaleza después (data/mods/champions/scripts.ts de Showdown)."""
    sp = dex.species(species) or {"base": [80] * 6}
    plus, minus = NATURES.get((nature or "").lower(), (None, None))
    points = config.mechanics(config.DEFAULT_FORMAT).get("statPoints")
    out = {}
    for k, b, ev in zip(STAT_KEYS, sp["base"], evs):
        nat = 1.1 if k == plus else 0.9 if k == minus else 1.0
        if points:
            out[k] = b + ev + 75 if k == "hp" else int((b + ev + 20) * nat)
        else:
            out[k] = est_stat(b, ev, 31, nat, hp=(k == "hp"))
    return out


def mega_form(species: str, item: str, stats: dict) -> dict | None:
    """Forma Mega que da `item` a `species` (Champions), con sus estadísticas trasladadas: la diferencia de base
    se suma a las estadísticas conocidas (exacto en Champions salvo el redondeo de la naturaleza; PS no cambian)."""
    item = dex.to_id(item or "")
    if not item:
        return None
    base = dex.species(species)
    if not base or base.get("item"):
        return None                                   # ya es Mega
    for name, sp in dex.load()["species"].items():
        if sp.get("item") == item and dex.to_id(sp.get("team", "")) == dex.to_id(species):
            out = {k: stats[k] + (mb - bb if k != "hp" else 0) for k, mb, bb in zip(STAT_KEYS, sp["base"], base["base"])}
            return {"species": name, "stats": out, "types": list(sp["types"]), "ability": dex.to_id((sp.get("abilities") or [""])[0])}
    return None


@dataclass
class Unit:
    id: int
    side: int
    species: str
    stats: dict
    types: list
    moves: list
    ability: str
    item: str
    tera_type: str | None
    mega: dict | None = None      # Champions: el mecanismo (TERA) convierte la unidad en esta forma


class State:
    __slots__ = ("mut", "active", "tailwind", "tr_turns", "weather", "tera_used", "turn")

    def __init__(self, mut, active, tailwind, tr_turns, weather, tera_used, turn):
        self.mut, self.active, self.tailwind, self.tr_turns = mut, active, tailwind, tr_turns
        self.weather, self.tera_used, self.turn = weather, tera_used, turn

    def clone(self) -> "State":
        return State([m[:] for m in self.mut], list(self.active), list(self.tailwind), self.tr_turns,
                     self.weather, list(self.tera_used), self.turn)


class Model:
    """Unidades estáticas + reglas de transición + evaluación."""

    def __init__(self, units: list[Unit], mons_by_side):
        self.units = units
        self.by_side = mons_by_side           # side -> [unit ids]
        self.cache: dict = {}

    # ---- daño con memoización -------------------------------------------
    def dmg(self, st: State, a: int, mid: str, d: int, nspread: int = 1) -> float:
        ma, md = st.mut[a], st.mut[d]
        key = (a, mid, d, ma[ST], md[ST], tuple(ma[BA:BSP + 1]), tuple(md[BA:BSP + 1]), ma[TERA], st.weather, nspread, md[TERA], ma[HH])
        v = self.cache.get(key)
        if v is None:
            ua, ud = self._form(a, ma), self._form(d, md)
            ad = {"species": ua.species, "stats": ua.stats, "boosts": {"atk": ma[BA], "def": ma[BD], "spa": ma[BSA], "spd": ma[BSD], "spe": ma[BSP]},
                  "types": [ua.tera_type] if ma[TERA] and ua.tera_type else ua.types, "orig_types": ua.types, "tera": ua.tera_type if ma[TERA] else None,
                  "status": {0: "", 1: "par", 2: "brn", 3: "slp", 4: "psn"}[ma[ST]], "ability": ua.ability, "item": ua.item, "hp_max": ua.stats["hp"]}
            dd = {"species": ud.species, "stats": ud.stats, "boosts": {"atk": md[BA], "def": md[BD], "spa": md[BSA], "spd": md[BSD], "spe": md[BSP]},
                  "types": [ud.tera_type] if md[TERA] and ud.tera_type else ud.types, "orig_types": ud.types, "tera": ud.tera_type if md[TERA] else None,
                  "status": "", "ability": ud.ability, "item": ud.item, "hp_max": ud.stats["hp"]}
            v = damage_fraction(mid, ad, dd, st.weather, nspread)
            if ma[HH]:
                v *= 1.5
            self.cache[key] = v
        return v

    def _form(self, u: int, m) -> Unit:
        """La unidad tal como está: su forma Mega si ya usó el mecanismo y la tiene."""
        unit = self.units[u]
        if m[TERA] and unit.mega:
            f = unit.mega
            return Unit(unit.id, unit.side, f["species"], f["stats"], f["types"], unit.moves, f["ability"] or unit.ability, unit.item, None)
        return unit

    def speed(self, st: State, u: int) -> float:
        m = st.mut[u]
        s = self._form(u, m).stats["spe"] * boost_mult(m[BSP])
        side = self.units[u].side
        if st.tailwind[side] > 0:
            s *= 2
        if m[ST] == 1:
            s *= 0.5
        return s

    # ---- legalidad / candidatos abstractos --------------------------------
    def alive(self, st: State, side: int) -> list[int]:
        return [u for u in self.by_side[side] if st.mut[u][HP] > 1e-6]

    def foes_alive(self, st: State, side: int) -> list[int]:
        return [u for u in st.active[2 * (1 - side):2 * (1 - side) + 2] if u >= 0 and st.mut[u][HP] > 1e-6]

    def slot_candidates(self, st: State, side: int, slot: int, k: int = 4) -> list[tuple]:
        u = st.active[2 * side + slot]
        if u < 0 or st.mut[u][HP] <= 1e-6:
            return [("p",)]
        un, m = self.units[u], st.mut[u]
        foe_slots = [(i, st.active[2 * (1 - side) + i]) for i in range(2) if st.active[2 * (1 - side) + i] >= 0 and st.mut[st.active[2 * (1 - side) + i]][HP] > 1e-6]
        ally = st.active[2 * side + 1 - slot]
        ally_ok = ally >= 0 and st.mut[ally][HP] > 1e-6
        danger = sum(max([self.dmg(st, f, mv, u, 1) for mv in self.units[f].moves] or [0.0]) for _, f in foe_slots)
        cands: list[tuple[float, tuple]] = []
        for mi, mid in enumerate(un.moves[:4]):
            mv = dex.move(mid)
            if not mv:
                continue
            tgt = mv["target"]
            if mv["cat"] != "Status":
                if mv["spread"]:
                    tot = sum(min(self.dmg(st, u, mid, f, len(foe_slots)), st.mut[f][HP]) for _, f in foe_slots)
                    cands.append((tot, ("m", mi, 0, 0)))
                elif tgt in ("normal", "any", "adjacentFoe"):
                    for i, f in foe_slots:
                        d = self.dmg(st, u, mid, f, 1)
                        hp = st.mut[f][HP]
                        s = min(d, hp) * (1 + 0.6 * (d >= hp)) * (1.0 if mv["acc"] > 100 else mv["acc"] / 100)
                        if mid == "fakeout":
                            s = s * 0.3 + (0.7 if m[FRESH] else -2)
                        cands.append((s, ("m", mi, i + 1, 0)))
                else:
                    cands.append((0.0, ("m", mi, 0, 0)))
            else:
                if mid in PROTECT:
                    cands.append((-1.0 if m[PL] else 0.15 + 0.5 * min(danger, 1.2), ("m", mi, 0, 0)))
                elif mid == "tailwind":
                    cands.append((0.6 if st.tailwind[side] <= 0 else -1, ("m", mi, 0, 0)))
                elif mid == "trickroom":
                    mine = np.mean([self.speed(st, x) for x in st.active[2 * side:2 * side + 2] if x >= 0] or [0])
                    theirs = np.mean([self.speed(st, x) for x in st.active[2 * (1 - side):2 * (1 - side) + 2] if x >= 0] or [0])
                    sc = (0.7 if mine < theirs else -0.3) if st.tr_turns <= 0 else (0.6 if mine >= theirs else -0.8)
                    cands.append((sc, ("m", mi, 0, 0)))
                elif mid in REDIRECT and ally_ok:
                    cands.append((0.3, ("m", mi, 0, 0)))
                elif mid in HEALS:
                    cands.append((0.8 * (1 - m[HP]), ("m", mi, 0, 0)))
                elif mid in BOOSTERS:
                    cands.append((0.3 if m[HP] > 0.6 and danger < 0.8 and m[BA] + m[BSA] < 2 else -0.2, ("m", mi, 0, 0)))
                elif mid == "helpinghand" and ally_ok:
                    cands.append((0.35, ("m", mi, 3, 0)))
                elif mid in STATUSERS:
                    for i, f in foe_slots:
                        if st.mut[f][ST] == 0:
                            cands.append((0.45, ("m", mi, i + 1, 0)))
        bench = [b for b in self.by_side[side] if b not in st.active and st.mut[b][HP] > 1e-6]
        if bench:
            cands.append((-0.1 - 0.3 * (m[HP] > 0.5), ("s", max(bench, key=lambda b: st.mut[b][HP]))))
        if not cands:
            return [("p",)]
        cands.sort(key=lambda x: -x[0])
        return [c for _, c in cands[:k]]

    def joint_candidates(self, st: State, side: int, k: int = 4):
        a, b = self.slot_candidates(st, side, 0, k), self.slot_candidates(st, side, 1, k)
        out = []
        for x in a:
            for y in b:
                if x[0] == "s" and y[0] == "s" and x[1] == y[1]:
                    continue
                out.append((x, y))
        return out or [(("p",), ("p",))]

    # ---- transición ------------------------------------------------------
    def step(self, st: State, acts: dict) -> State:
        """acts: {(side, slot): accion}. Devuelve un estado nuevo."""
        s = st.clone()
        for u in range(len(s.mut)):
            s.mut[u][PROT] = 0; s.mut[u][HH] = 0; s.mut[u][REDIR] = 0; s.mut[u][FLINCH] = 0
        entries = []
        for (side, slot), act in acts.items():      # la megaevolución ocurre antes de ordenar (cambia la velocidad)
            u = s.active[2 * side + slot]
            # el rival megaevoluciona en cuanto ataca (es lo habitual); lo propio, solo si la acción lo pide
            if u >= 0 and act[0] == "m" and (act[3] or side == OPP) and self.units[u].mega and not s.tera_used[side] and s.mut[u][HP] > 1e-6:
                s.mut[u][TERA] = 1; s.tera_used[side] = 1
        for (side, slot), act in acts.items():
            u = s.active[2 * side + slot]
            if u < 0 or s.mut[u][HP] <= 1e-6 or act[0] == "p":
                continue
            prio, key = 0, 0.0
            if act[0] == "s":
                prio = 10
            else:
                mv = dex.move(self.units[u].moves[act[1]]) or {"prio": 0}
                mid = self.units[u].moves[act[1]]
                prio = mv["prio"]
                if mid in PROTECT: prio = 4
                if mid == "helpinghand": prio = 5
            spd = self.speed(s, u)
            entries.append((prio, spd, side, slot, u, act))
        tr = s.tr_turns > 0
        entries.sort(key=lambda e: (-e[0], e[1] if tr else -e[1]))
        for prio, spd, side, slot, u, act in entries:
            if s.mut[u][HP] <= 1e-6 and act[0] != "s":
                continue
            if act[0] == "s":
                cur = s.active[2 * side + slot]
                if cur == u or act[1] in s.active or s.mut[act[1]][HP] <= 1e-6:
                    continue
                for x in range(BA, BSP + 1):
                    s.mut[cur][x] = 0
                s.active[2 * side + slot] = act[1]
                s.mut[act[1]][FRESH] = 1
                continue
            m = s.mut[u]
            if m[SLEEP] > 0:
                m[SLEEP] -= 1
                continue
            if m[FLINCH]:
                continue
            _, mi, t, tera = act
            if tera and not s.tera_used[side]:
                m[TERA] = 1; s.tera_used[side] = 1
            mid = self.units[u].moves[mi]
            mv = dex.move(mid)
            if mv is None:
                continue
            if mid in PROTECT:
                m[PROT] = 0 if m[PL] else 1
                m[PL] = 1
                continue
            m[PL] = 0
            m[FRESH] = 0
            foes = [x for x in s.active[2 * (1 - side):2 * (1 - side) + 2] if x >= 0 and s.mut[x][HP] > 1e-6]
            if mv["cat"] == "Status":
                self._status_move(s, side, slot, u, mid, mv, t)
                continue
            if mv["spread"]:
                targets = [x for x in foes]
                if mv["target"] == "allAdjacent":
                    al = s.active[2 * side + 1 - slot]
                    if al >= 0 and s.mut[al][HP] > 1e-6:
                        targets.append(al)
                n = len(targets)
            else:
                if t == 3:
                    tgt = s.active[2 * side + 1 - slot]
                    targets = [tgt] if tgt >= 0 else []
                else:
                    fo = s.active[2 * (1 - side) + (t - 1)] if t in (1, 2) else -1
                    if fo < 0 or s.mut[fo][HP] <= 1e-6:
                        fo = foes[0] if foes else -1
                    red = [x for x in foes if s.mut[x][REDIR]]
                    if red:
                        fo = red[0]
                    targets = [fo] if fo >= 0 else []
                n = 1
            for tg in targets:
                if s.mut[tg][HP] <= 1e-6 or (s.mut[tg][PROT] and self.units[tg].side != side):
                    continue
                d = self.dmg(s, u, mid, tg, n) * (1.0 if mv["acc"] > 100 else mv["acc"] / 100)
                s.mut[tg][HP] = max(0.0, s.mut[tg][HP] - d)
                if mid == "fakeout":
                    s.mut[tg][FLINCH] = 1
        # fin de turno
        for sd in (0, 1):
            s.tailwind[sd] = max(0, s.tailwind[sd] - 1)
        s.tr_turns = max(0, s.tr_turns - 1)
        for u in range(len(s.mut)):
            m = s.mut[u]
            if m[HP] > 1e-6 and m[ST] in (2, 4) and u in s.active:
                m[HP] = max(0.0, m[HP] - 1 / 16)
        for sd in (0, 1):
            for sl in range(2):
                i = 2 * sd + sl
                if s.active[i] >= 0 and s.mut[s.active[i]][HP] <= 1e-6:
                    bench = [b for b in self.by_side[sd] if b not in s.active and s.mut[b][HP] > 1e-6]
                    s.active[i] = max(bench, key=lambda b: s.mut[b][HP]) if bench else -1
                    if s.active[i] >= 0:
                        s.mut[s.active[i]][FRESH] = 1
        s.turn += 1
        return s

    def _status_move(self, s, side, slot, u, mid, mv, t):
        m = s.mut[u]
        if mid == "tailwind":
            s.tailwind[side] = 4
        elif mid == "trickroom":
            s.tr_turns = 0 if s.tr_turns > 0 else 5
        elif mid == "helpinghand":
            al = s.active[2 * side + 1 - slot]
            if al >= 0:
                s.mut[al][HH] = 1
        elif mid in REDIRECT:
            m[REDIR] = 1
        elif mid in HEALS:
            m[HP] = min(1.0, m[HP] + 0.5)
        elif mid in BOOSTERS:
            m[BA] = min(6, m[BA] + 2) if mid in ("swordsdance", "dragondance", "shellsmash") else m[BA]
            m[BSA] = min(6, m[BSA] + (2 if mid in ("nastyplot", "quiverdance", "shellsmash") else 1 if mid == "calmmind" else 0))
            if mid in ("dragondance", "quiverdance", "agility", "shellsmash"):
                m[BSP] = min(6, m[BSP] + 1 + (mid in ("agility", "shellsmash")))
        elif mid in STATUSERS and t in (1, 2):
            f = s.active[2 * (1 - side) + t - 1]
            if f >= 0 and s.mut[f][HP] > 1e-6 and not s.mut[f][PROT] and s.mut[f][ST] == 0:
                if mid in ("spore", "sleeppowder", "hypnosis"):
                    s.mut[f][SLEEP] = 2; s.mut[f][ST] = 3
                elif mid in ("thunderwave", "glare", "nuzzle", "stunspore"):
                    s.mut[f][ST] = 1
                elif mid == "willowisp":
                    s.mut[f][ST] = 2
                elif mid == "toxic":
                    s.mut[f][ST] = 4

    # ---- evaluación ------------------------------------------------------
    def terminal(self, st: State):
        a_me, a_op = bool(self.alive(st, ME)), bool(self.alive(st, OPP))
        if a_me and a_op:
            return None
        return 0.0 if not a_me and not a_op else (1.0 if a_me else -1.0)

    def evaluate(self, st: State) -> float:
        hp = [0.0, 0.0]
        n = [0, 0]
        for sd in (0, 1):
            for u in self.by_side[sd]:
                h = st.mut[u][HP]
                hp[sd] += h
                n[sd] += h > 1e-6
        raw = (hp[0] - hp[1]) + 0.15 * (n[0] - n[1])
        raw += 0.15 * ((st.tailwind[0] > 0) - (st.tailwind[1] > 0))
        return math.tanh(raw / 1.6)


class Node:
    __slots__ = ("cands", "n", "w", "children", "N", "state")

    def __init__(self, model: Model, state: State, k: int = 3):
        self.state = state
        self.cands = [model.joint_candidates(state, ME, k), model.joint_candidates(state, OPP, k)]
        self.n = [[0] * len(self.cands[0]), [0] * len(self.cands[1])]
        self.w = [[0.0] * len(self.cands[0]), [0.0] * len(self.cands[1])]
        self.children: dict = {}
        self.N = 0

    def select(self, side: int, c: float = 0.7) -> int:
        best, bi = -1e9, 0
        lg = math.log(self.N + 1)
        for i in range(len(self.cands[side])):
            n = self.n[side][i]
            if n == 0:
                return i
            u = self.w[side][i] / n + c * math.sqrt(lg / n)
            if u > best:
                best, bi = u, i
        return bi


class MCTS:
    def __init__(self, model: Model, root_cands_me=None, rollout_depth: int = 2, rng=None):
        self.model, self.depth = model, rollout_depth
        self.rng = rng or random.Random(0)
        self.root_me = root_cands_me

    def rollout(self, st: State, depth: int) -> float:
        m = self.model
        for _ in range(depth):
            t = m.terminal(st)
            if t is not None:
                return t
            acts = {}
            for side in (0, 1):
                for slot in range(2):
                    c = m.slot_candidates(st, side, slot, 3)
                    acts[(side, slot)] = c[0] if self.rng.random() < 0.75 else self.rng.choice(c)
            st = m.step(st, acts)
        t = m.terminal(st)
        return t if t is not None else m.evaluate(st)

    def simulate(self, node: Node, depth: int = 0) -> float:
        m = self.model
        t = m.terminal(node.state)
        if t is not None:
            return t
        i, j = node.select(0), node.select(1)
        key = (i, j)
        ca, cb = node.cands[0][i], node.cands[1][j]
        child = node.children.get(key)
        if child is None:
            nxt = m.step(node.state, {(0, 0): ca[0], (0, 1): ca[1], (1, 0): cb[0], (1, 1): cb[1]})
            v = self.rollout(nxt, self.depth)
            if depth < 3:
                node.children[key] = Node(m, nxt)
        else:
            v = self.simulate(child, depth + 1)
        node.n[0][i] += 1; node.w[0][i] += v
        node.n[1][j] += 1; node.w[1][j] -= v
        node.N += 1
        return v


class MCTSAgent(HeuristicAgent):
    """Agente de búsqueda: heurística para Team Preview y poda; MCTS para las decisiones de turno."""
    name = "mcts"

    def __init__(self, seed: int = 0, budget_ms: float = 100.0, determinizations: int = 4, store=None, iterations: int | None = None):
        super().__init__(seed, fields=False, mega=False)    # su modelo de turnos aún no simula campos ni pantallas
        self.budget, self.ndet, self.iterations = budget_ms / 1000, determinizations, iterations
        self.prng = random.Random(seed)
        self.sampler = None
        try:
            from ..data.store import Store
            st = store or Store()
            sid = st.latest_snapshot()
            self.sampler = SetSampler(st, sid) if sid else None
        except Exception:
            self.sampler = None

    # ---- construcción del modelo a partir del tracker ---------------------
    def _build(self, tr, rng: random.Random):
        units, mut = [], []
        sides = {0: [], 1: []}
        index = {}

        def add(side, species, stats, types, moves, ability, item, tera, hp, status, boosts, tera_used=False, acted=False):
            u = Unit(len(units), side, species, stats, types, moves, ability, item, None if MEGA else tera,
                     mega_form(species, item, stats) if MEGA else None)
            units.append(u)
            m = [0] * 15
            m[HP] = hp
            m[ST] = {"par": 1, "brn": 2, "slp": 3, "psn": 4, "tox": 4}.get(status, 0)
            m[BA], m[BD], m[BSA], m[BSD], m[BSP] = (boosts.get(k, 0) for k in ("atk", "def", "spa", "spd", "spe"))
            m[FRESH] = int(bool(hp) and not acted)      # Fake Out solo si aún no ha actuado desde que entró
            m[TERA] = int(tera_used)
            mut.append(m)
            sides[side].append(u.id)
            return u.id

        side_pokes = tr.request["side"]["pokemon"]
        for p in side_pokes:
            mon = tr.mons[tr.me][p["ident"].split(": ", 1)[1]]
            moves = ([x for x in mon.moves[:4]])
            # los movimientos activos del request conservan el orden de los índices de acción
            if mon.slot >= 0 and tr.request.get("active") and tr.request["active"][mon.slot]:
                moves = [dex.to_id(x.get("id") or x.get("move", "")) for x in tr.request["active"][mon.slot]["moves"]][:4]
            index[mon.name] = add(ME, mon.species, {**{k: mon.stats.get(k, 100) for k in STAT_KEYS[1:]}, "hp": mon.hp_max or 100},
                                  mon.types or ["Normal"], moves, mon.ability, mon.item, mon.tera_type, mon.hp, mon.status, mon.boosts, mon.terastallized,
                                  mon.acted)
        # rival: revelados + muestreo de los ocultos
        opp_team = tr.team(tr.opp)
        revealed = [m for m in opp_team if m.revealed]
        unrevealed = [m for m in opp_team if not m.revealed]
        n_unknown = max(0, 4 - len(revealed))
        rng.shuffle(unrevealed)
        chosen = revealed + unrevealed[:n_unknown]
        used_items = {m.item for m in revealed if m.item}
        for mon in chosen[:4]:
            if self.sampler:
                s = self.sampler.sample(mon.species, rng, moves_seen=mon.moves, item_seen=mon.item if mon.item not in ("", "none") else None, unavailable_items=used_items)
                stats = build_stats(mon.species, s.evs, s.nature)
                moves, ability, item, tera = s.moves, mon.ability or s.ability, s.item, mon.tera_type or (s.tera or "").capitalize() or None
                used_items.add(item)
            else:
                stats = build_stats(mon.species, (84,) * 6, "serious")
                moves, ability, item, tera = list(mon.moves), mon.ability, mon.item, mon.tera_type
            sp = dex.species(mon.species)
            types = mon.types or (sp["types"] if sp else ["Normal"])
            hp = mon.hp
            index[("o", mon.name)] = add(OPP, mon.species, stats, types, [x for x in moves if dex.move(x)][:4], ability, item, tera, hp, mon.status, mon.boosts, mon.terastallized, mon.acted)
        active = [-1] * 4
        for sd, side in ((0, tr.me), (1, tr.opp)):
            for sl in range(2):
                n = tr.active[side][sl]
                if n:
                    active[2 * sd + sl] = index.get(n) if sd == 0 else index.get(("o", n), -1)
        st = State(mut, active, [0, 0], 0, tr.weather, [int(tr.tera_used[tr.me]), int(tr.tera_used[tr.opp])], tr.turn)
        for sd, side in ((0, tr.me), (1, tr.opp)):
            if "tailwind" in tr.side_cond[side]:
                st.tailwind[sd] = max(1, 4 - (tr.turn - tr.side_cond[side]["tailwind"]))
        st.tr_turns = 4 if tr.trick_room else 0
        return Model(units, sides), st, index

    @staticmethod
    def _abs_from_real(a: int, slot: int, tr, index) -> tuple:
        if a == PASS:
            return ("p",)
        if a in (SW0, SW0 + 1):
            p = tr.request["side"]["pokemon"][2 + (a - SW0)]
            return ("s", index[p["ident"].split(": ", 1)[1]])
        tera = int(a >= TERA_LO)
        mi, t = divmod(a - TERA_LO if tera else a, 4)
        return ("m", mi, t, tera)

    def act(self, tr, obs, masks):
        if masks["kind"] == "preview":
            return self.choose_preview(tr, masks)
        if masks["kind"] == "switch":
            return super().act(tr, obs, masks)
        # candidatos raíz: acciones reales legales, podadas por la heurística
        sc = self.score_slots(tr, masks)
        top = []
        for slot, key in ((0, "a"), (1, "b")):
            legal = np.flatnonzero(masks[key])
            order = sorted(legal, key=lambda i: -sc[slot][i])
            keep = list(order[:4])
            tera = [i for i in order if i >= TERA_LO and i < 32][:1]
            top.append(keep + [i for i in tera if i not in keep])
        pairs = [(a, b) for a in top[0] for b in top[1] if conditional_b(masks["b"], a, masks["ctx"])[b] > 0]
        if len(pairs) <= 1:
            return pairs[0] if pairs else super().act(tr, obs, masks)
        t_end = time.perf_counter() + self.budget
        votes = np.zeros(len(pairs))
        per_det = (self.iterations or 10 ** 9) // max(self.ndet, 1)
        for d in range(self.ndet):
            model, st, index = self._build(tr, self.prng)
            root = Node(model, st)
            absp = [(self._abs_from_real(a, 0, tr, index), self._abs_from_real(b, 1, tr, index)) for a, b in pairs]
            root.cands[0] = absp
            root.n[0], root.w[0] = [0] * len(absp), [0.0] * len(absp)
            mc = MCTS(model, rng=self.prng)
            deadline = time.perf_counter() + (self.budget / self.ndet) if not self.iterations else float("inf")
            it = 0
            while (time.perf_counter() < deadline) and it < per_det:
                mc.simulate(root)
                it += 1
            votes += np.array(root.n[0], dtype=float) + 1e-3 * np.array([w / max(n, 1) for w, n in zip(root.w[0], root.n[0])])
        return pairs[int(np.argmax(votes))]
