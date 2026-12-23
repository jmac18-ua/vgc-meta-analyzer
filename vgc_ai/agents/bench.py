"""Suite de benchmarking: enfrenta dos agentes en N partidas, alternando lados y equipos."""
from __future__ import annotations
import argparse
import time

import numpy as np

from ..data.store import Store
from ..sim.battle import Battle, Bridge
from ..sim.obs import encode


def play_match(bridge: Bridge, agents: dict, p1_team: str, p2_team: str, seed: int, max_steps: int = 300):
    bt = Battle(bridge, p1_team, p2_team, seed=[seed, 5, 6, 7])
    for a in agents.values():
        a.reset()
    lat = {"p1": [], "p2": []}
    steps = 0
    while not bt.ended and steps < max_steps:
        acts = {}
        for s, m in bt.pending().items():
            obs, masks = encode(bt.tr[s])
            t0 = time.perf_counter()
            acts[s] = agents[s].act(bt.tr[s], obs, masks)
            lat[s].append(time.perf_counter() - t0)
        bt.submit(acts)
        steps += 1
    res = {"winner": bt.winner, "turns": bt.tr["p1"].turn, "lat": lat, "fallbacks": bt.fallbacks, "ended": bt.ended}
    bt.close()
    return res


def evaluate(make_a, make_b, games: int = 100, seed: int = 0, bridge: Bridge | None = None, pool=None):
    """Winrate de A (agente 1) frente a B. Cada pareja de equipos se juega con ambos lados."""
    own_bridge = bridge is None
    if pool is None:
        st = Store()
        pool = st.load_pool(st.latest_snapshot())
    from ..data.validation import validate
    validate([team for _, team in pool])
    bridge = bridge or Bridge()
    rng = np.random.default_rng(seed)
    wins = draws = 0
    turns, lat, fb = [], [], 0
    for g in range(games):
        if g % 2 == 0:
            ta, tb = pool[rng.integers(len(pool))][1], pool[rng.integers(len(pool))][1]
        a_side = "p1" if g % 2 == 0 else "p2"
        teams = (ta, tb) if a_side == "p1" else (tb, ta)
        b_side = "p2" if a_side == "p1" else "p1"
        r = play_match(bridge, {a_side: make_a(seed + g), b_side: make_b(seed + g)}, teams[0], teams[1], seed * 1000 + g)
        if r["winner"] == a_side:
            wins += 1
        elif r["winner"] is None:
            draws += 1
        turns.append(r["turns"]); lat += r["lat"][a_side]; fb += r["fallbacks"]
    if own_bridge:
        bridge.close()
    return {"games": games, "winrate": (wins + 0.5 * draws) / games, "wins": wins, "draws": draws,
            "avg_turns": float(np.mean(turns)), "lat_ms_mean": 1000 * float(np.mean(lat)), "lat_ms_p95": 1000 * float(np.percentile(lat, 95)),
            "fallbacks": fb}


def main():
    from .base import RandomAgent
    from .heuristic import HeuristicAgent
    agents = {"random": RandomAgent, "heuristic": HeuristicAgent}
    try:
        from .mcts import MCTSAgent
        agents["mcts"] = MCTSAgent
    except ImportError:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("a", choices=agents); ap.add_argument("b", choices=agents)
    ap.add_argument("--games", type=int, default=100); ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    print(evaluate(lambda s: agents[args.a](seed=s), lambda s: agents[args.b](seed=s), args.games, args.seed))


if __name__ == "__main__":
    main()
