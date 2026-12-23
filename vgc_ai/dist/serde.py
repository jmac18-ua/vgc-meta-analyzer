"""Serialización compacta de trayectorias (MessagePack + buffers numpy crudos).

Una trayectoria = decisiones consecutivas de UN jugador en UNA partida. Cada fila i es la transición
(s_i, m_i, a_i, r_i, s_{i+1}=fila i+1, done_i): s_{i+1} es implícito por orden, `done` marca la última.
"""
from __future__ import annotations
from dataclasses import dataclass, field

import msgpack
import numpy as np

from ..sim.actions import N_ACT
from ..sim.obs import OBS_DIM

MASK_DIM = N_ACT + N_ACT + 1 + 6      # a, b, ctx, pick


@dataclass
class Trajectory:
    obs: np.ndarray        # [T, OBS_DIM] float16
    mask: np.ndarray       # [T, MASK_DIM] uint8
    kind: np.ndarray       # [T] int8  (0 preview, 1 move, 2 switch)
    act: np.ndarray        # [T, 4] int16
    logp: np.ndarray       # [T] float32  (política de comportamiento)
    value: np.ndarray      # [T] float32
    rew: np.ndarray        # [T] float32
    done: np.ndarray       # [T] bool
    meta: dict = field(default_factory=dict)   # version, opp, result, worker, truncated

    def __len__(self):
        return len(self.rew)


def pack_masks(masks: dict) -> np.ndarray:
    v = np.zeros(MASK_DIM, np.uint8)
    if masks["kind"] == "preview":
        v[-6:] = masks["pick"]
    else:
        v[:N_ACT], v[N_ACT:2 * N_ACT], v[2 * N_ACT] = masks["a"], masks["b"], masks["ctx"][0]
    return v


def dumps(t: Trajectory) -> bytes:
    d = {"T": len(t), "meta": t.meta}
    for k in ("obs", "mask", "kind", "act", "logp", "value", "rew", "done"):
        d[k] = getattr(t, k).tobytes()
    return msgpack.packb(d, use_bin_type=True)


def loads(b: bytes) -> Trajectory:
    d = msgpack.unpackb(b, raw=False)
    T = d["T"]
    return Trajectory(
        obs=np.frombuffer(d["obs"], np.float16).reshape(T, OBS_DIM), mask=np.frombuffer(d["mask"], np.uint8).reshape(T, MASK_DIM),
        kind=np.frombuffer(d["kind"], np.int8), act=np.frombuffer(d["act"], np.int16).reshape(T, 4),
        logp=np.frombuffer(d["logp"], np.float32), value=np.frombuffer(d["value"], np.float32),
        rew=np.frombuffer(d["rew"], np.float32), done=np.frombuffer(d["done"], np.bool_), meta=d["meta"])
