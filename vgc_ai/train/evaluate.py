"""Evaluación de un checkpoint frente a un agente de referencia (política determinista)."""
from __future__ import annotations
import argparse

from .. import config
from ..agents.base import RandomAgent
from ..agents.bench import evaluate
from ..agents.heuristic import HeuristicAgent
from ..dist.checkpoints import CheckpointStore
from .neural_agent import NeuralAgent, load_net


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="run1"); ap.add_argument("--version", type=int)
    ap.add_argument("--vs", choices=["heuristic", "random"], default="heuristic")
    ap.add_argument("--games", type=int, default=100)
    ap.add_argument("--sample", action="store_true", help="política estocástica en vez de argmax")
    a = ap.parse_args()
    net = load_net(CheckpointStore(config.CHECKPOINT_DIR / a.run).load(a.version))
    opp = {"heuristic": HeuristicAgent, "random": RandomAgent}[a.vs]
    print(evaluate(lambda s: NeuralAgent(net, deterministic=not a.sample, seed=s), lambda s: opp(seed=s), a.games, seed=777))


if __name__ == "__main__":
    main()
