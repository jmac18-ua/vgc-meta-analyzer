"""Reward shaping (ver docs/decisiones.md D-14)."""
from __future__ import annotations
from .tracker import Tracker

R_FAINT = 0.05
R_HP = 0.02          # por unidad de fracción de PS (1.0 = un Pokémon entero)
R_PASSIVE = -0.005
R_TERMINAL = 1.0


class RewardTracker:
    def __init__(self, tr: Tracker):
        self.tr = tr
        self.hp_own = tr.hp_total(tr.me)
        self.hp_opp = tr.hp_total(tr.opp)
        self.faints_seen = 0
        self.passive_switches = 0

    def step(self, switched_voluntarily: bool) -> float:
        tr = self.tr
        r = 0.0
        new = tr.faint_events[self.faints_seen:]
        self.faints_seen = len(tr.faint_events)
        for side in new:
            r += -R_FAINT if side == tr.me else R_FAINT
        hp_own, hp_opp = tr.hp_total(tr.me), tr.hp_total(tr.opp)
        d_own, d_opp = hp_own - self.hp_own, hp_opp - self.hp_opp
        self.hp_own, self.hp_opp = hp_own, hp_opp
        r += R_HP * (d_own - d_opp)
        if switched_voluntarily and d_own == 0 and d_opp == 0 and not new:
            self.passive_switches += 1
            if self.passive_switches >= 2:
                r += R_PASSIVE
        elif not switched_voluntarily:
            self.passive_switches = 0
        return r

    def terminal(self) -> float:
        w = self.tr.winner
        if w is False or w is None:
            return 0.0
        return R_TERMINAL if w == self.tr.me else -R_TERMINAL
