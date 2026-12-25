"""Agente heurístico: calculadora de daño + evaluación estática (sin búsqueda).

Es el rival de referencia (*sparring*) de la Fase 5 y la política de rollout del MCTS.
"""
from __future__ import annotations
import numpy as np

from ..data import dex
from ..sim.actions import (PASS, SW0, TERA_LO, conditional_b)
from ..sim.damage import Field, damage_fraction, est_stats, hits_both
from ..sim.obs import _mon_dict, active_moves
from ..sim.tracker import Mon, Tracker
from .base import Agent

PROTECT = {"protect", "detect", "spikyshield", "kingsshield", "banefulbunker", "silktrap", "burningbulwark"}
BOOSTERS = {"swordsdance", "nastyplot", "dragondance", "calmmind", "quiverdance", "bulkup", "irondefense", "agility", "shellsmash", "tidyup", "victorydance"}
HEALS = {"recover", "roost", "softboiled", "slackoff", "milkdrink", "moonlight", "synthesis", "morningsun", "shoreup", "lifedew", "healpulse", "strengthsap"}
STATUSERS = {"spore", "sleeppowder", "thunderwave", "willowisp", "glare", "toxic", "yawn", "hypnosis", "nuzzle", "stunspore", "taunt", "encore"}
REDIRECT = {"followme", "ragepowder"}
ASSUMED_BP = 90


def field_for(tr: Tracker, own: bool, fields: bool = True) -> Field | None:
    """Campo y pantallas que protegen a mi lado (`own`) o al rival. None reproduce la IA anterior a la tarea 41."""
    return Field(tr.terrain, frozenset(tr.side_cond[tr.me if own else tr.opp])) if fields else None


def threat(opp: Mon, me: Mon, tr: Tracker, own_is_me: bool = True, fields: bool = True) -> float:
    """Daño (fracción de mis PS máx) que `opp` puede hacerme con su mejor movimiento conocido o asumido."""
    a, d = _mon_dict(opp, not own_is_me), _mon_dict(me, own_is_me)
    field = field_for(tr, own_is_me, fields)
    best = 0.0
    for mid in opp.moves[:4]:
        best = max(best, damage_fraction(mid, a, d, tr.weather, 2, field))
    if not opp.moves:  # sin información: golpe STAB genérico
        sp = dex.species(opp.species) or {"base": [80] * 6}
        cat_stat = "atk" if sp["base"][1] >= sp["base"][3] else "spa"
        for t in (opp.types or ["Normal"]):
            fake = f"_generic_{t}_{cat_stat}"
            dex.load()["moves"].setdefault(fake, {"type": t, "cat": "Physical" if cat_stat == "atk" else "Special", "bp": ASSUMED_BP, "acc": 100, "prio": 0, "target": "normal", "spread": False, "protect": True, "contact": False})
            best = max(best, damage_fraction(fake, a, d, tr.weather, 2, field))
    return best


def eff_speed(m: Mon, own: bool, tr: Tracker) -> float:
    stats = m.stats if own and m.stats else est_stats(m.species)
    b = m.boosts["spe"]
    v = stats["spe"] * ((2 + b) / 2 if b >= 0 else 2 / (2 - b))
    side = tr.me if own else tr.opp
    if "tailwind" in tr.side_cond[side]:
        v *= 2
    if m.status == "par":
        v *= 0.5
    return v


def matchup(mon: Mon, foes: list[Mon], tr: Tracker, own: bool = True, fields: bool = True) -> float:
    """Ventaja esperada de `mon` frente a `foes`: mejor daño causado − daño recibido (capados a 1)."""
    if not foes:
        return 0.0
    a = _mon_dict(mon, own)
    field = field_for(tr, not own, fields)
    out = 0.0
    for f in foes:
        d = _mon_dict(f, not own)
        dealt = max([damage_fraction(mid, a, d, tr.weather, 2, field) for mid in (mon.moves[:4] if own else mon.moves[:4] or [])] or [0.0])
        if not own and not mon.moves:
            dealt = threat(mon, f, tr, own_is_me=True, fields=fields)
        recv = threat(f, mon, tr, own_is_me=own, fields=fields)
        out += min(dealt, 1.0) - 0.8 * min(recv, 1.0)
    return out / len(foes)


