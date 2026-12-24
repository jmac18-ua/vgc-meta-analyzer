"""Agente neuronal (PyTorch, CPU) usado por workers y evaluación."""
from __future__ import annotations
import numpy as np
import torch

from ..agents.base import Agent
from .model import OBS_VERSION, PolicyValueNet, obs_version_of, policy_step

KIND = {"preview": 0, "move": 1, "switch": 2}


def masks_to_tensors(masks: dict):
    z = np.zeros(35, np.float32)
    kind = KIND[masks["kind"]]
    a = masks.get("a", np.ones(35, np.float32)) if kind else np.ones(35, np.float32)
    b = masks.get("b", np.ones(35, np.float32)) if kind else np.ones(35, np.float32)
    ctx = masks.get("ctx", np.zeros(1, np.float32))
    pick = masks.get("pick", np.ones(6, np.float32))
    return (torch.from_numpy(np.asarray(a, np.float32))[None], torch.from_numpy(np.asarray(b, np.float32))[None],
            torch.from_numpy(np.asarray(ctx, np.float32))[None], torch.from_numpy(np.asarray(pick, np.float32))[None],
            torch.tensor([kind]))


def load_net(ckpt: dict | None = None, d: int = 96, layers: int = 2) -> PolicyValueNet:
    net = PolicyValueNet(d=d, layers=layers, obs_version=obs_version_of(ckpt["state"]) if ckpt else OBS_VERSION)
    if ckpt:
        net.load_state_dict(ckpt["state"])
    net.eval()
    return net


class NeuralAgent(Agent):
    name = "neural"

    def __init__(self, net: PolicyValueNet, deterministic: bool = False, seed: int = 0):
        self.net, self.deterministic = net, deterministic
        torch.manual_seed(seed)
        self.last = None   # (logp, value, kind) de la última decisión

    @torch.no_grad()
    def act(self, tr, obs, masks):
        ma, mb, ctx, pick, kind = masks_to_tensors(masks)
        acts, logp, _, value = policy_step(self.net, torch.from_numpy(obs.astype(np.float32))[None], ma, mb, ctx, pick, kind,
                                           deterministic=self.deterministic)
        self.last = (float(logp[0]), float(value[0]), int(kind[0]), acts[0].numpy().astype(np.int16))
        row = acts[0].tolist()
        return row[:4] if masks["kind"] == "preview" else (row[0], row[1])
