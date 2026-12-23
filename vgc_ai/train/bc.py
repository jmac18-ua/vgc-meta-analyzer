"""Pre-entrenamiento por clonación de comportamiento (estilo DAgger ligero) desde el agente heurístico.

Los estados se generan ejecutando acciones con ruido (ε-aleatorias) pero la ETIQUETA es siempre la
acción del experto en ese estado. Justificación en docs/decisiones.md (D-24).
"""
from __future__ import annotations
import argparse
import logging
import multiprocessing as mp

import numpy as np
import torch

from .. import config
from ..agents.base import RandomAgent
from ..agents.heuristic import HeuristicAgent
from ..dist.serde import pack_masks
from ..dist.worker import load_pool
from ..sim.actions import N_ACT, random_action
from ..sim.battle import Battle, Bridge
from ..sim.obs import encode
from ..sim.rewards import RewardTracker
from .model import PolicyValueNet, policy_step

log = logging.getLogger("bc")
KIND = {"preview": 0, "move": 1, "switch": 2}


def _collect(args):
    pool_path, n_games, seed, eps = args
    pool = load_pool(pool_path)
    rng = np.random.default_rng(seed)
    bridge = Bridge()
    experts = {"p1": HeuristicAgent(seed), "p2": HeuristicAgent(seed + 1)}
    rows = []
    for g in range(n_games):
        bt = Battle(bridge, pool[rng.integers(len(pool))], pool[rng.integers(len(pool))], seed=[seed, g, 1, 2])
        rts = {s: RewardTracker(bt.tr[s]) for s in ("p1", "p2")}
        traj = {"p1": [], "p2": []}
        k = 0
        while not bt.ended and k < 120:
            acts = {}
            for s, m in bt.pending().items():
                obs, masks = encode(bt.tr[s])
                label = experts[s].act(bt.tr[s], obs, masks)
                lab = list(label) + [0, 0] if masks["kind"] != "preview" else list(label)
                traj[s].append([obs.astype(np.float16), pack_masks(masks), KIND[masks["kind"]], np.array(lab[:4], np.int16), 0.0])
                acts[s] = random_action(masks, rng) if rng.random() < eps else label
            bt.submit(acts)
            k += 1
        for s in ("p1", "p2"):
            if traj[s]:
                z = 1.0 if bt.winner == s else -1.0 if bt.winner else 0.0
                n = len(traj[s])
                for i, r in enumerate(traj[s]):
                    r[4] = z * 0.97 ** (n - 1 - i)
                rows += traj[s]
        bt.close()
    bridge.close()
    return rows


def collect(pool_path: str, games: int, procs: int = 2, eps: float = 0.15, seed: int = 0):
    ctx = mp.get_context("spawn")
    with ctx.Pool(procs) as p:
        parts = p.map(_collect, [(pool_path, games // procs, seed + 100 * i, eps) for i in range(procs)])
    rows = [r for part in parts for r in part]
    cols = list(zip(*rows))
    mask = np.stack(cols[1]).astype(np.float32)
    return {"obs": torch.from_numpy(np.stack(cols[0]).astype(np.float32)), "ma": torch.from_numpy(mask[:, :N_ACT]),
            "mb": torch.from_numpy(mask[:, N_ACT:2 * N_ACT]), "ctx": torch.from_numpy(mask[:, 2 * N_ACT:2 * N_ACT + 1]),
            "pick": torch.from_numpy(mask[:, -6:]), "kind": torch.from_numpy(np.array(cols[2], np.int64)),
            "act": torch.from_numpy(np.stack(cols[3]).astype(np.int64)), "ret": torch.tensor(cols[4], dtype=torch.float32)}


def fit(net: PolicyValueNet, d: dict, epochs: int = 12, bs: int = 256, lr: float = 1e-3, vf: float = 0.5):
    opt = torch.optim.Adam(net.parameters(), lr=lr)
    n = len(d["obs"])
    split = int(n * 0.9)
    perm = torch.randperm(n)
    tr_idx, va_idx = perm[:split], perm[split:]
    net.train()
    for ep in range(epochs):
        p = tr_idx[torch.randperm(len(tr_idx))]
        tot = 0.0
        for i in range(0, len(p), bs):
            idx = p[i:i + bs]
            _, logp, _, v = policy_step(net, d["obs"][idx], d["ma"][idx], d["mb"][idx], d["ctx"][idx], d["pick"][idx], d["kind"][idx], actions=d["act"][idx])
            loss = -logp.mean() + vf * ((v - d["ret"][idx]) ** 2).mean()
            opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0); opt.step()
            tot += loss.item() * len(idx)
        net.eval()
        with torch.no_grad():
            _, lp, _, v = policy_step(net, d["obs"][va_idx], d["ma"][va_idx], d["mb"][va_idx], d["ctx"][va_idx], d["pick"][va_idx], d["kind"][va_idx], actions=d["act"][va_idx])
        net.train()
        log.info("BC epoch %d train=%.3f val_nll=%.3f val_vmse=%.3f", ep, tot / len(tr_idx), -lp.mean().item(), ((v - d["ret"][va_idx]) ** 2).mean().item())
    net.eval()
    return {"val_nll": float(-lp.mean()), "val_vmse": float(((v - d["ret"][va_idx]) ** 2).mean())}