class HeuristicAgent(Agent):
    name = "heuristic"

    def __init__(self, seed: int = 0, tera_turn: int = 2, fields: bool = True, mega: bool = True):
        self.fields = fields          # False: IA anterior a la tarea 41, sin campos ni pantallas
        self.mega = mega              # False: IA anterior a la 37, que nunca megaevolucionaba
        self.rng = np.random.default_rng(seed)
        self.tera_turn = tera_turn

    # ---- Team Preview ----------------------------------------------------
    def choose_preview(self, tr: Tracker, masks: dict):
        own = [tr.mons[tr.me][p["ident"].split(": ", 1)[1]] for p in tr.request["side"]["pokemon"]]
        foes = tr.team(tr.opp)[:6]
        scores = []
        for m in own:
            scores.append(matchup(m, foes, tr, fields=self.fields) + 0.05 * self.rng.random())
        order = list(np.argsort(scores)[::-1][: masks["k"]])
        return [int(i) for i in order]

    # ---- Decisión de turno -----------------------------------------------
    def act(self, tr, obs, masks):
        if masks["kind"] == "preview":
            return self.choose_preview(tr, masks)
        scored = self.score_slots(tr, masks)
        a = self._pick(scored[0], masks["a"])
        mb = conditional_b(masks["b"], a, masks["ctx"])
        # B: descontar daño ya comprometido por A sobre el mismo objetivo
        scored_b = self.score_slots(tr, masks, committed=self._committed(tr, a))[1]
        b = self._pick(scored_b, mb)
        return a, b

    def _pick(self, sc: np.ndarray, mask: np.ndarray) -> int:
        s = np.where(mask > 0, sc + 1e-4 * self.rng.random(len(sc)), -1e9)
        return int(np.argmax(s))

    def _committed(self, tr, a: int):
        """(foe_slot, fracción del PS máx. del objetivo) que la acción A del slot 0 espera quitar."""
        if a >= SW0 or not tr.request.get("active"):
            return None
        tera = a >= TERA_LO
        mi, t = divmod(a - TERA_LO if tera else a, 4)
        if t not in (1, 2):
            return None
        name, foe = tr.active[tr.me][0], tr.active[tr.opp][t - 1]
        if not name or not foe:
            return None
        cur = tr.mons[tr.me][name]
        mid = active_moves(tr, 0, cur)[mi]
        mv = dex.move(mid)
        if not mv or mv["cat"] == "Status":
            return None
        ad = _mon_dict(cur, True)
        if tera:
            ad["tera"] = cur.tera_type
        d = damage_fraction(mid, ad, _mon_dict(tr.mons[tr.opp][foe], False), tr.weather, 1, field_for(tr, False, self.fields))
        return (t - 1, d * (1.0 if mv["acc"] > 100 else mv["acc"] / 100))

    def score_slots(self, tr: Tracker, masks: dict, committed=None):
        req = tr.request
        force = req.get("forceSwitch")
        side = req["side"]["pokemon"]
        out = [np.full(35, -1e3, np.float32), np.full(35, -1e3, np.float32)]
        foes_idx = [tr.active[tr.opp][i] for i in range(2)]
        foes = [tr.mons[tr.opp][n] if n else None for n in foes_idx]
        live_foes = [f for f in foes if f]
        for slot in range(2):
            sc = out[slot]
            sc[PASS] = -5.0
            bench = [(i, tr.mons[tr.me][side[i]["ident"].split(": ", 1)[1]]) for i in (2, 3) if i < len(side) and not side[i]["condition"].endswith("fnt")]
            cur_name = tr.active[tr.me][slot]
            cur = tr.mons[tr.me][cur_name] if cur_name else None
            for i, bm in bench:
                base = matchup(bm, live_foes, tr, fields=self.fields) * 0.5 + (0.0 if force and force[slot] else -0.15)
                if cur and not (force and force[slot]):
                    base = 0.5 * (matchup(bm, live_foes, tr, fields=self.fields) - matchup(cur, live_foes, tr, fields=self.fields)) - 0.2
                sc[SW0 + i - 2] = base
            if force or cur is None:
                continue
            act = (req.get("active") or [None, None])[slot] or {}
            ally_name = tr.active[tr.me][1 - slot]
            ally = tr.mons[tr.me][ally_name] if ally_name else None
            ad = _mon_dict(cur, True)
            danger = sum(threat(f, cur, tr, fields=self.fields) for f in live_foes)
            moves = active_moves(tr, slot, cur)
            for mi, mid in enumerate(moves):
                mv = dex.move(mid) or {"cat": "Status", "bp": 0, "acc": 100, "target": "self", "spread": False, "type": "Normal", "prio": 0}
                for t in range(4):
                    a = mi * 4 + t
                    s = self._score_move(tr, cur, ad, mid, mv, t, foes, ally, danger, slot, committed)
                    if s is None:
                        continue
                    sc[a] = s
                    # variante Tera
                    if act.get("canTerastallize") and not tr.tera_used[tr.me]:
                        bonus = 0.0
                        if mv["cat"] != "Status" and mv["type"] == cur.tera_type and tr.turn >= self.tera_turn and cur.hp > 0.5:
                            bonus = 0.18 + 0.1 * (mv["type"] in cur.types)
                        sc[TERA_LO + a] = s + bonus - 0.02
                    # Champions: megaevoluciona en cuanto puede. El daño se calcula aún con la forma base.
                    elif self.mega and act.get("canMegaEvo") and not tr.tera_used[tr.me]:
                        sc[TERA_LO + a] = s + 0.02
        return out

    def _score_move(self, tr, cur, ad, mid, mv, t, foes, ally, danger, slot, committed):
        target = mv.get("target")
        live = [i for i, f in enumerate(foes) if f]
        field = field_for(tr, False, self.fields)
        # --- ataques
        if mv["cat"] != "Status":
            acc = 1.0 if mv["acc"] > 100 else mv["acc"] / 100
            both = hits_both(mid, ad, field)
            if mv["spread"] or both:
                if t not in ((1, 2) if both else (0,)):
                    return None
                tot = 0.0
                for i in live:
                    dd = _mon_dict(foes[i], False)
                    d = damage_fraction(mid, ad, dd, tr.weather, len(live), field)
                    tot += min(d, foes[i].hp * 1.0 if foes[i].hp else 1.0) * (1 + 0.5 * (d >= foes[i].hp))
                if target == "allAdjacent" and ally:
                    ally_d = damage_fraction(mid, ad, _mon_dict(ally, True), tr.weather, len(live) + 1, field_for(tr, True, self.fields))
                    tot -= 1.2 * min(ally_d, ally.hp)
                return tot * acc
            if t in (1, 2):
                f = foes[t - 1]
                if f is None:
                    return None
                d = damage_fraction(mid, ad, _mon_dict(f, False), tr.weather, 1, field)
                hp_left = f.hp
                if committed and committed[0] == t - 1:
                    hp_left = max(f.hp - committed[1], 0.0)
                eff = min(d, hp_left)
                kill = d >= hp_left and hp_left > 0
                prio = mv["prio"] > 0 and kill
                s = eff * acc * (1.0 + 0.6 * kill + 0.3 * prio)
                if self.fields and d <= 0:
                    return -0.1                   # no hace nada: inmune o prioridad bloqueada por el campo
                if mid == "fakeout":
                    s = s * 0.3 + (-2.0 if cur.acted else 0.7)
                if hp_left <= 0:
                    s -= 0.5
                return s
            if t == 3 and target in ("normal", "any"):
                return None  # no atacar al aliado a propósito
            return None if target in ("normal", "any", "adjacentFoe") else (0.0 if t == 0 else None)
        # --- estado / apoyo (sin objetivo elegido salvo ally-only)
        if target in ("normal", "any", "adjacentFoe"):
            if t not in (1, 2) or foes[t - 1] is None:
                return None
            f = foes[t - 1]
            if mid in STATUSERS and not f.status and f.hp > 0.3:
                return 0.45 - 0.2 * (mid in ("taunt", "encore"))
            return 0.05
        if target in ("adjacentAlly",):
            if t != 3 or ally is None:
                return None
            if mid == "helpinghand":
                return 0.35
            if mid in HEALS or mid == "healpulse":
                return 0.5 * (1 - ally.hp)
            return 0.05
        if t != 0:
            return None
        if mid in PROTECT:
            if cur.last_move in PROTECT:
                return -1.0
            return 0.15 + 0.5 * min(danger, 1.2)
        if mid == "wideguard" or mid == "quickguard":
            return 0.05
        if mid == "tailwind":
            return 0.6 if "tailwind" not in tr.side_cond[tr.me] else -1.0
        if mid == "trickroom":
            mine = np.mean([eff_speed(tr.mons[tr.me][n], True, tr) for n in tr.active[tr.me] if n] or [0])
            theirs = np.mean([eff_speed(f, False, tr) for f in foes if f] or [0])
            slower = mine < theirs
            if tr.trick_room:
                return 0.6 if not slower else -0.8
            return 0.7 if slower else -0.3
        if mid in REDIRECT:
            return 0.3 if ally and ally.hp > 0.4 else 0.0
        if mid in HEALS:
            return 0.8 * (1 - cur.hp)
        if mid in BOOSTERS:
            return 0.3 if cur.hp > 0.6 and cur.boosts["atk"] + cur.boosts["spa"] < 2 and danger < 0.8 else -0.2
        return 0.05
