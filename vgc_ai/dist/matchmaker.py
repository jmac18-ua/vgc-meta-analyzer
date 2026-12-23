"""Gestor de emparejamientos: self-play actual, Fictitious Self-Play y evaluación vs heurístico."""
from __future__ import annotations
import numpy as np


class Matchmaker:
    def __init__(self, p_self: float = 0.6, p_fsp: float = 0.25, p_heur: float = 0.15, history_window: int = 20, seed: int = 0):
        w = np.array([p_self, p_fsp, p_heur], float)
        self.p = w / w.sum()
        self.window = history_window
        self.rng = np.random.default_rng(seed)

    def next(self, current: int, versions: list[int]) -> dict:
        """Devuelve {'mode': 'self'|'fsp'|'heur', 'opp': versión|None, 'side': lado del agente actual}."""
        mode = self.rng.choice(["self", "fsp", "heur"], p=self.p)
        older = [v for v in versions if v < current][-self.window:]
        if mode == "fsp" and not older:
            mode = "self"
        opp = int(self.rng.choice(older)) if mode == "fsp" else (current if mode == "self" else None)
        return {"mode": str(mode), "opp": opp, "side": "p1" if self.rng.random() < 0.5 else "p2"}
