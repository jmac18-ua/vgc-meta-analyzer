"""Elo interno entre versiones del agente (ancla: agente heurístico = 1000)."""
from __future__ import annotations


class Elo:
    def __init__(self, k: float = 16.0, anchor: float = 1000.0):
        self.r: dict[str, float] = {"heuristic": anchor}
        self.k = k

    def rating(self, name: str) -> float:
        return self.r.setdefault(name, 1000.0)

    def update(self, a: str, b: str, score_a: float) -> None:
        ra, rb = self.rating(a), self.rating(b)
        ea = 1 / (1 + 10 ** ((rb - ra) / 400))
        self.r[a] = ra + self.k * (score_a - ea)
        if b != "heuristic":                  # el ancla no se mueve
            self.r[b] = rb + self.k * ((1 - score_a) - (1 - ea))
