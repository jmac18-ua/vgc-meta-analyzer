from __future__ import annotations
import numpy as np


class Agent:
    """Interfaz: elige una acción legal dado el tracker (estado), la observación y las máscaras."""
    name = "agent"

    def reset(self) -> None:
        pass

    def act(self, tr, obs: np.ndarray, masks: dict):
        raise NotImplementedError


class RandomAgent(Agent):
    name = "random"

    def __init__(self, seed: int = 0):
        self.rng = np.random.default_rng(seed)

    def act(self, tr, obs, masks):
        from ..sim.actions import random_action
        return random_action(masks, self.rng)
