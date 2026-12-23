"""Cliente del puente Node (Showdown headless) y batalla de dos jugadores."""
from __future__ import annotations
import json
import subprocess
import itertools

import numpy as np

from .. import config
from .actions import build_masks, to_choice
from .tracker import Tracker

_ids = itertools.count()
DEBUG = bool(__import__('os').environ.get('VGC_DEBUG'))


class Bridge:
    """Un proceso Node que aloja batallas. JSON-lines por stdin/stdout (sin HTTP en el bucle caliente)."""

    def __init__(self):
        config.require_sim()
        self.proc = subprocess.Popen(
            ["node", str(config.SIM_DIR / "bridge.js")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf8", bufsize=1, cwd=str(config.SIM_DIR))

    def send(self, **msg):
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def recv(self) -> dict:
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("el puente Node terminó inesperadamente")
        return json.loads(line)

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


class Battle:
    """Batalla 'p1 vs p2'. Ambos jugadores deciden simultáneamente (`submit`)."""

    SIDES = ("p1", "p2")

    def __init__(self, bridge: Bridge, p1_team: str, p2_team: str, seed: list[int] | None = None):
        self.bridge, self.id = bridge, f"b{next(_ids)}"
        self.tr = {s: Tracker(s) for s in self.SIDES}
        self.turns = 0
        self.fallbacks = 0          # elecciones rechazadas por Showdown (desincronizaciones)
        self.rejected = {s: 0 for s in self.SIDES}   # las mismas, por lado (evaluación, 16)
        self.ended = False
        self.winner: str | None = None
        bridge.send(cmd="new", id=self.id, p1=p1_team, p2=p2_team, seed=seed or [1, 2, 3, 4])
        self._pump({s: 1 for s in self.SIDES})

    # Lee eventos hasta que cada lado haya recibido >= expect[side] requests (o fin de partida).
    def _pump(self, expect: dict[str, int]):
        while not self.ended and any(self.tr[s].req_seq < expect[s] for s in self.SIDES):
            ev = self.bridge.recv()
            if ev.get("id") != self.id:
                if ev.get("ev") == "error":
                    raise RuntimeError(ev["msg"])
                continue
            if ev["ev"] == "chunk":
                self.tr[ev["side"]].feed(ev["lines"])
                for s in self.SIDES:
                    if self.tr[s].error:
                        if DEBUG:
                            print("ERR", s, self.tr[s].error, self.tr[s].request and self.tr[s].request.get("active") and "", flush=True)
                        self.fallbacks += 1
                        self.rejected[s] += 1
                        self.tr[s].error = None
                        self.bridge.send(cmd="choose", id=self.id, side=s, choice="default")
                        # el rechazo puede traer la petición actualizada: esa no cuenta como respuesta
                        expect[s] = self.tr[s].req_seq + 1
            elif ev["ev"] == "end":
                self.ended, self.winner = True, ev["winner"]
        if self.ended:  # drenar el resto del log final para tener HP/ faint finales
            pass

    def pending(self) -> dict[str, dict]:
        """Lados que deben decidir ahora -> máscaras."""
        out = {}
        for s in self.SIDES:
            m = build_masks(self.tr[s])
            if m["kind"] != "wait":
                out[s] = m
        return out

    def submit(self, actions: dict[str, object]) -> None:
        expect = {s: self.tr[s].req_seq + 1 for s in self.SIDES}
        for s, act in actions.items():
            m = build_masks(self.tr[s])
            self.bridge.send(cmd="choose", id=self.id, side=s, choice=to_choice(self.tr[s], m["kind"], act))
        self.turns = max(self.tr[s].turn for s in self.SIDES)
        self._pump(expect)

    def close(self):
        self.bridge.send(cmd="close", id=self.id)
