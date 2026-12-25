"""Worker de self-play: simula partidas con la política vigente y publica trayectorias al bus."""
from __future__ import annotations
from ..data.validation import read_pool
from ..memory import rss_mb
import logging
import time

import numpy as np
import torch

from ..agents.heuristic import HeuristicAgent
from ..sim.battle import Battle, Bridge
from ..sim.obs import encode
from ..sim.rewards import RewardTracker
from ..train.model import obs_version_of
from ..train.neural_agent import NeuralAgent, load_net
from .matchmaker import Matchmaker
from ..telemetry import Telemetry
from .serde import Trajectory, dumps, pack_masks
from ..sim.obs import OBS_DIM

log = logging.getLogger("worker")
MAX_DECISIONS = 120


def load_pool(path: str) -> list[str]:
    return [p for _, p in read_pool(path)]


def worker_pool(path: str):
    rows = read_pool(path)
    return [p for _, p in rows], [a for a, _ in rows]


class Recorder:
    """Acumula las decisiones de un jugador y reparte la recompensa a la última decisión tomada."""

    def __init__(self, tr):
        self.rt = RewardTracker(tr)
        self.rows: list[list] = []
        self.pending = 0.0

    def decide(self, obs, masks, agent: NeuralAgent, action):
        self._flush()
        logp, value, kind, row = agent.last
        self.rows.append([obs.astype(np.float16), pack_masks(masks), kind, row, logp, value, 0.0, False])

    def _flush(self):
        if self.rows:
            self.rows[-1][6] += self.pending
        self.pending = 0.0 if self.rows else self.pending

    def after_step(self, switched: bool):
        self.pending += self.rt.step(switched)

    def finish(self, meta) -> Trajectory | None:
        if not self.rows:
            return None
        self.pending += self.rt.terminal()
        self._flush()
        self.rows[-1][7] = True
        cols = list(zip(*self.rows))
        return Trajectory(obs=np.stack(cols[0]), mask=np.stack(cols[1]), kind=np.array(cols[2], np.int8), act=np.stack(cols[3]).astype(np.int16),
                          logp=np.array(cols[4], np.float32), value=np.array(cols[5], np.float32), rew=np.array(cols[6], np.float32),
                          done=np.array(cols[7], np.bool_), meta=meta)


def is_voluntary_switch(action, kind) -> bool:
    return kind == "move" and isinstance(action, tuple) and any(a in (32, 33) for a in action)


class SelfPlayWorker:
    def __init__(self, bus, ckpts, pool: list[str], worker_id: int = 0, seed: int = 0, mm: Matchmaker | None = None,
                 reload_every: int = 2, net_kw: dict | None = None, archetypes: list[str] | None = None):
        torch.set_num_threads(1)
        self.archetypes = archetypes
        self.tel = Telemetry("worker")
        self.bus, self.ckpts, self.pool, self.id = bus, ckpts, pool, worker_id
        self.rng = np.random.default_rng(seed + 1000 * worker_id)
        self.mm = mm or Matchmaker(seed=seed + worker_id)
        self.net_kw = net_kw or {}
        self.version = -1
        self.net = load_net(None, **self.net_kw)
        self.hist: dict[int, NeuralAgent] = {}
        self.reload_every = reload_every
        self.bridge = Bridge()
        self.games = 0
        self.turns = 0
        self.published = 0
        self.dropped = 0

    def maybe_reload(self) -> None:
        v = self.ckpts.latest_version()
        if v is not None and v != self.version:       # recarga en caliente: no se reinicia el worker
            ck = self.ckpts.load(v)
            if obs_version_of(ck["state"]) != self.net.obs_version:     # run anterior a la versión 2 de la observación
                self.net = load_net(ck, **self.net_kw)
            else:
                self.net.load_state_dict(ck["state"])
            self.version = v
            log.info("worker %d -> checkpoint v%d", self.id, v)

    def _opponent(self, spec):
        if spec["mode"] == "heur":
            return HeuristicAgent(seed=int(self.rng.integers(1 << 30)))
        if spec["mode"] == "self" or spec["opp"] == self.version or spec["opp"] is None:
            return NeuralAgent(self.net, seed=int(self.rng.integers(1 << 30)))
        if spec["opp"] not in self.hist:
            if len(self.hist) > 4:
                self.hist.pop(next(iter(self.hist)))
            net = load_net(self.ckpts.load(spec["opp"]), **self.net_kw)
            self.hist[spec["opp"]] = NeuralAgent(net)
        return self.hist[spec["opp"]]

    def play_one(self) -> dict:
        if self.games % self.reload_every == 0:
            self.maybe_reload()
        spec = self.mm.next(self.version, self.ckpts.versions())
        me = spec["side"]
        opp_side = "p2" if me == "p1" else "p1"
        cur = NeuralAgent(self.net, seed=int(self.rng.integers(1 << 30)))
        opp = self._opponent(spec)
        agents = {me: cur, opp_side: opp}
        learners = [me, opp_side] if spec["mode"] == "self" else [me]
        if spec["mode"] == "self":
            agents[opp_side] = NeuralAgent(self.net, seed=int(self.rng.integers(1 << 30)))
        i1, i2 = int(self.rng.integers(len(self.pool))), int(self.rng.integers(len(self.pool)))
        t1, t2 = self.pool[i1], self.pool[i2]
        arch = {"p1": self.archetypes[i1], "p2": self.archetypes[i2]} if self.archetypes else {}
        bt = Battle(self.bridge, t1, t2, seed=[int(x) for x in self.rng.integers(1, 1 << 30, 4)])
        rec = {s: Recorder(bt.tr[s]) for s in learners}
        steps = 0
        while not bt.ended and steps < MAX_DECISIONS:
            acts, switched = {}, {}
            for s, m in bt.pending().items():
                obs, masks = encode(bt.tr[s])
                a = agents[s].act(bt.tr[s], obs, masks)
                acts[s] = a
                if s in rec:
                    rec[s].decide(obs, masks, agents[s], a)
                switched[s] = is_voluntary_switch(a, masks["kind"])
            bt.submit(acts)
            for s, r in rec.items():
                r.after_step(switched.get(s, False))
            steps += 1
        truncated = not bt.ended
        res = {"winner": bt.winner, "turns": bt.tr["p1"].turn, "mode": spec["mode"], "truncated": truncated}
        for s, r in rec.items():
            meta = {"version": self.version, "worker": self.id, "mode": spec["mode"], "opp": spec["opp"] if spec["mode"] != "heur" else -1,
                    "won": 1.0 if bt.winner == s else 0.0 if bt.winner else 0.5, "truncated": truncated, "turns": res["turns"], "arch": arch.get(s, ""),
                    "illegal": bt.illegal[s], "rejected": bt.rejected[s], "rss_mb": rss_mb()}
            traj = r.finish(meta)
            if traj is not None:
                if self.bus.publish(dumps(traj)):
                    self.published += 1
                else:
                    self.dropped += 1
        bt.close()
        self.games += 1
        self.turns += res["turns"]
        self.tel.worker_game(spec["mode"], res["turns"])
        return res

    def run(self, max_games: int | None = None, stop=None):
        t0 = time.time()
        while (max_games is None or self.games < max_games) and not (stop and stop.is_set()):
            self.play_one()
        log.info("worker %d: %d partidas, %d turnos, %.0f turnos/s", self.id, self.games, self.turns, self.turns / max(time.time() - t0, 1e-9))
        self.bridge.close()
