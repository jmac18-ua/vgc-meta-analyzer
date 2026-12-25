"""Cliente del puente Node (Showdown headless) y batalla de dos jugadores."""
from __future__ import annotations
import json
import subprocess
import itertools
import threading
import time

import numpy as np

from .. import config
from .actions import build_masks, to_choice
from .tracker import Tracker

_ids = itertools.count()
DEBUG = bool(__import__('os').environ.get('VGC_DEBUG'))


class Bridge:
    """Un proceso Node que aloja batallas. JSON-lines por stdin/stdout (sin HTTP en el bucle caliente)."""

    def __init__(self, timeout: float = 60.0):
        """`timeout`: segundos sin respuesta tras los que se da por bloqueado el simulador y se cierra su proceso."""
        config.require_sim()
        self.timeout, self.waiting, self.hung = timeout, None, False
        self.closed = threading.Event()
        self.proc = subprocess.Popen(
            ["node", str(config.SIM_DIR / "bridge.js")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf8", bufsize=1, cwd=str(config.SIM_DIR))
        threading.Thread(target=self._watch, daemon=True).start()

    def _watch(self):
        """En Windows no se puede leer una tubería con tiempo límite. Cerrar el proceso desbloquea la lectura."""
        while not self.closed.wait(min(1.0, self.timeout / 4)):
            since = self.waiting
            if since is not None and time.monotonic() - since > self.timeout:
                self.hung = True
                self.proc.kill()
                return

    def send(self, **msg):
        self.proc.stdin.write(json.dumps(msg) + "\n")
        self.proc.stdin.flush()

    def recv(self) -> dict:
        self.waiting = time.monotonic()
        line = self.proc.stdout.readline()
        self.waiting = None
        if not line:
            if self.hung:
                raise RuntimeError(f"el simulador no respondió en {self.timeout:g} s y se ha cerrado")
            raise RuntimeError("el puente Node terminó inesperadamente")
        return json.loads(line)

    def close(self):
        self.closed.set()
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()
            self.proc.wait(timeout=5)


class Battle:
    """Batalla 'p1 vs p2'. Ambos jugadores deciden simultáneamente (`submit`).

    Showdown rechaza una jugada por dos motivos. Si depende de algo oculto, como los ataques que bloquea Sellar, envía la
    petición corregida: `pending` devuelve solo ese lado, para que vuelva a decidir. Si la petición ya la prohibía, es un
    error del agente: se cuenta en `illegal` y se juega la opción por defecto.
    """

    SIDES = ("p1", "p2")

    def __init__(self, bridge: Bridge, p1_team: str, p2_team: str, seed: list[int] | None = None):
        self.bridge, self.id = bridge, f"b{next(_ids)}"
        self.tr = {s: Tracker(s) for s in self.SIDES}
        self.turns = 0
        self.fallbacks = 0          # elecciones rechazadas por Showdown, por cualquier motivo
        self.rejected = {s: 0 for s in self.SIDES}   # las mismas, por lado (evaluación, 16)
        self.illegal = {s: 0 for s in self.SIDES}    # solo las que la petición ya prohibía
        self.again: set[str] = set()                 # lados que deben volver a decidir
        self.ended = False
        self.winner: str | None = None
        bridge.send(cmd="new", id=self.id, p1=p1_team, p2=p2_team, seed=seed or [1, 2, 3, 4])
        self._pump({s: 1 for s in self.SIDES})

    # Lee eventos hasta que cada lado haya recibido >= expect[side] requests (o fin de partida).
    def _pump(self, expect: dict[str, int]):
        sync = False    # tras un rechazo, el pong confirma que ya se leyó la respuesta a las dos jugadas
        while not self.ended and (sync or any(self.tr[s].req_seq < expect[s] for s in self.SIDES if s not in self.again)):
            ev = self.bridge.recv()
            if sync and ev["ev"] == "pong":
                return
            if ev.get("id") != self.id:
                if ev.get("ev") == "error":
                    raise RuntimeError(ev["msg"])
                continue
            if ev["ev"] == "chunk":
                before = {s: self.tr[s].req_seq for s in self.SIDES}
                self.tr[ev["side"]].feed(ev["lines"])
                for s in self.SIDES:
                    if self.tr[s].error:
                        if DEBUG:
                            print("ERR", s, self.tr[s].error, self.tr[s].request and self.tr[s].request.get("active") and "", flush=True)
                        self.fallbacks += 1
                        self.rejected[s] += 1
                        hidden, self.tr[s].error = self.tr[s].error.startswith("[Unavailable choice]"), None
                        if hidden and self.tr[s].req_seq > before[s]:
                            self.again.add(s)
                            if not sync:
                                sync = True
                                self.bridge.send(cmd="ping")
                        else:
                            self.illegal[s] += 1
                            self.bridge.send(cmd="choose", id=self.id, side=s, choice="default")
                            expect[s] = self.tr[s].req_seq + 1
            elif ev["ev"] == "end":
                self.ended, self.winner = True, ev["winner"]
        if self.ended:  # drenar el resto del log final para tener HP/ faint finales
            pass

    def pending(self) -> dict[str, dict]:
        """Lados que deben decidir ahora -> máscaras."""
        out = {}
        for s in (x for x in self.SIDES if not self.again or x in self.again):
            m = build_masks(self.tr[s])
            if m["kind"] != "wait":
                out[s] = m
        return out

    def submit(self, actions: dict[str, object]) -> None:
        expect = {s: self.tr[s].req_seq + 1 for s in self.SIDES}
        self.again.clear()
        for s, act in actions.items():
            m = build_masks(self.tr[s])
            self.bridge.send(cmd="choose", id=self.id, side=s, choice=to_choice(self.tr[s], m["kind"], act))
        self.turns = max(self.tr[s].turn for s in self.SIDES)
        self._pump(expect)

    def close(self):
        self.bridge.send(cmd="close", id=self.id)
