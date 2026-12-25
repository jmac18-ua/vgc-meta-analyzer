"""Espacio de acciones de VGC, máscaras de legalidad y traducción a comandos de Showdown.

Por slot hay N_ACT=35 acciones discretas:
    0..15   movimiento m(0-3) × objetivo t(0-3)             a = m*4 + t
    16..31  lo mismo con Teracristalización                  a = 16 + m*4 + t
    32, 33  cambio a la reserva en posición 3 / 4 del equipo
    34      pass (slot sin Pokémon o sin decisión)
objetivo t: 0 = sin objetivo, 1 = rival A (+1), 2 = rival B (+2), 3 = aliado.
Team Preview: 4 elecciones ordenadas de entre los 6 Pokémon (Plackett-Luce, ver train/model.py).
"""
from __future__ import annotations
import numpy as np

from .. import config
from ..data import dex
from .tracker import Tracker

# Índices 16..31: el mecanismo de la generación. Teracristal en Reg. G; megaevolución en Champions (02c).
MECHANIC = " mega" if config.mechanics(config.DEFAULT_FORMAT).get("mega") else " terastallize"

N_ACT = 35
TERA_LO, TERA_HI = 16, 32
SW0, SW1, PASS = 32, 33, 34
TARGET_NEEDS_CHOICE = {"normal", "any", "adjacentFoe"}
TARGET_ALLY_ONLY = {"adjacentAlly", "adjacentAllyOrSelf"}
TARGET_ALLY_OK = {"normal", "any", "adjacentAlly", "adjacentAllyOrSelf"}


def decode_slot(a: int, active: dict | None, slot: int) -> str:
    """Acción discreta -> trozo de comando de Showdown para un slot."""
    if a == PASS:
        return "pass"
    if a in (SW0, SW1):
        return f"switch {3 if a == SW0 else 4}"
    tera = a >= TERA_LO
    a2 = a - TERA_LO if tera else a
    m, t = divmod(a2, 4)
    cmd = f"move {m + 1}"
    mv = active["moves"][m] if active and m < len(active["moves"]) else None
    target = (mv or {}).get("target")
    if target in TARGET_NEEDS_CHOICE or target in TARGET_ALLY_ONLY:
        pos = {1: "1", 2: "2", 3: "-2" if slot == 0 else "-1"}.get(t)
        if pos is not None:
            cmd += f" {pos}"
    if tera:
        cmd += MECHANIC
    return cmd


def build_masks(tr: Tracker) -> dict:
    """Máscaras para la petición actual del tracker.

    Devuelve dict(kind, a[35], b[35], ctx[1]) o dict(kind='preview', pick[6]) o kind='wait'.
    """
    req = tr.request
    if not req or req.get("wait"):
        return {"kind": "wait"}
    if req.get("teamPreview"):
        n = len(req["side"]["pokemon"])
        pick = np.zeros(6, np.float32)
        pick[:n] = 1
        return {"kind": "preview", "pick": pick, "k": req.get("maxChosenTeamSize", 4)}
    side = req["side"]["pokemon"]
    force = req.get("forceSwitch")
    kind = "switch" if force else "move"
    bench_ok = [i for i in (2, 3) if i < len(side) and not side[i]["condition"].endswith("fnt")]
    masks = []
    for slot in range(2):
        m = np.zeros(N_ACT, np.float32)
        mon = side[slot] if slot < len(side) else None
        dead = mon is None or mon["condition"].endswith("fnt")
        if force:
            if force[slot]:
                for i in bench_ok:
                    m[SW0 + i - 2] = 1
                if not bench_ok:
                    m[PASS] = 1
            else:
                m[PASS] = 1
        elif dead or mon.get("commanding"):     # Tatsugiri dentro de Dondozo no actúa
            m[PASS] = 1
        else:
            act = (req.get("active") or [None, None])[slot] or {}
            moves = act.get("moves", [])
            foe_alive = [tr.active[tr.opp][i] is not None for i in range(2)]
            for mi, mv in enumerate(moves[:4]):
                if mv.get("disabled") or mv.get("pp", 1) == 0:
                    continue
                target = mv.get("target")  # None => sin objetivo (p.ej. recharge / movimiento bloqueado)
                ally_alive = tr.active[tr.me][1 - slot] is not None
                if target in TARGET_NEEDS_CHOICE:
                    ts = [t for t in (1, 2) if foe_alive[t - 1]] or [1]
                    if target in TARGET_ALLY_OK and ally_alive:
                        ts.append(3)
                elif target in TARGET_ALLY_ONLY:
                    ts = [3] if ally_alive else []
                else:
                    ts = [0]
                for t in ts:
                    m[mi * 4 + t] = 1
                    if (act.get("canTerastallize") or act.get("canMegaEvo")) and not tr.tera_used[tr.me]:
                        m[TERA_LO + mi * 4 + t] = 1
            if not act.get("trapped") and not act.get("maybeTrapped"):
                for i in bench_ok:
                    m[SW0 + i - 2] = 1
            if m.sum() == 0:    # solo queda apoyar a un compañero debilitado (Motivación, Refuerzo): no hace nada, pero es legal
                for mi, mv in enumerate(moves[:4]):
                    if mv.get("target") in TARGET_ALLY_ONLY and not mv.get("disabled") and mv.get("pp", 1) != 0:
                        m[mi * 4 + 3] = 1
            if m.sum() == 0:
                m[0] = 1  # p.ej. 'struggle' / movimiento forzado: 'move 1'
        masks.append(m)
    ctx = np.zeros(1, np.float32)
    if force and sum(1 for f in force if f) == 2 and len(bench_ok) == 1:
        ctx[0] = 1                       # solo una reserva para dos huecos: B puede pasar si A cambia
        masks[1][PASS] = 0
        masks[0][PASS] = 0
    return {"kind": kind, "a": masks[0], "b": masks[1], "ctx": ctx}


def conditional_b(mask_b: np.ndarray, a: int, ctx: np.ndarray) -> np.ndarray:
    """Máscara del slot B dado lo elegido en A (misma reserva, doble tera)."""
    m = mask_b.copy()
    if TERA_LO <= a < TERA_HI:
        m[TERA_LO:TERA_HI] = 0
    if a in (SW0, SW1):
        m[a] = 0
        if ctx[0]:
            m[PASS] = 1
    if m.sum() == 0:
        m[PASS] = 1
    return m


def to_choice(tr: Tracker, kind: str, action) -> str:
    """action: preview -> lista de índices (0-based); move/switch -> (a, b)."""
    req = tr.request
    if kind == "preview":
        return "team " + "".join(str(i + 1) for i in action)
    a, b = action
    act = req.get("active") or [None, None]
    return ", ".join([decode_slot(a, act[0] if len(act) > 0 else None, 0),
                      decode_slot(b, act[1] if len(act) > 1 else None, 1)])


def random_action(masks: dict, rng: np.random.Generator):
    if masks["kind"] == "preview":
        idx = np.flatnonzero(masks["pick"])
        return list(rng.permutation(idx)[: masks["k"]])
    a = int(rng.choice(np.flatnonzero(masks["a"])))
    mb = conditional_b(masks["b"], a, masks["ctx"])
    b = int(rng.choice(np.flatnonzero(mb)))
    return a, b
