"""Entrypoint del learner en clúster: consume Redis Streams, entrena PPO y publica checkpoints (S3/MinIO)."""
from __future__ import annotations
import argparse
import logging
import os

import torch

from .. import config
from ..dist.bus import make_bus
from ..dist.checkpoints import make_store
from ..telemetry import Telemetry
from .model import PolicyValueNet
from .ppo import Learner, PPOConfig
from ..serve.compat import fingerprint


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--updates", type=int, default=10 ** 9)
    ap.add_argument("--batch-steps", type=int, default=int(os.environ.get("BATCH_STEPS", 4096)))
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    config.require_sim()
    ckpts, bus = make_store(), make_bus("redis")
    net = PolicyValueNet()
    ck = ckpts.load()
    version = 0
    if ck:
        net.load_state_dict(ck["state"]); version = ck["version"]
    else:                                   # arranque en frío: versión 1 aleatoria para que los workers puedan empezar
        ckpts.save(net.state_dict(), 1, {"phase": "init", "observation": fingerprint()}); version = 1
    learner = Learner(net, bus, ckpts, PPOConfig(batch_steps=a.batch_steps), log_path=config.ROOT / "runs" / "cluster" / "metrics.jsonl",
                      version=version, telemetry=Telemetry("learner"))
    learner.run(a.updates)


if __name__ == "__main__":
    main()
